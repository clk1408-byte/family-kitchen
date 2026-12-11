/* Family Kitchen: recipes, meal plan and a shared shopping list, synced through a private GitHub repo. */
import { Repo, LS, newId } from './sync.js';
import { LIBRARY } from './library.js';
import { KNOWN_STORES, DEFAULT_STORES, normTerm, pickDeals, flippUrl, formatDeal, fmtUnitPrice, searchTerms } from './deals-core.js';
import {
  esc, isoDate, mondayOf, weekDays, shiftWeek, weekLabel, parseIngredient, fmtIngredient, fmtQty,
  AISLES, guessAisle, aggregate,
} from './util.js';

const APP_VERSION = '2.2.1';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $('#view');
const repo = new Repo();

const DEFAULT_HH = {
  name: 'Family Kitchen',
  people: [
    { id: 'christian', name: 'Christian', role: 'organizer' },
    { id: 'caya', name: 'Caya', role: 'member' },
    { id: 'dahlia', name: 'Dahlia', role: 'member' },
  ],
  cookingFor: 3, postalCode: 'K1C 1A1', stores: DEFAULT_STORES,
  watchlist: ['eggs', 'milk', 'bananas', 'Greek yogurt', 'chicken breast'],
  mealSlots: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'],
};
const PLAN_MEALS = ['Breakfast', 'Lunch', 'Dinner'];
const SKIP_ON_LIST = new Set(['salt', 'pepper', 'black pepper', 'salt and pepper', 'water', 'ice', 'cold water', 'warm water']);
const LIB = LIBRARY.map(r => ({ ...r, ingredients: r.ingredients.map(parseIngredient).filter(Boolean) }));

const S = {
  tab: 'plan', weekId: isoDate(mondayOf()),
  rq: '', rtag: '', rsrc: 'all', listMode: 'aisle', showDone: false,
  live: (() => { try { return JSON.parse(sessionStorage.getItem('fk_live') || '{}'); } catch { return {}; } })(),
};

/* ---------------- data helpers ---------------- */
const hh = () => ({ ...DEFAULT_HH, ...(repo.get('household.json') || {}) });
const meId = () => repo.cfg?.me || '';
const person = id => hh().people.find(p => p.id === id);
const myName = () => person(meId())?.name || meId() || 'Someone';
const isAdmin = () => person(meId())?.role === 'organizer';
const slotsOf = () => hh().mealSlots?.length ? hh().mealSlots : DEFAULT_HH.mealSlots;
const mealOf = r => r.meal || (['breakfast', 'lunch', 'dinner', 'snack'].find(m => (r.tags || []).some(t => t.toLowerCase().startsWith(m))) || 'dinner');
const ownRecipes = () => repo.list('recipes').map(r => ({ ...r, own: true }));
const allRecipes = () => [...ownRecipes(), ...LIB];
const recipeById = id => id && (id.startsWith('lib-') ? LIB.find(r => r.id === id) : ownRecipes().find(r => r.id === id));
const planOf = w => repo.get(`plans/${w}.json`) || { slots: {} };
const shopping = () => repo.list('shopping').sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
const deals = () => repo.get('deals.json');
const dealsFor = name => { const k = normTerm(name); return S.live[k] || deals()?.results?.[k] || []; };

/* ---------------- boot ---------------- */
(async function boot() {
  await repo.load();
  repo.onChange(what => {
    if (what === 'status') return drawSync();
    updateBadge();
    if (!document.activeElement?.matches?.('#planNote, #addName')) refresh();
  });
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller; let done = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !done) { done = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  }
  navigator.storage?.persist?.().catch(() => {});
  if (!repo.cfg || !(repo.cfg.token || repo.cfg.demo)) return renderSetup();
  start();
})();

function start() {
  $('#tabbar').hidden = false; $('#settingsBtn').hidden = false;
  if (repo.cfg.demo && !repo.get('household.json')) repo.put('household.json', DEFAULT_HH);
  if (repo.cfg.demo) { const b = $('#demoBanner'); b.hidden = false; b.textContent = 'Demo mode: saved on this phone only. Connect it to GitHub in ⚙︎ Settings.'; }
  window.onhashchange = () => go(location.hash.slice(1));
  go(location.hash.slice(1) || 'plan');
  updateBadge(); drawSync();
  if (!repo.cfg.demo) {
    repo.sync(true).then(() => { if (!repo.get('household.json') && repo.status.state === 'ok' && isAdmin()) repo.put('household.json', DEFAULT_HH); });
    window.addEventListener('online', () => repo.queue(300));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') repo.queue(300); });
    // Check for the family's changes: often while the list is open (you're probably in the store), otherwise every 2 min.
    setInterval(() => { if (document.visibilityState === 'visible' && (S.tab === 'list' || Date.now() % 120000 < 20000)) repo.sync(); }, 20000);
  }
}

/* ---------------- setup (like Jetsetr) ---------------- */
function renderSetup(replace) {
  $('#tabbar').hidden = true; $('#settingsBtn').hidden = true;
  const c = repo.cfg && !repo.cfg.demo ? repo.cfg : { owner: 'clk1408-byte', repo: 'family-kitchen-data', me: repo.cfg?.me || 'christian' };
  const people = (repo.get('household.json')?.people) || DEFAULT_HH.people;
  view.innerHTML = `<div class="signin" style="text-align:left">${LOGO}
    <h2 style="text-align:center">${replace ? 'Replace access key' : 'Welcome to Family Kitchen'}</h2>
    <p class="muted" style="text-align:center">Connect this phone to the family's kitchen on GitHub. You only do this once.</p>
    <div class="stack">
      <label class="field">Who’s using this phone?</label>
      <div class="chips" style="flex-wrap:wrap" id="whoChips">${people.map(p => `<button class="chip" data-who="${esc(p.id)}" aria-pressed="${p.id === c.me}">${esc(p.name)}</button>`).join('')}</div>
      <label class="field">GitHub account<input type="text" id="sO" value="${esc(c.owner)}" autocapitalize="off" autocomplete="off"></label>
      <label class="field">Data repository<input type="text" id="sR" value="${esc(c.repo)}" autocapitalize="off" autocomplete="off"></label>
      <label class="field">Access key<input type="password" id="sT" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <button class="btn primary" id="sGo">Connect</button>
      ${replace ? '<button class="btn ghost" id="sBack">Cancel</button>' : '<button class="btn ghost" id="sDemo">Try it first without connecting</button>'}
      <p class="small muted" id="sMsg"></p>
    </div></div>`;
  $$('#whoChips .chip').forEach(b => b.onclick = () => $$('#whoChips .chip').forEach(x => x.setAttribute('aria-pressed', x === b)));
  const tk = $('#sT');
  tk.oninput = () => { const v = tk.value.trim(); $('#sMsg').textContent = v ? `${v.length} characters${/^github_pat_/.test(v) ? '' : ' · keys normally start with github_pat_'}` : ''; };
  $('#sBack')?.addEventListener('click', () => start());
  $('#sDemo')?.addEventListener('click', () => { LS.set('fk_cfg', { demo: true, me: whoPicked() }); location.reload(); });
  $('#sGo').onclick = async () => {
    const cfg = { owner: $('#sO').value.trim(), repo: $('#sR').value.trim(), token: tk.value.trim() || (replace ? repo.cfg?.token : ''), me: whoPicked(), api: repo.cfg?.api };
    const msg = $('#sMsg');
    if (!cfg.token) return msg.textContent = 'Paste the access key first.';
    msg.textContent = 'Checking…';
    try {
      const wasDemo = repo.cfg?.demo;
      await repo.connect(cfg);
      if (wasDemo) await repo.disconnect().then(() => LS.set('fk_cfg', cfg)); // demo data stays on the demo
      location.hash = 'plan'; location.reload();
    } catch (e) {
      msg.textContent = e.status === 'ro' ? 'That key can read the repository but not save to it. Give it “Contents: Read and write”.'
        : e.status === 401 ? 'GitHub didn’t accept that key. Check you copied all of it.'
        : e.status === 404 ? 'Can’t see that repository. Check the name, and that the key has access to it.'
        : 'Couldn’t reach GitHub: ' + e.message;
    }
  };
  function whoPicked() { return $('#whoChips .chip[aria-pressed="true"]')?.dataset.who || 'christian'; }
}

