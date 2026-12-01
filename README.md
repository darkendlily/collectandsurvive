# Collect & Survive — Website Files

Plain HTML, CSS and JavaScript (plus optional zero-dependency PHP / Node / Cloudflare Worker hourly Discogs sync). Drop the contents of this folder directly into your web host's root folder (usually `public_html`).

## Files in this folder

```
index.html                   Homepage (hero crate, ticker, most wanted, genre crates, visit)
shop.html                    Online record shop (hourly live Discogs sync + search, filters, quick view)
about.html                   About the shop
visit.html                   Address, Waterloo map, opening hours & directions
contact.html                 Direct collection notice form (-> collectsurvive@icloud.com), box counter & contact channels
404.html                     Custom "Page not found" page
css/style.css                Shared stylesheet (light & dark themes)
js/config.js                 Owner settings (Discogs sync, hourly cache, email, hours, featured IDs, phone)
js/script.js                 Shared behaviour (theme, mobile menu, map & video facades, hours)
js/catalogue.js              Hourly Discogs sync + fresh cover extraction + sleeve aspect-ratio framing + card renderer
js/home.js                   Homepage crate, ticker, most-wanted & genre crates
js/shop.js                   Shop search, faceted filters, sorting, quick view & hourly live updates
js/contact.js                Direct collection notice submission (-> collectsurvive@icloud.com), estimator & photo upload
api/discogs-sync.php         Hourly server-side Discogs sync & fresh cover fetcher (for standard PHP / cPanel hosts)
api/discogs-secret.php       Private server-only file for your Discogs token (blocked from public downloads)
api/.htaccess                Blocks browser access to discogs-secret.php and internal cache files
data/products.js             Saved catalogue snapshot (artwork, genres, styles & offline backup)
data/products.json           JSON copy of the catalogue
tools/catalogue-builder.html Browser tool to manually refresh data/products.js
tools/sync-discogs.mjs       Node 18+ script for hourly Discogs syncing
tools/discogs-worker.js      Optional Cloudflare Worker for hourly Discogs sync on static hosting
.github/workflows/sync-discogs.yml Optional GitHub Actions workflow to sync Discogs every hour
assets/images/               Logos, icons and social share image
site.webmanifest             Web app manifest
sitemap.xml                  Search engine sitemap
```

## 1. Collection notices sent directly to `collectsurvive@icloud.com`

The **Selling a collection?** form on `contact.html` emails collection notices (including the box/shelf count estimate, selected genres, and up to 3 spine/box photos) straight to `collectsurvive@icloud.com` via FormSubmit.

- **One-time activation:** After uploading the site to your domain, submit one quick test notice on `contact.html#sell`. FormSubmit will send a single confirmation email to `collectsurvive@icloud.com` — click **Activate Form** once, and every notice after that arrives directly in `collectsurvive@icloud.com` with `Reply-To` set to the seller's email.
- **Optional:** FormSubmit's activation email includes a private hash URL. If you'd like to hide the raw email in requests, paste that AJAX URL into `collectionEndpoint` in `js/config.js`.

## 2. Hourly live Discogs updates & fresh record/CD covers

The shop and homepage automatically refresh from Discogs **every 60 minutes** (both on page load and while tabs stay open).

Discogs only returns **brand-new cover artwork URLs** to authenticated API requests, so to pull fresh record & CD covers directly from new Discogs listings automatically every hour without exposing your token in the browser, pick whichever matches your host:

- **Option A — Standard web host (`public_html` with PHP, recommended):**
  1. Generate a Personal Access Token at https://www.discogs.com/settings/developers.
  2. Paste it into `$DISCOGS_TOKEN = '...';` inside `api/discogs-secret.php` and upload the `api/` folder.
  3. Done! `api/discogs-sync.php` refreshes automatically every hour on traffic (and you can optionally add a cPanel hourly cron job `0 * * * * php /path/to/public_html/api/discogs-sync.php` to also keep `data/products.js` updated).
- **Option B — GitHub Pages / Netlify / Cloudflare Pages (GitHub Actions):**
  1. Add your Discogs token as a repository secret named `DISCOGS_TOKEN` in GitHub Settings → Secrets and variables → Actions.
  2. `.github/workflows/sync-discogs.yml` runs every hour (`0 * * * *`), fetching fresh listings & covers directly from Discogs into `data/products.json` and `data/products.js`.
- **Option C — Static host with Cloudflare Worker:**
  1. Deploy `tools/discogs-worker.js` as a free Cloudflare Worker with secret `DISCOGS_TOKEN`.
  2. Paste the Worker URL into `syncEndpoint` inside `js/config.js`.

## 3. Editing settings — `js/config.js`

- **Opening hours:** fill in each day (e.g. `Saturday: "10am – 5pm"`). While blank, visitors are directed to Google or your phone number so stale hours are never shown.
- **Featured records:** add Discogs listing IDs to `featuredListingIds` to hand-pick the homepage's "Most wanted" section, or leave `[]` to rank automatically by Discogs wantlist count.
- **Cache interval:** `cacheMinutes: 60` refreshes hourly.
