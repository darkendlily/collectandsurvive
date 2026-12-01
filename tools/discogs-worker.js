/* ==========================================================================
   Collect & Survive — Optional Cloudflare Worker for Hourly Discogs Sync
   --------------------------------------------------------------------------
   If your site is hosted on static hosting without PHP (e.g. Cloudflare
   Pages, Netlify, GitHub Pages) and you want live hourly Discogs listings
   + fresh record/CD covers without committing hourly to Git:

     1. Create a free Cloudflare Worker and paste this file.
     2. Add an encrypted secret named DISCOGS_TOKEN (your token from
        https://www.discogs.com/settings/developers).
     3. Paste your Worker URL (e.g. https://cs-discogs.yourname.workers.dev)
        into `syncEndpoint` inside js/config.js.

   The Worker caches the full Discogs inventory + fresh listing covers at
   Cloudflare's edge for 1 hour (3600s) and serves clean JSON with CORS.
   ========================================================================== */

const USER = "CollectSurvive";
const CACHE_TTL = 3600; // 1 hour

const GRADES = {
  "Mint (M)": "M",
  "Near Mint (NM or M-)": "NM",
  "Very Good Plus (VG+)": "VG+",
  "Very Good (VG)": "VG",
  "Good Plus (G+)": "G+",
  "Good (G)": "G",
  "Fair (F)": "F",
  "Poor (P)": "P"
};

function grade(str) {
  if (!str) return "";
  if (GRADES[str]) return GRADES[str];
  const m = /\(([^)]+)\)\s*$/.exec(str);
  return m ? m[1].replace(" or M-", "") : str;
}

function pickImage(r) {
  if (!r) return "";
  if (Array.isArray(r.images) && r.images.length) {
    const primary = r.images.find((i) => i && i.type === "primary" && (i.uri || i.uri150));
    if (primary) return primary.uri || primary.uri150;
    const first = r.images[0];
    if (first && (first.uri || first.uri150)) return first.uri || first.uri150;
  }
  return r.cover_image || r.thumbnail || r.thumb || "";
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Accept"
        }
      });
    }

    const cache = caches.default;
    const url = new URL(request.url);
    const cacheKey = new Request(url.origin + url.pathname, { method: "GET" });

    if (url.searchParams.get("force") !== "1") {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    }

    const token = (env.DISCOGS_TOKEN || "").trim();
    const user = (env.DISCOGS_USER || USER).trim();
    const headers = {
      "User-Agent": "CollectAndSurviveShop/2.0 (+https://www.collectandsurvive.co.uk)",
      Accept: "application/vnd.discogs.v2.discogs+json, application/json"
    };
    if (token) headers.Authorization = `Discogs token=${token}`;

    const base = `https://api.discogs.com/users/${encodeURIComponent(user)}/inventory?per_page=100&sort=listed&sort_order=desc&status=For%20Sale&page=`;
    const firstRes = await fetch(base + 1, { headers });
    if (!firstRes.ok) {
      return new Response(JSON.stringify({ error: `Discogs returned ${firstRes.status}` }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
      });
    }
    const first = await firstRes.json();
    const pages = Math.min(40, (first.pagination && first.pagination.pages) || 1);
    let listings = [...(first.listings || [])];

    for (let p = 2; p <= pages; p++) {
      const r = await fetch(base + p, { headers });
      if (!r.ok) break;
      const d = await r.json();
      listings = listings.concat(d.listings || []);
    }

    listings = listings.filter((l) => !l.status || l.status === "For Sale");

    const cols = [
      "id", "releaseId", "artist", "title", "format", "year",
      "label", "catno", "price", "condition", "sleeve", "listed",
      "image", "genres", "styles", "want", "notes", "url", "offers"
    ];

    let freshCovers = 0;
    const rows = listings.map((l) => {
      const r = l.release || {};
      const img = pickImage(r);
      if (img) freshCovers++;
      return [
        l.id,
        r.id || 0,
        r.artist || "",
        r.title || "",
        r.format || "",
        r.year || 0,
        r.label || "",
        r.catalog_number || "",
        (l.price && l.price.value) || 0,
        grade(l.condition),
        grade(l.sleeve_condition),
        l.posted || "",
        img,
        "",
        "",
        (r.stats && r.stats.community && r.stats.community.in_wantlist) || 0,
        l.comments || "",
        l.uri || "",
        Boolean(l.allow_offers)
      ];
    });

    const s = listings[0] && listings[0].seller;
    const payload = {
      generated: new Date().toISOString(),
      updatedAt: Date.now(),
      freshCovers: Boolean(token && freshCovers > 0),
      currency: (listings[0] && listings[0].price && listings[0].price.currency) || "GBP",
      seller: s
        ? { rating: s.stats && s.stats.rating, total: s.stats && s.stats.total, payment: s.payment, shipping: s.shipping }
        : null,
      columns: cols,
      items: rows
    };

    const response = new Response(JSON.stringify(payload), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": `public, max-age=${CACHE_TTL}, s-maxage=${CACHE_TTL}`
      }
    });

    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  }
};
