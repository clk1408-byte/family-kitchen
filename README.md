# Family Kitchen

Recipes, the weekly meal plan and one shared shopping list for the family, with this week's Ottawa flyer deals. It installs on Android and iPhone and works offline in the store.

- The app lives here and is served by GitHub Pages. **It holds no personal data.**
- Recipes, plans, the shopping list and flyer prices live in a separate **private** repo (`family-kitchen-data`). Each phone keeps a copy and syncs with it through the GitHub API, using a fine-grained access key limited to that one repo (Contents: read and write). The key is stored only in that phone's browser.
- The built-in recipe library (`js/library.js`, 42 recipes) and the flyer-matching code (`js/deals-core.js`) are here. The daily price job in the data repo uses them.

## Tabs
- **Recipes:** the family's own recipes plus the library. Search, filter by meal or tag, and mark favourites. You can copy any library recipe into your own recipes and edit it.
- **Meal Plan:** one day at a time, with big meal cards. Swipe left or right (or use ‹ ›) to change days, or tap a day in the week strip; dots show how many meals each day has. Tap a meal to open the recipe, ⇄ to change it. **Plan my week** works like a meal kit: tick the days you're home and choose Breakfast, Lunch and/or Dinner. You then pick from suggested cards, and **↻ Refresh** swaps the ones you didn't pick. Review the week, save, and the shopping list is built.
  - Suggestions favour favourites, your own recipes and meals whose main ingredient is on sale. They push down anything you ate in the last 2–4 weeks and vary the main ingredient.
  - Pick fewer meals than there are days and they repeat. The list then buys the right number of batches: servings needed ÷ servings per recipe.
- **Shopping:** one live list, sorted **by aisle** or **by store**, where "by store" shows where each item is cheapest this week. It shows who added each item. Duplicates are merged (egg + eggs), and repeated recipes are counted by servings.

**Who can do what:** in the data repo's `household.json`, each person is an *organizer* or a *member*. Organizers edit recipes, the plan and settings. Members see everything, add to the list and check items off. This controls what the app shows; anyone with the key could still edit the files directly.

## How the flyer prices work
1. **Source:** Flipp, the service that hosts most Canadian grocery chains' weekly flyers. The job searches Flipp's flyer feed near your postal code. This feed is unofficial (it's what Flipp's own app uses) and could change without notice.
2. **When:** a GitHub Action in the data repo runs every morning at about 5 am, and you can also start it from the Actions tab. It prices:
   - unchecked list items
   - your staples
   - the ingredients of this week's and next week's planned meals
   - the main ingredient of every recipe, which is how "Plan my week" knows what's on sale

   It then commits `deals.json` and the phones pick it up on their next sync. Ottawa flyers change on **Thursdays**.
3. **Matching the same product across chains** (`js/deals-core.js`):
   - Flipp's search finds the item in every chain's flyer, whatever each chain calls it.
   - The job searches synonyms too: yogurt/yoghurt, green onion/scallion, white fish/cod/haddock…
   - It keeps only food items from your chosen stores that are still valid and whose name contains every key word of your item, plural-insensitive. Prepared or different products (rangoon, shrimp ring, smoked, marinated, hard boiled…) are skipped unless your item names them.
   - Every price becomes a **unit price**. It uses $/lb for loose items, $/100 g for packages (from "650 g" or "1.2 kg" in the name) and per item for packs ("12 pack"). Multi-buys ("2 for $5") are divided out.
   - Matches are sorted by unit price within the same kind of unit, so a $9.90/kg deal correctly beats $4.88/lb.

   Known gaps: items listed only by brand name ("Activia") won't match "yogurt", and size-less "each" prices can't be compared by weight.

**Check prices now** on the list tries Flipp straight from the phone. If the browser blocks that, the morning job still covers it.

## Set up
See `SETUP.md`.
