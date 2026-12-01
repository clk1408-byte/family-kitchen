// Daily flyer-price job. Runs inside the PRIVATE data repo's GitHub Action
// (family-kitchen-data/.github/workflows/deals.yml), with the data repo as the working folder.
// It reads the shopping list, staples, meal plans and recipes, looks each item up on Flipp,
// and writes deals.json, which the Action then commits. No keys or secrets needed.
//
// Try it on your computer without any data:  node scripts/fetch-deals.mjs --dry "chicken breast" eggs
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pickDeals, flippUrl, normTerm, searchTerms, DEFAULT_STORES } from '../js/deals-core.js';
import { LIBRARY } from '../js/library.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SKIP = new Set(['salt', 'pepper', 'black pepper', 'salt and pepper', 'water', 'ice']);
const DIR = process.cwd();
const MAX_TERMS = 220;

const readJson = async p => { try { return JSON.parse(await readFile(join(DIR, p), 'utf8')); } catch { return null; } };
async function readDir(d) {
  let names = [];
  try { names = (await readdir(join(DIR, d))).filter(n => n.endsWith('.json')); } catch {}
  const out = [];
  for (const n of names) { const j = await readJson(join(d, n)); if (j) out.push({ ...j, id: n.slice(0, -5) }); }
  return out;
}
// Ingredient line or object -> product name ("1 1/2 cups brown rice, rinsed" -> "brown rice")
function ingName(i) {
  if (i && typeof i === 'object') return i.name;
  return String(i).replace(/^[\d\s./½⅓⅔¼¾⅛-]+/, '')
    .replace(/^(tsp|tbsp|cups?|ml|l|g|kg|oz|lbs?|cans?|pkg|bunch|cloves?|slices?|heads?|bags?|jars?|pint|stalks?)\b\.?\s*/i, '')
    .replace(/\(.*?\)/g, '').split(',')[0].trim();
}
function mondayId(d = new Date()) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const z = n => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`;
}

async function search(q, postal) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(flippUrl(q, postal), { headers: { 'User-Agent': 'FamilyKitchen/2.0 (personal grocery list)', Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (attempt === 3) { console.warn(`  ! ${q}: ${e.message}`); return null; }
      await sleep(2000 * attempt);
    }
  }
}

async function dealsFor(term, postal, stores) {
  const jsons = [];
  for (const q of searchTerms(term)) { const j = await search(q, postal); if (j) jsons.push(j); await sleep(500); }
  return jsons.length ? pickDeals(jsons, term, stores) : null;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--dry') {
    for (const t of (args.length > 1 ? args.slice(1) : ['chicken breast', 'eggs'])) {
      const d = await dealsFor(t, process.env.POSTAL_CODE || 'K1C1A1', DEFAULT_STORES);
      console.log(`\n${t}:`);
      (d || []).forEach(x => console.log(`  ${x.store.padEnd(26)} $${x.price}${x.unit ? '/' + x.unit : ''}  ${x.name}  ${x.story}`));
    }
    return;
  }

  const h = (await readJson('household.json')) || {};
  const stores = h.stores?.length ? h.stores : DEFAULT_STORES;
  const postal = h.postalCode || 'K1C1A1';
  const own = await readDir('recipes');
  const byId = Object.fromEntries([...LIBRARY, ...own].map(r => [r.id, r]));

  // Most important first, in case the list gets long.
  const ordered = [];
  const add = t => { const n = normTerm(t); if (n && !SKIP.has(n) && !ordered.includes(n)) ordered.push(n); };
  (await readDir('shopping')).filter(i => !i.checked).forEach(i => add(i.name));
  (h.watchlist || []).forEach(add);
  for (const wk of [mondayId(), mondayId(new Date(Date.now() + 7 * 864e5))]) {
    const plan = await readJson(`plans/${wk}.json`);
    for (const s of Object.values(plan?.slots || {})) (byId[s.recipeId]?.ingredients || []).forEach(i => add(ingName(i)));
  }
  // Main ingredient of every recipe, so "Plan my week" can show what's on sale.
  [...own, ...LIBRARY].forEach(r => r.main && add(r.main));

  const terms = ordered.slice(0, MAX_TERMS);
  console.log(`${terms.length} items to price near ${postal}`);
  const results = {}; let found = 0;
  for (const t of terms) {
    const d = await dealsFor(t, postal, stores);
    if (d) { results[t] = d; if (d.length) found++; }
  }
  await writeFile(join(DIR, 'deals.json'), JSON.stringify({ updatedAt: Date.now(), postalCode: postal, stores, results }, null, 1) + '\n');
  console.log(`deals.json written: ${found}/${terms.length} items have a flyer deal`);
}

main().catch(e => { console.error(e); process.exit(1); });
