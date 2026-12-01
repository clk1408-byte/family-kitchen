// Flyer-deal matching, shared by the app (browser) and the daily job (scripts/fetch-deals.mjs).
// Source: Flipp's flyer search feed (unofficial, the one its own app uses; may change without notice).
//
// How an item on your list becomes "best deal":
//  1. Flipp search: the term (and any synonyms) is searched near your postal code. Flipp already
//     indexes every chain's flyer, so "chicken breast" finds No Frills' "CHICKEN BREAST" and Metro's
//     "Maple Leaf Prime Chicken Breasts" alike.
//  2. Filter: keep only food items from your chosen stores that are still valid, whose name contains
//     every key word of your item (or of one of its synonyms), plural-insensitive.
//  3. Compare like with like: each price is turned into a unit price ($/kg for weight, $/L for volume,
//     $/each for counts) using the flyer's unit (/lb, /kg, /100 g, ea) or the size in the name
//     ("450 g", "1.2 kg", "12 pack"), and multi-buys ("2/$5") are divided out.
//  4. Sort by unit price within the most common unit kind, so $/lb is never compared with "each".

export const FLIPP_URL = 'https://backflipp.wishabi.com/flipp/items/search';

export const KNOWN_STORES = [
  'Loblaws', 'Your Independent Grocer', 'No Frills', 'Real Canadian Superstore',
  'Metro', 'Food Basics', 'Walmart', 'Costco',
  'Farm Boy', 'Sobeys', 'FreshCo',
  'Giant Tiger', 'Wholesale Club', 'T&T Supermarket', 'Adonis',
];
export const DEFAULT_STORES = [
  'Loblaws', 'Your Independent Grocer', 'No Frills', 'Real Canadian Superstore',
  'Metro', 'Food Basics', 'Walmart', 'Costco', 'Farm Boy', 'Sobeys', 'FreshCo',
];

// Different words flyers use for the same thing. Key and values are all searched/matched.
export const SYNONYMS = {
  'yogurt': ['yoghurt'],
  'greek yogurt': ['greek yoghurt'],
  'green onion': ['scallion', 'green onions'],
  'bell pepper': ['sweet pepper', 'peppers'],
  'red pepper': ['sweet red pepper', 'red sweet pepper', 'sweet pepper'],
  'ground beef': ['lean ground beef', 'extra lean ground beef', 'medium ground beef'],
  'chickpeas': ['chick peas', 'garbanzo'],
  'cilantro': ['coriander'],
  'zucchini': ['zucchini squash'],
  'chicken thighs': ['chicken thigh'],
  'white fish': ['cod', 'haddock', 'tilapia', 'basa'],
  'cod': ['cod fillets'],
  'shrimp': ['prawns'],
  'whole wheat spaghetti': ['spaghetti'],
  'flank steak': ['flank steak', 'stir fry beef', 'sirloin'],
  'pork chops': ['pork loin chops', 'pork chop'],
  'whole chicken': ['fresh whole chicken', 'roasting chicken'],
  'tortillas': ['tortilla wraps', 'wraps'],
  'large tortillas': ['tortilla wraps', 'tortillas'],
  'small tortillas': ['tortillas'],
  'romaine lettuce': ['romaine', 'romaine hearts'],
  'potatoes': ['potato'],
  'baby potatoes': ['mini potatoes', 'potatoes'],
  'coleslaw mix': ['coleslaw'],
  'cheddar': ['cheddar cheese'],
  'shredded cheddar': ['shredded cheese', 'cheddar'],
  'shredded mozzarella': ['shredded cheese', 'mozzarella'],
  'marinara sauce': ['pasta sauce'],
  'whole grain bread': ['bread'],
  'english muffins': ['english muffin'],
  'frozen berries': ['frozen fruit'],
  'blueberries': ['blueberry'],
};

// Words that describe size or prep rather than the product.
const FILLER = new Set(['fresh', 'large', 'small', 'medium', 'chopped', 'diced', 'sliced', 'minced', 'grated',
  'boneless', 'skinless', 'organic', 'whole', 'of', 'and', 'the', 'for', 'or', 'pack', 'bag', 'can', 'box', 'jar',
  'baby', 'lean', 'extra', 'thick', 'firm', 'plain', 'cooked', 'raw', 'canned']);

