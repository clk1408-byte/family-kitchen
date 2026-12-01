import { normTerm } from './deals-core.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- dates / weeks (week starts Monday) ---------- */
export function isoDate(d) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function mondayOf(d = new Date()) {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}
export function weekDays(weekId) {
  const [y, mo, da] = weekId.split('-').map(Number);
  return Array.from({ length: 7 }, (_, i) => new Date(y, mo - 1, da + i));
}
export function shiftWeek(weekId, n) {
  const d = weekDays(weekId)[0];
  d.setDate(d.getDate() + 7 * n);
  return isoDate(d);
}
export function weekLabel(weekId) {
  const days = weekDays(weekId);
  const f = d => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  return `${f(days[0])} – ${f(days[6])}`;
}

/* ---------- ingredients ---------- */
const UNITS = {
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbs: 'tbsp',
  cup: 'cup', cups: 'cup', c: 'cup', ml: 'ml', l: 'L', litre: 'L', liter: 'L', litres: 'L', liters: 'L',
  g: 'g', gram: 'g', grams: 'g', kg: 'kg', oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  can: 'can', cans: 'can', pkg: 'pkg', package: 'pkg', packages: 'pkg', bunch: 'bunch', bunches: 'bunch',
  clove: 'clove', cloves: 'clove', slice: 'slice', slices: 'slice', pinch: 'pinch', head: 'head', heads: 'head',
  bag: 'bag', bags: 'bag', pint: 'pint', pints: 'pint', stalk: 'stalk', stalks: 'stalk', jar: 'jar', jars: 'jar', dozen: 'dozen', box: 'box', bottle: 'bottle',
};
const UNI = { '½': .5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': .25, '¾': .75, '⅛': .125 };

function parseNum(tok) {
  if (!tok) return null;
  if (UNI[tok] != null) return UNI[tok];
  const m = tok.match(/^(\d+)([½⅓⅔¼¾⅛])$/);
  if (m) return +m[1] + UNI[m[2]];
  if (/^\d+\/\d+$/.test(tok)) { const [a, b] = tok.split('/').map(Number); return b ? a / b : null; }
  if (/^\d*\.?\d+$/.test(tok)) return parseFloat(tok);
  return null;
}

// "1 1/2 cups brown rice, rinsed" -> { qty: 1.5, unit: 'cup', name: 'brown rice', note: 'rinsed' }
export function parseIngredient(line) {
  let s = String(line).trim().replace(/^[-*•]\s*/, '');
  if (!s) return null;
  const toks = s.split(/\s+/);
  let qty = null, i = 0;
  const a = parseNum(toks[0]);
  if (a != null) {
    qty = a; i = 1;
    const b = parseNum(toks[1]);
    if (b != null && b < 1) { qty += b; i = 2; }
    else if (toks[1] && /^[-–]$/.test(toks[1]) && parseNum(toks[2]) != null) { qty = parseNum(toks[2]); i = 3; } // "2 - 3" -> upper bound
  }
  let unit = '';
  const u = (toks[i] || '').toLowerCase().replace(/\.$/, '');
  if (qty != null && UNITS[u]) { unit = UNITS[u]; i++; }
  if ((toks[i] || '').toLowerCase() === 'of') i++;
  let rest = toks.slice(i).join(' ');
  let note = '';
  const comma = rest.indexOf(',');
  if (comma > 0) { note = rest.slice(comma + 1).trim(); rest = rest.slice(0, comma); }
  const paren = rest.match(/\(([^)]*)\)/);
  if (paren) { note = [paren[1], note].filter(Boolean).join(', '); rest = rest.replace(paren[0], ''); }
  return { qty, unit, name: rest.trim() || s, note };
}

export function fmtQty(q) {
  if (q == null || isNaN(q)) return '';
  const whole = Math.floor(q), frac = q - whole;
  const fr = [[.125, '⅛'], [.25, '¼'], [1 / 3, '⅓'], [.5, '½'], [2 / 3, '⅔'], [.75, '¾']].find(([v]) => Math.abs(v - frac) < .04);
  if (frac < .04) return String(whole);
  if (fr) return (whole ? whole : '') + fr[1];
  return String(Math.round(q * 100) / 100);
}
export function fmtIngredient(ing) {
  return [fmtQty(ing.qty), ing.unit, ing.name].filter(Boolean).join(' ') + (ing.note ? `, ${ing.note}` : '');
}

