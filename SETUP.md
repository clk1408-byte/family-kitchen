# Setting up Family Kitchen (about 15 minutes)

This is the same setup as Jetsetr and CardBlanche: a public app repo, a private data repo, and one access key per phone.

## 1. The app repo (public)
1. On GitHub, create a **public** repo named **`family-kitchen`** and upload everything in this folder.
2. Go to **Settings → Pages**, choose *Deploy from a branch*, then **main** and **/ (root)**, and Save.
3. A minute later the app is at **https://clk1408-byte.github.io/family-kitchen/**

## 2. The data repo (private)
1. Create a **private** repo named **`family-kitchen-data`**.
2. Upload the contents of the `family-kitchen-data` folder: `household.json` and `.github/workflows/deals.yml`.
   - Uploading a hidden `.github` folder by drag-and-drop doesn't always work. If it doesn't, use **Add file → Create new file**, type the name `.github/workflows/deals.yml`, and paste the file's contents.
   - If you named the app repo something other than `family-kitchen`, change the `repository:` line in `deals.yml` to match.
3. Go to **Actions → Update flyer prices → Run workflow** once. In about 3 minutes, `deals.json` appears in the repo. After that, the job runs every morning by itself.
   - Private repos get 2,000 free Action minutes a month, and this uses roughly 75.

## 3. Access keys
On GitHub, go to **Settings → Developer settings → Fine-grained tokens → Generate new token**:
- Name: `Family Kitchen`. Set an expiration (up to 1 year; you'll get a reminder email).
- **Repository access → Only select repositories → `family-kitchen-data`**
- **Permissions → Repository permissions → Contents: Read and write** (Metadata: read-only is added automatically)

Copy the key, which starts with `github_pat_`. You can make one key per person so you can cancel one without affecting the others, or share one key across the family's phones.

## 4. Each phone
1. Open **https://clk1408-byte.github.io/family-kitchen/**
2. Pick who's using the phone (Christian, Caya or Dahlia), keep `clk1408-byte` / `family-kitchen-data`, paste the key, and tap **Connect**.
3. Install it to the home screen:
   - **Android (Chrome):** ⋮ menu → **Install app**
   - **iPhone (Safari):** Share → **Add to Home Screen**

## 5. Settings (⚙︎, on your phone)
- Rename or add people, and choose who's an organizer.
- Set **Usually cooking for**. The shopping list uses it to scale recipes.
- Choose the stores, postal code and the staples to always price.

## Changing the app later
Edit the files in the public repo. Phones pick up the new version the next time the app opens. When you change app files, bump the version in `sw.js` (`const V = 'fk-2.0.1'`) so phones don't keep the old copy.