/* ---------------- routing ---------------- */
const TABS = {
  recipes: { mount: mountRecipes, update: updateRecipes },
  plan: { mount: mountPlan, update: updatePlan },
  list: { mount: mountList, update: updateList },
  planner: { mount: mountPlanner, update: () => {} },
};
function go(tab) {
  if (!TABS[tab]) tab = 'plan';
  if (tab === 'planner' && !isAdmin()) tab = 'plan';
  S.tab = tab;
  if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
  const navTab = tab === 'planner' ? 'plan' : tab;
  $$('#tabbar button').forEach(b => b.dataset.tab === navTab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  $('#title').textContent = hh().name || 'Family Kitchen';
  TABS[tab].mount(); TABS[tab].update();
  window.scrollTo(0, 0);
  if (tab === 'list') repo.queue(300);
}
$$('#tabbar button').forEach(b => b.onclick = () => go(b.dataset.tab));
$('#settingsBtn').onclick = openSettings;
function refresh() { if ($('#tabRoot') && TABS[S.tab]) TABS[S.tab].update(); $('#title').textContent = hh().name || 'Family Kitchen'; }

function drawSync() {
  const el = $('#syncDot'); if (!el) return;
  const st = repo.cfg?.demo ? 'demo' : repo.status.state;
  el.dataset.state = st;
  el.title = { ok: 'Synced', busy: 'Syncing…', wait: repo.status.msg, offline: 'Offline: changes will sync later', err: repo.status.msg, demo: 'Demo mode', idle: '' }[st] || '';
}

const LOGO = `<img class="logo" src="icons/icon-192.png" alt="" style="border-radius:22%;box-shadow:0 4px 14px rgba(0,0,0,.25)">`;

/* ================================================================== */
/* RECIPES                                                             */
/* ================================================================== */
function mountRecipes() {
  view.innerHTML = `<div id="tabRoot">
    <div class="row" style="margin-bottom:8px">
      <input type="search" id="rq" placeholder="Search recipes or ingredients" value="${esc(S.rq)}" class="grow">
      ${isAdmin() ? `<button class="btn primary" id="newRecipe">+ New</button>` : ''}
    </div>
    <div class="chips" id="srcChips"></div>
    <div class="chips" id="tagChips"></div>
    <div id="recipeBody"></div></div>`;
  $('#rq').oninput = e => { S.rq = e.target.value; updateRecipes(); };
  $('#newRecipe')?.addEventListener('click', () => editRecipe());
}

function updateRecipes() {
  if (!$('#recipeBody')) return;
  const own = ownRecipes();
  $('#srcChips').innerHTML = [['all', 'All'], ['own', `Our recipes (${own.length})`], ['lib', `Library (${LIB.length})`], ['fav', '★ Favourites']]
    .map(([k, l]) => `<button class="chip" data-src="${k}" aria-pressed="${S.rsrc === k}">${l}</button>`).join('');
  $$('#srcChips .chip').forEach(c => c.onclick = () => { S.rsrc = c.dataset.src; updateRecipes(); });
  const favs = new Set(hh().favourites || []);
  let pool = S.rsrc === 'own' ? own : S.rsrc === 'lib' ? LIB : allRecipes();
  if (S.rsrc === 'fav') pool = pool.filter(r => favs.has(r.id));
  const tags = ['Breakfast', 'Lunch', 'Dinner', ...[...new Set(pool.flatMap(r => r.tags || []))].filter(t => !/^(breakfast|lunch|dinner)$/i.test(t)).sort()];
  $('#tagChips').innerHTML = ['', ...tags].map(t => `<button class="chip" data-tag="${esc(t)}" aria-pressed="${S.rtag === t}">${t ? esc(t) : 'Any meal'}</button>`).join('');
  $$('#tagChips .chip').forEach(c => c.onclick = () => { S.rtag = c.dataset.tag; updateRecipes(); });

  const q = normTerm(S.rq);
  const list = pool.filter(r => {
    if (S.rtag) {
      const isMeal = /^(breakfast|lunch|dinner)$/i.test(S.rtag);
      if (isMeal ? mealOf(r) !== S.rtag.toLowerCase() : !(r.tags || []).includes(S.rtag)) return false;
    }
    return !q || normTerm(r.title + ' ' + (r.tags || []).join(' ') + ' ' + r.ingredients.map(i => i.name).join(' ')).includes(q);
  }).sort((a, b) => (+favs.has(b.id) - +favs.has(a.id)) || (+!!b.own - +!!a.own) || a.title.localeCompare(b.title));
  $('#recipeBody').innerHTML = list.length ? `<div class="recipe-grid">${list.map(r => {
    return `<button class="recipe-card" data-id="${esc(r.id)}">
      <h3>${favs.has(r.id) ? '<span class="fav">★</span> ' : ''}${esc(r.title)}</h3>
      <span class="meta">${[cap(mealOf(r)), r.prepMins ? r.prepMins + ' min' : '', r.own ? 'our recipe' : ''].filter(Boolean).join(' · ')}</span>
      <span>${(r.tags || []).slice(0, 3).map(t => `<span class="tag">${esc(t)}</span>`).join(' ')}</span>
    </button>`; }).join('')}</div>` : `<div class="empty">No recipes match.</div>`;
  $$('.recipe-card').forEach(c => c.onclick = () => showRecipe(c.dataset.id));
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

function toggleFav(id) {
  const h = hh(); const f = new Set(h.favourites || []);
  f.has(id) ? f.delete(id) : f.add(id);
  repo.put('household.json', { ...h, favourites: [...f] });
}

function showRecipe(id) {
  const r = recipeById(id);
  if (!r) return toast('That recipe was removed');
  const fav = (hh().favourites || []).includes(r.id);
  const scale = scaleFor(r);
  openSheet(`<div class="sheet-head"><h2>${esc(r.title)}</h2>${closeBtn()}</div>
    <div class="small muted">${[cap(mealOf(r)), r.prepMins ? r.prepMins + ' min' : '', r.servings ? 'Serves ' + r.servings : '', r.own ? 'Our recipe' : 'From the library'].filter(Boolean).join(' · ')}</div>
    <div style="margin:6px 0">${(r.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join(' ')}</div>
    <div class="row wrap" style="margin:12px 0">
      ${isAdmin() ? `<button class="btn primary sm" id="rPlan">Add to meal plan</button>` : ''}
      <button class="btn sm" id="rList">Ingredients → shopping list</button>
      ${isAdmin() ? `<button class="btn ghost sm" id="rFav">${fav ? '★ Favourite' : '☆ Favourite'}</button>` : ''}
    </div>
    <div class="section-title">Ingredients${scale > 1 ? ` <span class="small" style="text-transform:none;letter-spacing:0">· the shopping list scales these ×${fmtQty(scale)} for ${hh().cookingFor} people</span>` : ''}</div>
    <ul class="ing-list">${r.ingredients.map(i => `<li>${esc(fmtIngredient(i))}</li>`).join('')}</ul>
    ${(r.steps || []).length ? `<div class="section-title">Steps</div><ol class="steps">${r.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
    ${r.notes ? `<div class="section-title">Notes</div><p>${esc(r.notes)}</p>` : ''}
    ${/^https:\/\//.test(r.source || '') ? `<p><a href="${esc(r.source)}" target="_blank" rel="noopener">Original recipe ↗</a></p>` : ''}
    ${isAdmin() ? `<div class="row spread" style="margin-top:16px">${r.own ? `<button class="btn danger sm" id="rDel">Delete</button><button class="btn sm" id="rEdit">Edit</button>` : `<span></span><button class="btn sm" id="rCopy">Copy to our recipes &amp; edit</button>`}</div>` : ''}`,
  root => {
    $('#rList', root).onclick = () => addRecipeToList(r);
    $('#rPlan', root)?.addEventListener('click', () => pickPlanSlot(r));
    $('#rFav', root)?.addEventListener('click', () => { toggleFav(r.id); showRecipe(r.id); });
    $('#rEdit', root)?.addEventListener('click', () => editRecipe(r));
    $('#rCopy', root)?.addEventListener('click', () => { const { id, lib, own, ...rest } = r; editRecipe({ ...rest, tags: [cap(r.meal), ...(r.tags || [])] }, true); });
    $('#rDel', root)?.addEventListener('click', () => { if (!confirm(`Delete "${r.title}"?`)) return; repo.del(`recipes/${r.id}.json`); closeSheet(); toast('Recipe deleted'); });
  });
}

function editRecipe(r = null, isCopy = false) {
  const v = r || { title: '', meal: 'dinner', tags: [], servings: 4, prepMins: '', ingredients: [], steps: [], notes: '', source: '' };
  const meal = mealOf(v);
  openSheet(`<div class="sheet-head"><h2>${r && !isCopy ? 'Edit recipe' : 'New recipe'}</h2>${closeBtn()}</div>
    <form id="rForm" class="stack">
      <label class="field">Title<input type="text" name="title" required value="${esc(v.title)}"></label>
      <div class="row">
        <label class="field grow">Meal<select name="meal">${['breakfast', 'lunch', 'dinner', 'snack'].map(m => `<option value="${m}" ${m === meal ? 'selected' : ''}>${cap(m)}</option>`).join('')}</select></label>
        <label class="field grow">Serves<input type="number" name="servings" min="1" value="${esc(v.servings)}"></label>
        <label class="field grow">Minutes<input type="number" name="prepMins" min="0" value="${esc(v.prepMins)}"></label>
      </div>
      <label class="field">Main ingredient (for deals and variety)<input type="text" name="main" placeholder="chicken thighs" value="${esc(v.main || '')}"></label>
      <label class="field">Tags (comma separated)<input type="text" name="tags" placeholder="Quick, Kid favourite, Make-ahead" value="${esc((v.tags || []).filter(t => !/^(breakfast|lunch|dinner|snack)$/i.test(t)).join(', '))}"></label>
      <label class="field">Ingredients, one per line<textarea name="ingredients" placeholder="2 cups brown rice&#10;1 lb chicken breast&#10;1 red pepper, sliced">${esc((v.ingredients || []).map(fmtIngredient).join('\n'))}</textarea></label>
      <label class="field">Steps, one per line<textarea name="steps">${esc((v.steps || []).join('\n'))}</textarea></label>
      <label class="field">Notes<textarea name="notes" style="min-height:60px">${esc(v.notes || '')}</textarea></label>
      <label class="field">Link to original (optional)<input type="text" name="source" placeholder="https://…" value="${esc(v.source || '')}"></label>
      <button class="btn primary" type="submit">Save recipe</button>
    </form>`,
  root => {
    $('#rForm', root).onsubmit = e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const lines = k => String(f.get(k) || '').split('\n').map(s => s.trim()).filter(Boolean);
      const ings = lines('ingredients').map(parseIngredient).filter(Boolean);
      const id = r?.own && !isCopy ? r.id : newId('r');
      repo.put(`recipes/${id}.json`, {
        title: String(f.get('title')).trim(), meal: f.get('meal'),
        main: String(f.get('main') || '').trim() || ings[0]?.name || '',
        tags: String(f.get('tags') || '').split(',').map(s => s.trim()).filter(Boolean),
        servings: +f.get('servings') || null, prepMins: +f.get('prepMins') || null,
        ingredients: ings, steps: lines('steps').map(s => s.replace(/^\d+[.)]\s*/, '')),
        notes: String(f.get('notes') || '').trim(), source: String(f.get('source') || '').trim(),
      });
      closeSheet(); toast('Recipe saved');
    };
  });
}

/* ---------- sale info for a recipe ---------- */
function recipeSale(r) {
  const main = r.main && dealsFor(r.main)[0];
  if (main) return { label: `${r.main} ${dealLabel(main)}`, n: 1 + r.ingredients.filter(i => dealsFor(i.name).length).length };
  const hits = r.ingredients.map(i => [i.name, dealsFor(i.name)[0]]).filter(x => x[1]);
  if (!hits.length) return null;
  return { label: `${hits[0][0]} ${dealLabel(hits[0][1])}` + (hits.length > 1 ? ` +${hits.length - 1}` : ''), n: hits.length, weak: true };
}
const dealLabel = d => `${d.up ? fmtUnitPrice(d.up) : formatDeal(d)} at ${d.store}`;

/* ================================================================== */
/* MEAL PLAN                                                           */
/* ================================================================== */
function mountPlan() {
  if (!S.day) S.day = isoDate(new Date());
  view.innerHTML = `<div id="tabRoot">
    ${isAdmin() ? `<button class="plan-cta" id="openPlanner">
        <span class="plan-cta-icon">✨</span>
        <span class="grow"><b>Plan my week</b><br><span class="small">Pick the days you’re home, then choose from suggested meals</span></span>
        <span aria-hidden="true">›</span></button>` : ''}
    <div class="day-nav">
      <button class="icon-btn big" id="dPrev" aria-label="Previous day">‹</button>
      <div class="grow day-title"><h2 id="dLabel"></h2><div class="small muted" id="dSub"></div></div>
      <button class="icon-btn big" id="dNext" aria-label="Next day">›</button>
    </div>
    <div class="week-strip" id="weekStrip"></div>
    <div id="planBody" class="day-view"></div>
    <div id="planFoot"></div></div>`;
  $('#dPrev').onclick = () => moveDay(-1);
  $('#dNext').onclick = () => moveDay(1);
  $('#openPlanner')?.addEventListener('click', () => go('planner'));
  // Swipe left/right on the day to move between days.
  const body = $('#planBody');
  let sx = 0, sy = 0, t0 = 0;
  body.addEventListener('touchstart', e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; t0 = Date.now(); }, { passive: true });
  body.addEventListener('touchend', e => {
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - t0 < 800) { body.dataset.swiped = '1'; moveDay(dx < 0 ? 1 : -1); setTimeout(() => delete body.dataset.swiped, 350); }
  }, { passive: true });
}

function moveDay(n, to) {
  const d = to ? new Date(to + 'T12:00') : new Date(S.day + 'T12:00');
  if (!to) d.setDate(d.getDate() + n);
  S.day = isoDate(d);
  S.weekId = isoDate(mondayOf(d));
  S.slideDir = n > 0 ? 'left' : n < 0 ? 'right' : '';
  updatePlan();
}

function updatePlan() {
  if (!$('#planBody')) return;
  if (!S.day) S.day = isoDate(new Date());
  S.weekId = isoDate(mondayOf(new Date(S.day + 'T12:00')));
  const today = isoDate(new Date());
  const d = new Date(S.day + 'T12:00');
  const plan = planOf(S.weekId), slots = plan.slots || {};
  const admin = isAdmin();
  const away = (plan.away || []).includes(S.day);
  const rel = { [today]: 'Today' };
  { const y = new Date(); y.setDate(y.getDate() - 1); rel[isoDate(y)] = 'Yesterday'; const t = new Date(); t.setDate(t.getDate() + 1); rel[isoDate(t)] = 'Tomorrow'; }
  $('#dLabel').textContent = rel[S.day] || d.toLocaleDateString('en-CA', { weekday: 'long' });
  $('#dSub').textContent = (rel[S.day] ? d.toLocaleDateString('en-CA', { weekday: 'long' }) + ', ' : '') + d.toLocaleDateString('en-CA', { month: 'long', day: 'numeric' }) + (away ? ' · away' : '');

  // Week strip: tap a day to jump; a dot per planned meal.
  $('#weekStrip').innerHTML = weekDays(S.weekId).map(wd => {
    const ds = isoDate(wd);
    const n = slotsOf().filter(sl => slots[`${ds}|${sl}`]).length;
    return `<button class="ws-day ${ds === S.day ? 'on' : ''} ${ds === today ? 'today' : ''}" data-d="${ds}">
      <b>${wd.toLocaleDateString('en-CA', { weekday: 'narrow' })}</b><span>${wd.getDate()}</span>
      <i>${'•'.repeat(Math.min(n, 4)) || '&nbsp;'}</i></button>`;
  }).join('');
  $$('#weekStrip .ws-day').forEach(b => b.onclick = () => { const to = b.dataset.d; moveDay(to > S.day ? 1 : to < S.day ? -1 : 0, to); });

  const body = $('#planBody');
  body.innerHTML = slotsOf().map(sl => {
    const key = `${S.day}|${sl}`;
    const v = slots[key];
    const r = v?.recipeId && recipeById(v.recipeId);
    const label = r ? r.title : (v?.text || '');
    const meta = r ? [r.prepMins ? r.prepMins + ' min' : '', r.servings ? 'serves ' + r.servings : '', (r.tags || []).filter(t => t !== 'JM Nutrition')[0] || ''].filter(Boolean).join(' · ') : '';
    if (!label) return admin
      ? `<button class="meal-card empty" data-key="${esc(key)}"><span class="meal-slot">${esc(sl)}</span><span class="meal-add">＋ Add ${esc(sl.toLowerCase())}</span></button>`
      : `<div class="meal-card empty"><span class="meal-slot">${esc(sl)}</span><span class="meal-add muted">Nothing planned</span></div>`;
    return `<div class="meal-card">
      <button class="meal-main" data-key="${esc(key)}" ${r ? `data-recipe="${esc(r.id)}"` : ''}>
        <span class="meal-slot">${esc(sl)}</span>
        <span class="meal-title">${esc(label)}</span>
        ${meta ? `<span class="meal-meta">${esc(meta)}</span>` : ''}
      </button>
      ${admin ? `<button class="meal-change" data-key="${esc(key)}" aria-label="Change ${esc(sl)}">⇄</button>` : ''}
    </div>`;
  }).join('');
  if (S.slideDir) { body.classList.remove('slide-left', 'slide-right'); void body.offsetWidth; body.classList.add('slide-' + S.slideDir); S.slideDir = ''; }
  const swiped = () => body.dataset.swiped;
  $$('#planBody .meal-main').forEach(b => b.onclick = () => { if (swiped()) return; b.dataset.recipe ? showRecipe(b.dataset.recipe) : admin && editSlot(b.dataset.key); });
  $$('#planBody .meal-card.empty[data-key], #planBody .meal-change').forEach(b => b.onclick = () => { if (!swiped()) editSlot(b.dataset.key); });

  $('#planFoot').innerHTML = `<div class="row spread" style="margin-top:14px">
      ${S.day !== today ? `<button class="btn ghost sm" id="dToday">Back to today</button>` : '<span></span>'}
      ${admin ? `<button class="btn sm" id="wToList">Add week to shopping list</button>` : ''}
    </div>` + (plan.note || admin ? `<div class="card" style="margin-top:10px">
      <div class="section-title" style="margin-top:0">Notes for the week</div>
      ${admin ? `<textarea id="planNote" placeholder="Long run Saturday: pasta Friday night." style="min-height:60px">${esc(plan.note || '')}</textarea>` : `<p>${esc(plan.note)}</p>`}</div>` : '');
  $('#dToday')?.addEventListener('click', () => moveDay(S.day < today ? 1 : -1, today));
  $('#wToList')?.addEventListener('click', () => addWeekToList(S.weekId));
  const note = $('#planNote');
  if (note) note.onchange = () => savePlan(S.weekId, { ...planOf(S.weekId), note: note.value.trim() });
}

function savePlan(w, p) { repo.put(`plans/${w}.json`, p); }
function setSlot(key, val) {
  const w = isoDate(mondayOf(new Date(key.split('|')[0] + 'T12:00')));
  const p = planOf(w); const slots = { ...(p.slots || {}) };
  if (val) slots[key] = val; else delete slots[key];
  savePlan(w, { ...p, slots });
}

function editSlot(key) {
  const [ds, sl] = key.split('|');
  const cur = (planOf(S.weekId).slots || {})[key];
  const d = new Date(ds + 'T12:00');
  const curRecipe = cur?.recipeId && recipeById(cur.recipeId);
  const pref = sl.toLowerCase().startsWith('snack') ? 'snack' : sl.toLowerCase();
  openSheet(`<div class="sheet-head"><h2>${esc(sl)} · ${d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}</h2>${closeBtn()}</div>
    ${curRecipe ? `<div class="row" style="margin-bottom:10px"><button class="btn sm" id="sView">View ${esc(curRecipe.title)}</button></div>` : ''}
    <input type="search" id="sq" placeholder="Search recipes">
    <div class="option-list" id="sOpts" style="margin-top:6px"></div>
    <div class="section-title">Or just write something</div>
    <div class="row"><input type="text" id="sText" class="grow" placeholder="Leftovers, eating out, pizza night…" value="${esc(cur?.text || '')}"><button class="btn" id="sSaveText">Set</button></div>
    ${cur ? `<p><button class="btn danger sm" id="sClear">Clear this meal</button></p>` : ''}`,
  root => {
    const favs = new Set(hh().favourites || []);
    const draw = () => {
      const q = normTerm($('#sq', root).value);
      const list = allRecipes().filter(r => q ? normTerm(r.title).includes(q) : mealOf(r) === pref)
        .sort((a, b) => (+favs.has(b.id) - +favs.has(a.id)) || (+!!b.own - +!!a.own) || a.title.localeCompare(b.title));
      $('#sOpts', root).innerHTML = list.slice(0, 50).map(r => `<button data-id="${esc(r.id)}">${favs.has(r.id) ? '★ ' : ''}${esc(r.title)} <span class="small muted">${r.own ? 'our recipe' : 'library'}</span></button>`).join('')
        || `<p class="muted small">Nothing matches. Write something below instead.</p>`;
      $$('#sOpts button', root).forEach(b => b.onclick = () => { setSlot(key, { recipeId: b.dataset.id }); closeSheet(); });
    };
    draw();
    $('#sq', root).oninput = draw;
    $('#sView', root)?.addEventListener('click', () => showRecipe(cur.recipeId));
    $('#sSaveText', root).onclick = () => { const t = $('#sText', root).value.trim(); setSlot(key, t ? { text: t } : null); closeSheet(); };
    $('#sClear', root)?.addEventListener('click', () => { setSlot(key, null); closeSheet(); });
  });
}

function pickPlanSlot(recipe) {
  const days = weekDays(S.weekId);
  const m = cap(mealOf(recipe));
  openSheet(`<div class="sheet-head"><h2>Add “${esc(recipe.title)}”</h2>${closeBtn()}</div>
    <p class="small muted">Week of ${esc(weekLabel(S.weekId))} (change the day in the Meal Plan tab)</p>
    <div class="row wrap">
      <label class="field grow">Day<select id="pDay">${days.map(d => `<option value="${isoDate(d)}">${d.toLocaleDateString('en-CA', { weekday: 'long', month: 'short', day: 'numeric' })}</option>`).join('')}</select></label>
      <label class="field grow">Meal<select id="pSlot">${slotsOf().map(s => `<option ${s === m || (m === 'Snack' && s === 'Snacks') ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
    </div>
    <p><button class="btn primary" id="pGo">Add to plan</button></p>`,
  root => {
    $('#pGo', root).onclick = () => { setSlot(`${$('#pDay', root).value}|${$('#pSlot', root).value}`, { recipeId: recipe.id }); closeSheet(); toast('Added to the meal plan'); };
  });
}

/* ================================================================== */
/* PLAN MY WEEK (meal-kit style picker)                                */
/* ================================================================== */
let P = null; // planner state

function mountPlanner() {
  const now = new Date();
  const thisWeek = isoDate(mondayOf());
  // From Friday on, default to planning next week.
  const week = now.getDay() === 5 || now.getDay() === 6 || now.getDay() === 0 ? shiftWeek(thisWeek, 1) : thisWeek;
  if (!P) P = { step: 1, week, days: new Set(), meals: new Set(PLAN_MEALS), keep: true, picks: {}, shown: {}, seen: {}, active: 'Dinner', assign: {}, addToList: true };
  renderPlanner();
}

function plannerDefaultDays() {
  const today = isoDate(new Date());
  const away = new Set(planOf(P.week).away || []);
  P.days = new Set(weekDays(P.week).map(isoDate).filter(d => d >= today && !away.has(d)));
}

function renderPlanner() {
  if (!P.days.size && P.step === 1 && !P.touched) plannerDefaultDays();
  view.innerHTML = `<div id="tabRoot" class="planner">
    <div class="row spread" style="margin-bottom:6px">
      <button class="btn ghost sm" id="pExit">‹ Meal plan</button>
      <span class="small muted">Step ${P.step} of 3</span>
    </div>
    <div id="pBody"></div></div>`;
  $('#pExit').onclick = () => { P = null; go('plan'); };
  [plannerStep1, plannerStep2, plannerStep3][P.step - 1]();
}

/* Step 1: when are you home? */
function plannerStep1() {
  const today = isoDate(new Date());
  const thisWeek = isoDate(mondayOf());
  const existing = planOf(P.week).slots || {};
  $('#pBody').innerHTML = `
    <h2 class="p-title">When are you home?</h2>
    <p class="muted small">Tap the days you’ll be cooking. Days you skip are marked “away” on the plan.</p>
    <div class="chips" style="margin:6px 0 4px">
      <button class="chip" data-week="${thisWeek}" aria-pressed="${P.week === thisWeek}">This week</button>
      <button class="chip" data-week="${shiftWeek(thisWeek, 1)}" aria-pressed="${P.week === shiftWeek(thisWeek, 1)}">Next week</button>
    </div>
    <div class="day-pick">${weekDays(P.week).map(d => {
      const ds = isoDate(d), past = ds < today;
      const filled = PLAN_MEALS.filter(m => existing[`${ds}|${m}`]).length;
      return `<button class="day-chip" data-day="${ds}" aria-pressed="${P.days.has(ds)}" ${past ? 'disabled' : ''}>
        <b>${d.toLocaleDateString('en-CA', { weekday: 'short' })}</b><span>${d.getDate()}</span>${filled ? `<i>${filled} planned</i>` : ''}</button>`;
    }).join('')}</div>
    <h2 class="p-title" style="margin-top:18px">Which meals should I suggest?</h2>
    <div class="chips" style="flex-wrap:wrap">${PLAN_MEALS.map(m => `<button class="chip" data-meal="${m}" aria-pressed="${P.meals.has(m)}">${m}</button>`).join('')}</div>
    <label class="row small" style="margin-top:12px"><input type="checkbox" id="pKeep" ${P.keep ? 'checked' : ''}> Keep meals already in the plan</label>
    <div class="p-foot"><span class="small muted" id="pCount"></span><button class="btn primary" id="pNext">Choose meals ›</button></div>`;
  const count = () => {
    const n = needed();
    $('#pCount').textContent = `${P.days.size} day${P.days.size === 1 ? '' : 's'} · ${Object.values(n).reduce((a, b) => a + b, 0)} meals to pick`;
    $('#pNext').disabled = !Object.values(n).some(Boolean);
  };
  $$('[data-week]').forEach(b => b.onclick = () => { P.week = b.dataset.week; P.touched = false; P.days = new Set(); renderPlanner(); });
  $$('[data-day]').forEach(b => b.onclick = () => { P.touched = true; const d = b.dataset.day; P.days.has(d) ? P.days.delete(d) : P.days.add(d); b.setAttribute('aria-pressed', P.days.has(d)); count(); });
  $$('[data-meal]').forEach(b => b.onclick = () => { const m = b.dataset.meal; P.meals.has(m) ? P.meals.delete(m) : P.meals.add(m); b.setAttribute('aria-pressed', P.meals.has(m)); count(); });
  $('#pKeep').onchange = e => { P.keep = e.target.checked; count(); };
  $('#pNext').onclick = () => {
    P.step = 2; P.picks = {}; P.shown = {}; P.seen = {};
    P.active = PLAN_MEALS.slice().reverse().find(m => needed()[m]) || 'Dinner'; // start with dinner
    renderPlanner();
  };
  count();
}

// Slots that still need a meal, per meal type.
function slotsNeeded() {
  const existing = planOf(P.week).slots || {};
  const out = {};
  for (const m of PLAN_MEALS) {
    out[m] = !P.meals.has(m) ? [] : [...P.days].sort().filter(d => !(P.keep && existing[`${d}|${m}`])).map(d => `${d}|${m}`);
  }
  return out;
}
const needed = () => Object.fromEntries(Object.entries(slotsNeeded()).map(([m, s]) => [m, s.length]));

/* Suggestion scoring: favourites, deals and variety go up; recently eaten goes down. */
function recentUse() {
  const out = {}; const cutoff = new Date(Date.now() - 28 * 864e5);
  for (const p of repo.list('plans')) {
    for (const [k, v] of Object.entries(p.slots || {})) {
      const d = new Date(k.split('|')[0] + 'T12:00');
      if (v.recipeId && d >= cutoff && d < new Date(P.week + 'T00:00')) out[v.recipeId] = Math.max(out[v.recipeId] || 0, +d);
    }
  }
  return out;
}

function scored(meal) {
  const favs = new Set(hh().favourites || []);
  const recent = recentUse();
  const m = meal.toLowerCase();
  return allRecipes().filter(r => mealOf(r) === m).map(r => {
    const sale = recipeSale(r);
    let s = Math.random() * 2;
    if (favs.has(r.id)) s += 2;
    if (r.own) s += 0.8;
    if (sale) s += sale.weak ? 0.6 : 2;
    const last = recent[r.id];
    if (last) s -= (Date.now() - last) < 14 * 864e5 ? 3 : 1.2;
    return { r, s, sale, last };
  }).sort((a, b) => b.s - a.s);
}

// Fill the shown cards for a meal up to `size`, keeping picks, preferring unseen and varied options.
function fillSuggestions(meal, size) {
  const picked = P.picks[meal] ||= new Set();
  const seen = P.seen[meal] ||= new Set();
  const keep = (P.shown[meal] || []).filter(x => picked.has(x.r.id));
  const pool = scored(meal);
  let fresh = pool.filter(x => !seen.has(x.r.id) && !picked.has(x.r.id));
  if (fresh.length < size - keep.length) { seen.clear(); keep.forEach(x => seen.add(x.r.id)); fresh = pool.filter(x => !picked.has(x.r.id) && !(P.shown[meal] || []).some(y => y.r.id === x.r.id)); }
  const out = [...keep];
  const mains = new Set(keep.map(x => normTerm(x.r.main)));
  for (const pass of [0, 1]) {
    for (const x of fresh) {
      if (out.length >= size) break;
      if (out.some(y => y.r.id === x.r.id)) continue;
      if (pass === 0 && mains.has(normTerm(x.r.main))) continue; // variety first
      out.push(x); mains.add(normTerm(x.r.main));
    }
  }
  out.forEach(x => seen.add(x.r.id));
  P.shown[meal] = out;
}

const MAIN_ICON = [
  [/chicken/, '🍗'], [/turkey/, '🦃'], [/beef|steak|burger/, '🥩'], [/pork|sausage|ham/, '🍖'], [/salmon|fish|cod|tuna/, '🐟'],
  [/shrimp/, '🍤'], [/egg/, '🍳'], [/oat|granola/, '🥣'], [/yogurt|berries/, '🫐'], [/bread|bagel|naan/, '🍞'],
  [/tofu/, '🥢'], [/lentil|chickpea|bean|quinoa/, '🥗'], [/pasta|spaghetti|penne/, '🍝'],
];
const iconFor = r => (MAIN_ICON.find(([re]) => re.test(normTerm(r.main + ' ' + r.title))) || [null, '🍽️'])[1];

function plannerStep2() {
  const need = needed();
  const meals = PLAN_MEALS.filter(m => need[m]);
  if (!meals.includes(P.active)) P.active = meals[meals.length - 1];
  const m = P.active;
  const n = need[m];
  const size = Math.max(6, Math.min(9, n + 3));
  if (!P.shown[m]) fillSuggestions(m, size);
  const picked = P.picks[m] ||= new Set();
  const allPicked = meals.every(x => (P.picks[x]?.size || 0) > 0);
  $('#pBody').innerHTML = `
    <div class="chips">${meals.map(x => `<button class="chip" data-mtab="${x}" aria-pressed="${x === m}">${x} <span class="chip-count">${P.picks[x]?.size || 0}/${need[x]}</span></button>`).join('')}</div>
    <div class="row spread" style="margin:8px 0 2px">
      <h2 class="p-title" style="margin:0">Pick ${n === 1 ? 'a' : `up to ${n}`} ${m.toLowerCase()}${n === 1 ? '' : 's'}</h2>
      <button class="btn sm" id="pRefresh">↻ Refresh</button>
    </div>
    <p class="small muted" style="margin:2px 0 10px">${n > 1 ? `Pick fewer and they’ll repeat across the ${n} days. ` : ''}Refresh swaps the ones you haven’t picked.</p>
    <div class="kit-grid">${P.shown[m].map(({ r, sale, last }) => `
      <div class="kit-card ${picked.has(r.id) ? 'picked' : ''}" data-id="${esc(r.id)}">
        <button class="kit-art meal-${m.toLowerCase()}" data-pick="${esc(r.id)}" aria-label="Pick ${esc(r.title)}">
          <span class="kit-emoji">${iconFor(r)}</span>
          <span class="kit-check">${picked.has(r.id) ? '✓' : '+'}</span>
        </button>
        <div class="kit-info">
          <button class="kit-title" data-pick="${esc(r.id)}">${esc(r.title)}</button>
          <div class="small muted">${[r.prepMins ? r.prepMins + ' min' : '', r.own ? 'our recipe' : '', (r.tags || [])[0]].filter(Boolean).map(esc).join(' · ')}</div>
          ${last ? `<div class="small muted">Had it ${Math.max(1, Math.round((Date.now() - last) / 864e5))} days ago</div>` : ''}
          <button class="btn ghost sm kit-more" data-info="${esc(r.id)}">Recipe</button>
        </div>
      </div>`).join('')}</div>
    <div class="p-foot">
      <button class="btn ghost" id="pBack">‹ Days</button>
      <button class="btn primary" id="pNext" ${allPicked ? '' : 'disabled'}>${allPicked ? 'Review week ›' : `Pick at least one ${meals.find(x => !(P.picks[x]?.size)).toLowerCase()}`}</button>
    </div>`;
  $$('[data-mtab]').forEach(b => b.onclick = () => { P.active = b.dataset.mtab; plannerStep2(); });
  $$('[data-pick]').forEach(b => b.onclick = () => {
    const id = b.dataset.pick;
    if (picked.has(id)) picked.delete(id);
    else { if (picked.size >= n) return toast(`You already have ${n}. Unpick one first.`); picked.add(id); }
    plannerStep2();
  });
  $$('[data-info]').forEach(b => b.onclick = () => showRecipe(b.dataset.info));
  $('#pRefresh').onclick = () => { fillSuggestions(m, size); plannerStep2(); };
  $('#pBack').onclick = () => { P.step = 1; P.touched = true; renderPlanner(); };
  $('#pNext').onclick = () => { autoAssign(); P.step = 3; renderPlanner(); };
}

// Spread picked recipes across the days: each pick once before any repeats, no same dinner two nights running.
function autoAssign() {
  P.assign = {};
  const need = slotsNeeded();
  for (const m of PLAN_MEALS) {
    const ids = [...(P.picks[m] || [])].sort(() => Math.random() - .5);
    if (!ids.length) continue;
    need[m].forEach((key, i) => { P.assign[key] = ids[i % ids.length]; });
  }
}

function plannerStep3() {
  const need = slotsNeeded();
  const days = [...new Set(Object.values(need).flat().map(k => k.split('|')[0]))].sort();
  const existing = planOf(P.week).slots || {};
  $('#pBody').innerHTML = `
    <h2 class="p-title">Your week</h2>
    <p class="small muted">Tap a meal to swap it for another of your picks.</p>
    ${days.map(ds => {
      const d = new Date(ds + 'T12:00');
      return `<section class="day"><div class="day-head">${d.toLocaleDateString('en-CA', { weekday: 'long' })} <small>${d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</small></div>
        ${PLAN_MEALS.map(m => {
          const key = `${ds}|${m}`;
          if (P.assign[key]) return `<button class="slot" data-swap="${esc(key)}"><span class="slot-name">${m}</span><span class="slot-val">${esc(recipeById(P.assign[key])?.title || '')}</span><span class="muted">⇄</span></button>`;
          const ex = existing[key]; const r = ex?.recipeId && recipeById(ex.recipeId);
          return ex ? `<div class="slot"><span class="slot-name">${m}</span><span class="slot-val muted">${esc(r ? r.title : ex.text)} (kept)</span></div>` : '';
        }).join('')}</section>`;
    }).join('')}
    <label class="row" style="margin-top:14px"><input type="checkbox" id="pList" ${P.addToList ? 'checked' : ''}> Add the ingredients to the shopping list</label>
    <div class="p-foot">
      <button class="btn ghost" id="pBack">‹ Meals</button>
      <button class="btn primary" id="pSave">Save the plan</button>
    </div>`;
  $$('[data-swap]').forEach(b => b.onclick = () => {
    const key = b.dataset.swap, m = key.split('|')[1];
    const ids = [...(P.picks[m] || [])];
    if (ids.length < 2) return toast(`Only one ${m.toLowerCase()} picked. Go back to add more.`);
    P.assign[key] = ids[(ids.indexOf(P.assign[key]) + 1) % ids.length];
    plannerStep3();
  });
  $('#pList').onchange = e => P.addToList = e.target.checked;
  $('#pBack').onclick = () => { P.step = 2; renderPlanner(); };
  $('#pSave').onclick = () => {
    const p = planOf(P.week);
    const slots = { ...(p.slots || {}), ...Object.fromEntries(Object.entries(P.assign).map(([k, id]) => [k, { recipeId: id }])) };
    const allDays = weekDays(P.week).map(isoDate);
    const today = isoDate(new Date());
    const away = allDays.filter(d => d >= today && !P.days.has(d));
    savePlan(P.week, { ...p, slots, away });
    const week = P.week, addList = P.addToList;
    P = null; S.weekId = week;
    { const t = isoDate(new Date()); S.day = allDays.includes(t) ? t : allDays[0]; }
    if (addList) addWeekToList(week, true);
    go('plan');
    toast(addList ? 'Plan saved and shopping list updated' : 'Plan saved');
  };
}

/* ================================================================== */
/* SHOPPING LIST                                                       */
/* ================================================================== */
function scaleFor(r) {
  const n = +hh().cookingFor || 0;
  return r.servings && n > r.servings ? n / r.servings : 1; // scale up only; big batches stay as leftovers
}
function roundQty(q, unit) {
  if (q == null) return q;
  if (!unit || ['can', 'pkg', 'jar', 'bunch', 'head', 'clove', 'slice', 'bag', 'box', 'bottle', 'pint', 'stalk'].includes(unit)) return Math.ceil(q - 0.05);
  if ((unit === 'g' || unit === 'ml') && q > 200) return Math.ceil(q / 50) * 50;
  return Math.round(q * 4) / 4;
}

function itemPayload(name, extra = {}) {
  return { name, qty: '', aisle: guessAisle(name, extra.unit), checked: false, addedBy: meId(), createdAt: Date.now(), ...extra };
}
function addItems(items) {
  let t = Date.now();
  for (const it of items) { const { unit, ...rest } = it; repo.put(`shopping/${newId('i')}.json`, { ...rest, createdAt: t++ }); }
}

function ingredientsToItems(ings, extra) {
  const openNames = new Set(shopping().filter(i => !i.checked && !i.fromPlan).map(i => normTerm(i.name)));
  return aggregate(ings)
    .filter(x => !SKIP_ON_LIST.has(normTerm(x.name)) && !openNames.has(normTerm(x.name)))
    .map(x => itemPayload(x.name, {
      unit: x.unit,
      qty: x.parts.map(p => [fmtQty(roundQty(p.qty, p.unit)), p.unit].filter(Boolean).join(' ')).filter(Boolean).join(' + '),
      note: x.recipes.join(', '), ...extra,
    }));
}

function addWeekToList(week, quiet) {
  const today = isoDate(new Date());
  // How many times each recipe appears in the rest of the week.
  const times = {};
  for (const [k, v] of Object.entries(planOf(week).slots || {})) {
    if (k.split('|')[0] < today || !v.recipeId) continue; // past meals are already eaten
    times[v.recipeId] = (times[v.recipeId] || 0) + 1;
  }
  // Batches needed = servings needed ÷ servings per batch (at least one full batch; extra becomes leftovers).
  const n = +hh().cookingFor || 1;
  const ings = [];
  for (const [id, count] of Object.entries(times)) {
    const r = recipeById(id);
    if (!r) continue;
    const batches = Math.max(1, (count * n) / (r.servings || n));
    r.ingredients.forEach(i => ings.push({ ...i, qty: i.qty != null ? i.qty * batches : null, recipe: r.title + (count > 1 ? ` ×${count}` : '') }));
  }
  if (!ings.length) return quiet || toast('No recipes planned for the rest of this week');
  const old = shopping().filter(i => i.fromPlan === week && !i.checked);
  old.forEach(i => repo.del(`shopping/${i.id}.json`));
  const items = ingredientsToItems(ings, { fromPlan: week });
  addItems(items);
  if (!quiet) toast(`${items.length} items on the list${old.length ? ' (refreshed)' : ''}`);
}

function addRecipeToList(r) {
  const sc = scaleFor(r);
  const items = ingredientsToItems(r.ingredients.map(i => ({ ...i, qty: i.qty != null ? i.qty * sc : null, recipe: r.title })), {});
  addItems(items);
  closeSheet(); toast(items.length ? `Added ${items.length} items` : 'Everything is already on the list');
}

function mountList() {
  view.innerHTML = `<div id="tabRoot">
    <form class="add-bar" id="addForm">
      <input type="text" id="addName" placeholder="Add an item (e.g. strawberries)" autocomplete="off" enterkeyhint="done">
      <button class="btn primary" type="submit">Add</button>
    </form>
    <div class="row spread wrap">
      <div class="chips" style="padding:0">
        <button class="chip" data-mode="aisle" aria-pressed="${S.listMode === 'aisle'}">By aisle</button>
        <button class="chip" data-mode="store" aria-pressed="${S.listMode === 'store'}">By store (best deal)</button>
      </div>
      <button class="btn ghost sm" id="liveCheck">Check prices now</button>
    </div>
    <div class="small muted" id="dealStatus" style="margin:6px 2px 0"></div>
    <div id="listBody"></div></div>`;
  $('#addForm').onsubmit = e => {
    e.preventDefault();
    const inp = $('#addName'); const raw = inp.value.trim();
    if (!raw) return;
    const p = parseIngredient(raw);
    const name = p?.qty != null ? p.name : raw;
    addItems([itemPayload(name, { unit: p?.unit, qty: p?.qty != null ? [fmtQty(p.qty), p.unit].filter(Boolean).join(' ') : '' })]);
    inp.value = ''; inp.focus(); updateList();
  };
  $$('[data-mode]').forEach(c => c.onclick = () => { S.listMode = c.dataset.mode; $$('[data-mode]').forEach(x => x.setAttribute('aria-pressed', x === c)); updateList(); });
  $('#liveCheck').onclick = liveCheck;
}

function updateList() {
  if (!$('#listBody')) return;
  const all = shopping();
  const open = all.filter(i => !i.checked), done = all.filter(i => i.checked);
  const dl = deals();
  $('#dealStatus').textContent = dl?.updatedAt
    ? `Flyer prices near ${dl.postalCode || 'you'}, updated ${new Date(dl.updatedAt).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}. New items get prices the next morning.`
    : 'Flyer prices appear after the daily price update runs.';
  if (!all.length) { $('#listBody').innerHTML = `<div class="empty"><b>The list is empty</b><p>Add items above, or use “Plan my week”.</p></div>`; return; }

  let html = '';
  if (S.listMode === 'aisle') {
    for (const a of AISLES) {
      const items = open.filter(i => (i.aisle || 'Other') === a);
      if (items.length) html += `<div class="section-title">${esc(a)}</div><div class="group">${items.map(itemHtml).join('')}</div>`;
    }
  } else {
    const by = new Map();
    for (const i of open) { const best = dealsFor(i.name)[0]; const k = best ? best.store : ''; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
    const stores = [...by.keys()].filter(Boolean).sort((a, b) => by.get(b).length - by.get(a).length);
    for (const st of stores) {
      const rows = by.get(st);
      html += `<div class="section-title">${esc(st)} · ${rows.length} on sale</div><div class="group">${rows.map(itemHtml).join('')}</div>`;
    }
    if (by.get('')?.length) html += `<div class="section-title">No flyer deal found · buy anywhere</div><div class="group">${by.get('').map(itemHtml).join('')}</div>`;
  }
  if (!open.length) html += `<div class="empty">All done! 🎉</div>`;
  if (done.length) {
    html += `<div class="row spread" style="margin-top:14px">
      <button class="btn ghost sm" id="toggleDone">${S.showDone ? 'Hide' : 'Show'} checked (${done.length})</button>
      <button class="btn ghost sm" id="clearDone">Clear checked</button></div>`;
    if (S.showDone) html += `<div class="group">${done.map(itemHtml).join('')}</div>`;
  }
  $('#listBody').innerHTML = html;
  $$('#listBody .check').forEach(c => c.onchange = () => {
    const i = all.find(x => x.id === c.dataset.id);
    repo.put(`shopping/${i.id}.json`, { ...i, checked: c.checked, checkedBy: meId() });
  });
  $$('#listBody .deal').forEach(b => b.onclick = () => showDeals(b.dataset.name));
  $$('#listBody .item-main').forEach(b => b.onclick = () => editItem(b.dataset.id));
  $('#toggleDone')?.addEventListener('click', () => { S.showDone = !S.showDone; updateList(); });
  $('#clearDone')?.addEventListener('click', () => done.forEach(i => repo.del(`shopping/${i.id}.json`)));
}

function itemHtml(i) {
  const d = dealsFor(i.name), best = d[0];
  const who = person(i.addedBy)?.name || i.addedBy;
  const by = i.fromPlan ? 'from meal plan' : (who ? `added by ${who}` : '');
  return `<div class="item ${i.checked ? 'done' : ''}">
    <input type="checkbox" class="check" data-id="${esc(i.id)}" ${i.checked ? 'checked' : ''} aria-label="Got ${esc(i.name)}">
    <div class="grow">
      <div class="item-main" data-id="${esc(i.id)}" role="button" tabindex="0">
        <span class="name">${esc(i.name)}</span>${i.qty ? ` <span class="muted small">· ${esc(i.qty)}</span>` : ''}
        <div class="by">${esc([by, i.fromPlan ? i.note : ''].filter(Boolean).join(' · '))}</div>
      </div>
      ${best && !i.checked ? `<button class="deal" data-name="${esc(i.name)}"><b>${esc(formatDeal(best))}</b> ${esc(best.store)}${best.up && best.up.kind !== 'ea' && best.unit !== 'lb' ? ` · ${esc(fmtUnitPrice(best.up))}` : ''}${best.story ? ' · ' + esc(best.story) : ''}${d.length > 1 ? ` · +${d.length - 1} more` : ''}</button>` : ''}
    </div></div>`;
}

function editItem(id) {
  const i = shopping().find(x => x.id === id);
  if (!i) return;
  openSheet(`<div class="sheet-head"><h2>Edit item</h2>${closeBtn()}</div>
    <form id="iForm" class="stack">
      <label class="field">Item<input type="text" name="name" value="${esc(i.name)}"></label>
      <label class="field">Quantity<input type="text" name="qty" value="${esc(i.qty || '')}" placeholder="2 lb, 1 bag…"></label>
      <label class="field">Aisle<select name="aisle">${AISLES.map(a => `<option ${a === i.aisle ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <div class="row spread"><button type="button" class="btn danger" id="iDel">Remove</button><button class="btn primary">Save</button></div>
    </form>`,
  root => {
    $('#iForm', root).onsubmit = e => {
      e.preventDefault(); const f = new FormData(e.target);
      repo.put(`shopping/${id}.json`, { ...i, name: String(f.get('name')).trim() || i.name, qty: String(f.get('qty')).trim(), aisle: f.get('aisle') });
      closeSheet();
    };
    $('#iDel', root).onclick = () => { repo.del(`shopping/${id}.json`); closeSheet(); };
  });
}

function showDeals(name) {
  const d = dealsFor(name);
  openSheet(`<div class="sheet-head"><h2>${esc(name)} on sale</h2>${closeBtn()}</div>
    ${d.map(x => `<div class="deal-row">
      ${/^https:\/\//.test(x.image) ? `<img src="${esc(x.image)}" alt="" loading="lazy">` : ''}
      <div class="grow"><b>${esc(formatDeal(x))}</b> at <b>${esc(x.store)}</b>${x.was ? ` <span class="muted small">(was $${x.was.toFixed(2)})</span>` : ''}
        ${x.up ? `<div class="small"><b>${esc(fmtUnitPrice(x.up))}</b> unit price</div>` : ''}
        <div class="small">${esc(x.name)}</div>
        <div class="small muted">${esc(x.story)}${x.validTo ? ` · until ${new Date(x.validTo).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })}` : ''}</div></div>
    </div>`).join('')}
    <p class="small muted">Sorted by unit price, from this week’s flyers via Flipp. Check sizes in store.</p>`);
}

async function liveCheck() {
  const btn = $('#liveCheck');
  const names = [...new Set(shopping().filter(i => !i.checked).map(i => normTerm(i.name)))];
  if (!names.length) return toast('Nothing on the list to check');
  btn.disabled = true; btn.textContent = 'Checking…';
  let ok = 0, failed = false;
  for (const n of names) {
    try {
      const jsons = [];
      for (const q of searchTerms(n)) { const res = await fetch(flippUrl(q, hh().postalCode)); if (!res.ok) throw new Error(res.status); jsons.push(await res.json()); }
      S.live[n] = pickDeals(jsons, n, hh().stores || DEFAULT_STORES); ok++; updateList();
    } catch { failed = true; break; }
  }
  try { sessionStorage.setItem('fk_live', JSON.stringify(S.live)); } catch {}
  btn.disabled = false; btn.textContent = 'Check prices now';
  toast(failed && !ok ? 'Your browser can’t reach Flipp directly. Prices update every morning.' : `Checked ${ok} item${ok === 1 ? '' : 's'}`);
}

function updateBadge() {
  const n = shopping().filter(i => !i.checked).length;
  const b = $('#listBadge'); b.hidden = !n; b.textContent = n;
}

/* ================================================================== */
/* SETTINGS                                                            */
/* ================================================================== */
function openSettings() {
  const h = hh(), admin = isAdmin(), c = repo.cfg;
  const ago = t => !t ? 'never' : (Date.now() - t < 60000 ? 'just now' : new Date(t).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' }));
  openSheet(`<div class="sheet-head"><h2>Settings</h2>${closeBtn()}</div>
    <div class="stack">
      <div class="card small">
        ${c.demo ? '<b>Demo mode</b>: everything is saved on this phone only.' : `<dl class="kv">
          <dt>Sync</dt><dd>${esc(repo.status.state === 'err' ? repo.status.msg : navigator.onLine ? 'Online' : 'Offline')}</dd>
          <dt>Last synced</dt><dd>${esc(ago(repo.status.at))}</dd>
          <dt>Waiting to sync</dt><dd>${repo.waiting}</dd>
          <dt>Data</dt><dd>${esc(c.owner + '/' + c.repo)}</dd>
          <dt>App version</dt><dd>${APP_VERSION}</dd></dl>`}
        <div class="row wrap" style="margin-top:8px">
          ${c.demo ? '<button class="btn sm primary" id="sConnect">Connect to GitHub</button>' : '<button class="btn sm" id="sNow">Sync now</button><button class="btn ghost sm" id="sKey">Replace access key</button>'}
        </div>
      </div>

      <label class="field">This phone is
        <select id="sMe">${h.people.map(p => `<option value="${esc(p.id)}" ${p.id === meId() ? 'selected' : ''}>${esc(p.name)}${p.role === 'organizer' ? ' (organizer)' : ''}</option>`).join('')}</select></label>

      ${admin ? `
      <div class="section-title">Family</div>
      <div class="small muted">Organizers can change recipes, the meal plan and settings. Everyone can add to and check off the shopping list.</div>
      <div class="group" id="people">${h.people.map((p, i) => `<div class="item"><input type="text" class="grow" data-pname="${i}" value="${esc(p.name)}">
        <select data-prole="${i}" style="width:auto"><option value="member" ${p.role !== 'organizer' ? 'selected' : ''}>Member</option><option value="organizer" ${p.role === 'organizer' ? 'selected' : ''}>Organizer</option></select></div>`).join('')}</div>
      <button class="btn ghost sm" id="addPerson">+ Add a person</button>

      <div class="section-title">Cooking</div>
      <label class="field">Household name<input type="text" id="hName" value="${esc(h.name || '')}"></label>
      <label class="field">Usually cooking for (people)<input type="number" id="hCook" min="1" value="${esc(h.cookingFor || 3)}"></label>
      <label class="field">Meals in the plan<input type="text" id="hSlots" value="${esc(slotsOf().join(', '))}"></label>

      <div class="section-title">Flyer deals</div>
      <div class="chips" style="flex-wrap:wrap">${KNOWN_STORES.map(s => `<button class="chip" data-store="${esc(s)}" aria-pressed="${(h.stores || []).includes(s)}">${esc(s)}</button>`).join('')}</div>
      <label class="field">Postal code<input type="text" id="hPostal" value="${esc(h.postalCode || '')}" placeholder="K1C 1A1"></label>
      <label class="field">Always check prices for (comma separated)<input type="text" id="hWatch" value="${esc((h.watchlist || []).join(', '))}"></label>
      <button class="btn primary" id="hSave">Save settings</button>` : ''}

      ${c.demo ? '<button class="btn danger sm" id="sReset">Erase demo data</button>' : '<button class="btn ghost danger" id="sOut">Disconnect this phone</button>'}
    </div>`,
  root => {
    $('#sMe', root).onchange = e => { repo.setMe(e.target.value); closeSheet(); go(S.tab === 'planner' ? 'plan' : S.tab); toast(`This phone is now ${person(e.target.value)?.name}`); };
    $('#sNow', root)?.addEventListener('click', () => { closeSheet(); repo.sync(true).then(() => toast(repo.status.state === 'err' ? repo.status.msg : 'Synced')); });
    $('#sKey', root)?.addEventListener('click', () => { closeSheet(); renderSetup(true); });
    $('#sConnect', root)?.addEventListener('click', () => { closeSheet(); renderSetup(false); });
    $$('[data-store]', root).forEach(b => b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'));
    $('#addPerson', root)?.addEventListener('click', () => {
      const name = prompt('Name'); if (!name) return;
      const id = normTerm(name).replace(/ /g, '-') || newId('p');
      repo.put('household.json', { ...hh(), people: [...hh().people, { id, name: name.trim(), role: 'member' }] });
      closeSheet(); openSettings();
    });
    $('#hSave', root)?.addEventListener('click', () => {
      const people = h.people.map((p, i) => ({ ...p, name: $(`[data-pname="${i}"]`, root).value.trim() || p.name, role: $(`[data-prole="${i}"]`, root).value }));
      if (!people.some(p => p.role === 'organizer')) return toast('Keep at least one organizer');
      repo.put('household.json', {
        ...hh(), people,
        name: $('#hName', root).value.trim() || 'Family Kitchen',
        cookingFor: Math.max(1, +$('#hCook', root).value || 3),
        mealSlots: $('#hSlots', root).value.split(',').map(s => s.trim()).filter(Boolean),
        stores: $$('[data-store][aria-pressed="true"]', root).map(b => b.dataset.store),
        postalCode: $('#hPostal', root).value.trim().toUpperCase(),
        watchlist: $('#hWatch', root).value.split(',').map(s => s.trim()).filter(Boolean),
      });
      closeSheet(); toast('Settings saved'); refresh();
    });
    $('#sOut', root)?.addEventListener('click', async () => {
      if (repo.waiting && !confirm(`${repo.waiting} change(s) haven’t synced yet and will be lost. Disconnect anyway?`)) return;
      if (!repo.waiting && !confirm('Remove the kitchen data from this phone? It stays safe on GitHub.')) return;
      await repo.disconnect(); location.hash = ''; location.reload();
    });
    $('#sReset', root)?.addEventListener('click', async () => { if (confirm('Erase all demo data on this phone?')) { await repo.disconnect(); location.reload(); } });
  });
}

/* ---------------- sheet + toast ---------------- */
const sheet = $('#sheet');
function closeBtn() { return `<button class="icon-btn" data-close aria-label="Close">✕</button>`; }
function openSheet(html, bind) {
  $('#sheetBody').innerHTML = html;
  $$('[data-close]', sheet).forEach(b => b.onclick = closeSheet);
  bind && bind(sheet);
  if (!sheet.open) sheet.showModal();
}
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800);
}