// Words that turn a product into a different one (prepared, processed or a different form).
// A flyer item with one of these is skipped unless your item says it too: "salmon" won't match
// "salmon & lobster rangoon" or "smoked salmon", but "smoked salmon" still matches itself.
const OTHER_PRODUCT = ['rangoon', 'ring', 'nugget', 'burger', 'patty', 'patties', 'sausage', 'dumpling', 'pie', 'soup',
  'sauce', 'seasoning', 'treat', 'chip', 'flavour', 'flavor', 'smoked', 'cooked', 'breaded', 'prepared', 'griller',
  'marinated', 'kebab', 'skewer', 'dip', 'kit', 'boiled', 'egg white', 'substitute', 'broth', 'stock', 'jerky',
  'cracker', 'bar', 'cereal', 'candy', 'chocolate', 'juice', 'drink', 'baby food', 'pet', 'dog', 'cat', 'shampoo', 'lotion',
  'popsicle', 'ice cream', 'pizza', 'wrap', 'sandwich', 'meal', 'bowl', 'entree', 'frozen dinner', 'stuffed', 'pudding'];
function isOtherProduct(name, term) {
  const n = ' ' + normTerm(name).split(' ').map(stem).join(' ') + ' ';
  const t = ' ' + normTerm(term).split(' ').map(stem).join(' ') + ' ';
  // Bilingual flyers repeat the name in French; only the English half matters here.
  return OTHER_PRODUCT.some(w => { const sw = ' ' + w.split(' ').map(stem).join(' ') + ' '; return n.includes(sw) && !t.includes(sw); });
}

// Flipp's top-level categories that count as groceries.
const FOOD_L1 = new Set(['Food, Beverages & Tobacco']);

export function normTerm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9à-ÿ ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|xes|oes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
function tokens(term) {
  return normTerm(term).split(' ').filter(w => w.length > 2 && !FILLER.has(w)).map(stem);
}
function nameTokens(name) { return new Set(normTerm(name).split(' ').map(stem)); }

// The search terms to send to Flipp for one list item (item first, then synonyms).
export function searchTerms(term) {
  const t = normTerm(term);
  return [t, ...(SYNONYMS[t] || [])].filter((v, i, a) => v && a.indexOf(v) === i);
}

function storeMatches(merchant, stores) {
  const m = String(merchant || '').toLowerCase();
  return stores.some(s => { const t = s.toLowerCase(); return m === t || m.startsWith(t); });
}

/* ---------- unit prices ---------- */
const G_PER = { g: 1, kg: 1000, lb: 453.6, oz: 28.35 };
const ML_PER = { ml: 1, l: 1000 };

// Returns { kind: 'kg'|'L'|'ea', value } or null.
// The flyer's unit text, e.g. "lb", "LB", "/lb - 19,82$/kg", "lb $13.23/kg", "EACH", "ea.", "or $2.29 EA." -> lb | kg | 100g | ea | ''
export function baseUnit(unit) {
  const t = String(unit || '').toLowerCase().replace(/^[\s/]+/, '');
  if (/^lbs?\b/.test(t)) return 'lb';
  if (/^kg\b/.test(t)) return 'kg';
  if (/^100\s*g\b/.test(t)) return '100g';
  if (/^(ea|each)\b/.test(t)) return 'ea';
  return '';
}

export function unitPrice(price, unit, name, story = '') {
  const u = baseUnit(unit);
  if (u === 'lb') return { kind: 'kg', value: price * 1000 / G_PER.lb };
  if (u === 'kg') return { kind: 'kg', value: price };
  if (u === '100g') return { kind: 'kg', value: price * 10 };
  const text = (String(name) + ' ' + String(story)).toLowerCase();
  // "per lb" style prices hidden in the sale story, e.g. "4.39/kg"
  if (!u || u === 'ea') {
    const m = text.match(/(\d+(?:\.\d+)?)\s*(?:x\s*)?(\d+(?:\.\d+)?)?\s*(kg|g|lb|oz|ml|l)\b/);
    if (m) {
      const count = m[2] ? parseFloat(m[1]) : 1;
      const size = parseFloat(m[2] || m[1]);
      const un = m[3];
      if (G_PER[un] && size > 0) return { kind: 'kg', value: price / (count * size * G_PER[un] / 1000), pkg: true };
      if (ML_PER[un] && size > 0) return { kind: 'L', value: price / (count * size * ML_PER[un] / 1000) };
    }
    const pk = text.match(/(\d+)\s*(?:pack|pk|ct|count|un)\b/);
    if (pk && +pk[1] > 1) return { kind: 'ea', value: price / +pk[1] };
    return { kind: 'ea', value: price };
  }
  return null;
}

