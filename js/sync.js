// Offline-first sync with the private data repository (same approach as Jetsetr and CardBlanche).
// Every record is one JSON file in the repo. Each phone keeps a full copy in IndexedDB,
// records its own changes as "pending", and pushes them through the GitHub API when online.
//
//   household.json            people, roles, stores, postal code, staples
//   recipes/<id>.json         your own recipes (the built-in library lives in the app)
//   plans/<monday>.json       one week of meals
//   shopping/<id>.json        one shopping-list item
//   deals.json                flyer prices, written by the daily GitHub Action (read-only here)

const CFG_KEY = 'fk_cfg';
const PATH_RE = /^(household\.json|deals\.json|(recipes|plans|shopping)\/[\w-]+\.json)$/;

export const LS = {
  get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del: k => { try { localStorage.removeItem(k); } catch {} },
};

const IDB = {
  db: null,
  open() {
    return this.db ? Promise.resolve(this.db) : new Promise((res, rej) => {
      const r = indexedDB.open('familykitchen', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { this.db = r.result; res(this.db); };
      r.onerror = () => rej(r.error);
    });
  },
  async get(k) { const d = await this.open(); return new Promise((res, rej) => { const t = d.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); }); },
  async set(k, v) { const d = await this.open(); return new Promise((res, rej) => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); },
  async clear() { const d = await this.open(); return new Promise((res, rej) => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').clear(); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); },
};

const te = new TextEncoder(), td = new TextDecoder();
const b64enc = bytes => { let b = ''; for (let i = 0; i < bytes.length; i += 0x8000) b += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(b); };
const b64dec = s => { const b = atob(String(s).replace(/\s/g, '')); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
const encPath = p => p.split('/').map(encodeURIComponent).join('/');

export const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export class Repo {
  constructor() {
    this.cfg = LS.get(CFG_KEY);
    this.files = {};     // what we last saw on GitHub: path -> { sha, data }
    this.pending = {};   // local changes not yet on GitHub: path -> { op, data, ts }
    this.headSha = null; this.etag = null;
    this.status = { state: 'idle', msg: '', at: LS.get('fk_lastsync') };
    this.listeners = new Set();
    this.view = {};
    this._syncing = false; this._again = false; this._timer = null; this._saveT = null;
  }

  /* ---------- local state ---------- */
  async load() {
    try {
      const st = await IDB.get('state');
      if (st) Object.assign(this, { files: st.files || {}, pending: st.pending || {}, headSha: st.headSha || null });
    } catch (e) { console.warn('IndexedDB unavailable', e); }
    this._rebuild();
  }
  _persist() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => IDB.set('state', { files: this.files, pending: this.pending, headSha: this.headSha }).catch(() => {}), 150);
  }
  _rebuild() {
    const v = {};
    for (const [p, f] of Object.entries(this.files)) v[p] = f.data;
    for (const [p, c] of Object.entries(this.pending)) { if (c.op === 'del') delete v[p]; else v[p] = c.data; }
    this.view = v;
  }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(what) { this.listeners.forEach(fn => { try { fn(what); } catch (e) { console.error(e); } }); }

  get(path) { return this.view[path] ?? null; }
  list(prefix) {
    const out = [];
    for (const [p, d] of Object.entries(this.view)) {
      if (d && p.startsWith(prefix + '/')) out.push({ ...d, id: p.slice(prefix.length + 1, -5) });
    }
    return out;
  }
  put(path, data) {
    const d = { ...data }; delete d.id;
    d.updatedAt = Date.now(); d.by = this.cfg?.me || '';
    this.pending[path] = { op: 'put', data: d, ts: d.updatedAt };
    this._changed();
  }
  del(path) { this.pending[path] = { op: 'del', ts: Date.now() }; this._changed(); }
  _changed() { this._persist(); this._rebuild(); this._emit('local'); this.queue(1500); }

  /* ---------- GitHub ---------- */
  async gh(path, opt = {}) {
    const c = this.cfg;
    const r = await fetch((c.api || 'https://api.github.com') + path, {
      method: opt.method || 'GET', cache: 'no-store',
      headers: Object.assign(
        { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + c.token, 'X-GitHub-Api-Version': '2022-11-28' },
        opt.body ? { 'Content-Type': 'application/json' } : {}, opt.etag ? { 'If-None-Match': opt.etag } : {}),
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
    if (r.status === 304) return { status: 304 };
    let j = null; try { j = await r.json(); } catch {}
    if (!r.ok) { const e = new Error(j?.message || 'HTTP ' + r.status); e.status = r.status; throw e; }
    return { status: r.status, json: j, etag: r.headers.get('ETag') };
  }
  R() { return `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}`; }

  // Used by the setup screen.
  async connect(cfg) {
    const prev = this.cfg; this.cfg = cfg;
    try {
      const r = await this.gh(this.R());
      if (r.json?.permissions && r.json.permissions.push === false) throw Object.assign(new Error('read-only'), { status: 'ro' });
      cfg.branch = r.json?.default_branch || 'main';
      LS.set(CFG_KEY, cfg);
      return true;
    } catch (e) { this.cfg = prev; throw e; }
  }
  setMe(me) { this.cfg.me = me; LS.set(CFG_KEY, this.cfg); }
  async disconnect() { await IDB.clear(); LS.del(CFG_KEY); LS.del('fk_lastsync'); }

  queue(ms) { clearTimeout(this._timer); this._timer = setTimeout(() => this.sync(), ms); }
  _set(state, msg = '') {
    this.status.state = state; this.status.msg = msg;
    if (state === 'ok') { this.status.at = Date.now(); LS.set('fk_lastsync', this.status.at); }
    this._emit('status');
  }
  get waiting() { return Object.keys(this.pending).length; }

  async sync(force) {
    if (!this.cfg?.token) return;
    if (this._syncing) { this._again = true; return; }
    if (!navigator.onLine) return this._set('offline');
    this._syncing = true; this._set('busy');
    try {
      const head = await this.gh(`${this.R()}/branches/${encodeURIComponent(this.cfg.branch || 'main')}`, { etag: force ? null : this.etag });
      let remoteChanged = false;
      if (head.status !== 304) {
        this.etag = head.etag;
        const sha = head.json.commit.sha;
        if (sha !== this.headSha) { remoteChanged = true; await this._pull(head.json.commit.commit.tree.sha); this.headSha = sha; }
      }
      const pushed = await this._push();
      if (pushed) this._again = true;
      this._persist(); this._rebuild();
      if (remoteChanged || pushed) this._emit('remote');
      this._set(this.waiting ? 'wait' : 'ok', this.waiting ? `${this.waiting} change${this.waiting > 1 ? 's' : ''} waiting` : '');
    } catch (e) {
      const st = e.status;
      if (st === 409 && /empty/i.test(e.message)) { // brand-new empty repo: nothing to pull yet
        this.headSha = null; await this._push(); this._persist(); this._set('ok');
      } else this._set('err', st === 401 ? 'Access key rejected or expired' : st === 404 ? 'Can’t find the data repository (check the key’s access)' : st === 403 ? 'GitHub refused: ' + e.message : (e.message || 'Sync failed'));
    } finally {
      this._syncing = false;
      if (this._again) { this._again = false; this.queue(800); }
    }
  }

  async _pull(treeSha) {
    const t = await this.gh(`${this.R()}/git/trees/${treeSha}?recursive=1`);
    const remote = {};
    for (const n of t.json.tree) if (n.type === 'blob' && PATH_RE.test(n.path)) remote[n.path] = n.sha;
    for (const [p, sha] of Object.entries(remote)) {
      if (this.files[p]?.sha === sha) continue;
      const b = await this.gh(`${this.R()}/git/blobs/${sha}`);
      let data = null; try { data = JSON.parse(td.decode(b64dec(b.json.content))); } catch { continue; }
      this.files[p] = { sha, data };
      const pend = this.pending[p];
      if (pend && ((data && data.updatedAt) || 0) >= pend.ts) delete this.pending[p];
    }
    for (const p of Object.keys(this.files)) if (!remote[p]) {
      delete this.files[p];
      if (this.pending[p]?.op === 'del') delete this.pending[p];
    }
  }

  async _push() {
    let did = false;
    const who = this.cfg.me || 'someone';
    for (const [p, c] of Object.entries(this.pending)) {
      const known = this.files[p];
      try {
        if (c.op === 'del') {
          if (known) await this.gh(`${this.R()}/contents/${encPath(p)}`, { method: 'DELETE', body: { message: `${who}: remove ${p}`, sha: known.sha } });
          delete this.files[p]; delete this.pending[p]; did = true; continue;
        }
        const body = { message: `${who}: ${known ? 'update' : 'add'} ${p}`, content: b64enc(te.encode(JSON.stringify(c.data, null, 1))) };
        if (known) body.sha = known.sha;
        const r = await this.gh(`${this.R()}/contents/${encPath(p)}`, { method: 'PUT', body });
        this.files[p] = { sha: r.json.content.sha, data: c.data };
        if (this.pending[p] === c) delete this.pending[p];
        did = true;
      } catch (e) {
        if (e.status === 409 || e.status === 422 || (e.status === 404 && c.op === 'del')) {
          // Someone else changed it first: keep theirs if it's newer, otherwise retry on top of it.
          const cur = await this.gh(`${this.R()}/contents/${encPath(p)}`).catch(() => null);
          if (cur?.json?.sha) {
            let data = null; try { data = JSON.parse(td.decode(b64dec(cur.json.content))); } catch {}
            this.files[p] = { sha: cur.json.sha, data };
            if (data && (data.updatedAt || 0) >= c.ts) delete this.pending[p];
          } else { delete this.files[p]; if (c.op === 'del') delete this.pending[p]; }
          this._again = true;
        } else throw e;
      }
    }
    return did;
  }
}