/* ---------- grocery aisles ---------- */
export const AISLES = ['Produce', 'Meat & Seafood', 'Dairy & Eggs', 'Bakery', 'Pantry', 'Frozen', 'Snacks & Drinks', 'Household', 'Other'];
const AISLE_WORDS = {
  'Produce': 'apple banana berries berry blueberry blueberries strawberry strawberries raspberry raspberries grape orange lemon lime avocado tomato potato sweet onion garlic ginger carrot celery pepper lettuce spinach kale arugula broccoli cauliflower cucumber zucchini squash mushroom cilantro parsley basil herb mint greens corn cabbage pear peach mango pineapple melon salad scallion leek beet asparagus',
  'Meat & Seafood': 'chicken beef pork turkey lamb bacon sausage ham steak ground salmon tuna fish shrimp cod tilapia prosciutto pepperoni steak tenderloin chop chops',
  'Dairy & Eggs': 'milk cheese cheddar mozzarella parmesan feta yogurt yoghurt butter cream egg eggs cottage kefir sour ricotta bocconcini swiss tzatziki tofu',
  'Bakery': 'bread bagel bun buns tortilla wrap pita naan baguette roll croissant english muffin sub panko breadcrumbs',
  'Frozen': 'frozen ice cream edamame',
  'Snacks & Drinks': 'chips cracker crackers cookie cookies chocolate juice soda pop sparkling water coffee tea granola bar bars popcorn pretzel gatorade electrolyte',
  'Household': 'paper towel toilet soap detergent dish foil wrap ziploc garbage bag sponge shampoo toothpaste',
  'Pantry': 'rice pasta noodle noodles quinoa oats oatmeal flour sugar salt pepper oil olive vinegar sauce soy honey maple syrup peanut almond nut nuts seeds chia flax bean beans lentil chickpea broth stock can canned tomato paste spice cumin paprika oregano cinnamon vanilla baking powder soda cereal jam mustard ketchup mayo mayonnaise salsa hummus tahini coconut milk protein powder spaghetti penne linguine fusilli orzo capers pesto marinara teriyaki cornstarch dressing olives granola chili curry',
};
export function guessAisle(name, unit = '') {
  const n = ' ' + normTerm(name) + ' ';
  if (unit === 'can' || unit === 'jar') return 'Pantry';
  if (/ (crushed|diced) tomatoes | pesto | walnuts? | pecans? | thyme | rosemary /.test(n)) return 'Pantry';
  if (/ edamame /.test(n)) return 'Frozen';
  if (/ coleslaw /.test(n)) return 'Produce';
  if (/\bfrozen\b| ice cream /.test(n)) return 'Frozen';
  if (/ green beans? | snap peas | peas /.test(n)) return 'Produce';
  if (/ seasoning | spices? /.test(n)) return 'Pantry';
  if (/ (peanut|almond|cashew|nut) butter | (almond|oat|soy|coconut) milk | black pepper | (chicken|beef|vegetable|veggie) (broth|stock) | canned | tomato (paste|sauce) | soy sauce | olive oil /.test(n)) return 'Pantry';
  // check more specific aisles first; Pantry last because it has generic words
  for (const a of ['Meat & Seafood', 'Dairy & Eggs', 'Bakery', 'Snacks & Drinks', 'Household', 'Produce', 'Pantry']) {
    for (const w of AISLE_WORDS[a].split(' ')) if (new RegExp(` ${w}(s|es)? `).test(n)) return a;
  }
  return 'Other';
}

/* ---------- combining plan ingredients into a list ---------- */
// Same product (singular/plural, any case) becomes one line; amounts in different units are kept side by side.
const singular = w => w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;
export function aggregate(ingredients) {
  const map = new Map();
  for (const ing of ingredients) {
    const key = normTerm(ing.name).split(' ').map(singular).join(' ');
    let cur = map.get(key);
    if (!cur) map.set(key, cur = { name: ing.name, parts: new Map(), recipes: new Set() });
    if (/s$/i.test(ing.name) && !/s$/i.test(cur.name)) cur.name = ing.name; // prefer "eggs" over "egg"
    const u = ing.unit || '';
    const prev = cur.parts.get(u);
    cur.parts.set(u, prev == null ? ing.qty : (ing.qty == null ? prev : prev + ing.qty));
    cur.recipes.add(ing.recipe);
  }
  return [...map.values()].map(x => {
    const parts = [...x.parts].map(([unit, qty]) => ({ unit, qty }));
    return { name: x.name, parts, qty: parts[0].qty, unit: parts[0].unit, recipes: [...x.recipes] };
  });
}

export const firstName = s => String(s || '').split(/[\s@]/)[0];