export function fmtUnitPrice(up) {
  if (!up) return '';
  if (up.kind === 'kg' && (up.show === '100g' || (up.pkg && up.show !== 'lb'))) return `$${(up.value / 10).toFixed(2)}/100 g`;
  if (up.kind === 'kg') return `$${(up.value * G_PER.lb / 1000).toFixed(2)}/lb`;
  if (up.kind === 'L') return `$${up.value.toFixed(2)}/L`;
  return `$${up.value.toFixed(2)} each`;
}

// Turn raw Flipp responses (one per search term) into a short, sorted deal list for one list item.
export function pickDeals(jsons, term, stores, max = 5) {
  const variants = searchTerms(term).map(tokens).filter(t => t.length);
  if (!variants.length) return [];
  const all = (Array.isArray(jsons) ? jsons : [jsons]).flatMap(j => Array.isArray(j?.items) ? j.items : []);
  const now = Date.now();
  const out = []; const seen = new Set();
  for (const it of all) {
    if (it.item_type && it.item_type !== 'flyer') continue;
    if (typeof it.current_price !== 'number' || it.current_price <= 0) continue;
    if (it._L1 && !FOOD_L1.has(it._L1)) continue;
    if (!storeMatches(it.merchant_name, stores)) continue;
    if (it.valid_to && Date.parse(it.valid_to) < now) continue;
    const nt = nameTokens(it.name);
    if (!variants.some(toks => toks.every(t => nt.has(t)))) continue;
    if (isOtherProduct(it.name, term)) continue;
    const key = it.merchant_name + '|' + normTerm(it.name) + '|' + it.current_price;
    if (seen.has(key)) continue; seen.add(key);

    // Multi-buy: "2/" or "2 for" before the price means the price is for 2.
    let price = it.current_price;
    const multi = String(it.pre_price_text || '').match(/(\d+)\s*(\/|for)/i);
    if (multi && +multi[1] > 1) price = price / +multi[1];
    const unit = baseUnit(it.post_price_text) || String(it.post_price_text || '').replace(/^\//, '').trim();
    const up = unitPrice(price, unit, it.name, it.sale_story);

    out.push({
      store: it.merchant_name, name: it.name, price: it.current_price, unit,
      pre: it.pre_price_text || '', was: typeof it.original_price === 'number' ? it.original_price : null,
      story: it.sale_story || '', validTo: it.valid_to || '',
      image: it.clean_image_url || it.clipping_image_url || '',
      up,
    });
  }
  // Compare within the most common unit kind; others follow, cheapest first.
  const counts = {};
  out.forEach(d => { const k = d.up?.kind || 'none'; counts[k] = (counts[k] || 0) + 1; });
  const mainKind = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  out.sort((a, b) => {
    const ka = (a.up?.kind || 'none') === mainKind ? 0 : 1, kb = (b.up?.kind || 'none') === mainKind ? 0 : 1;
    if (ka !== kb) return ka - kb;
    return (a.up?.value ?? a.price) - (b.up?.value ?? b.price);
  });
  // One weight unit per item: $/lb if anything is sold loose by weight (meat, produce), else $/100 g (packages).
  const show = out.some(d => d.up?.kind === 'kg' && !d.up.pkg) ? 'lb' : '100g';
  out.forEach(d => { if (d.up?.kind === 'kg') d.up.show = show; });
  return out.slice(0, max);
}

export function flippUrl(term, postalCode) {
  const pc = String(postalCode || 'K1C1A1').replace(/\s+/g, '').toUpperCase();
  return `${FLIPP_URL}?locale=en-ca&postal_code=${encodeURIComponent(pc)}&q=${encodeURIComponent(normTerm(term))}`;
}

// "$4.88/lb" or "2 for $5.00" as printed in the flyer
export function formatDeal(d) {
  const unit = d.unit && d.unit !== 'ea' ? `/${d.unit}` : '';
  const pre = d.pre ? d.pre.replace(/\/\s*$/, ' for') + ' ' : '';
  return `${pre}$${d.price.toFixed(2)}${unit}`;
}
