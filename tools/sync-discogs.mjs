#!/usr/bin/env node
/* ==========================================================================
   Collect & Survive — Hourly Discogs Sync Script (Node 18+)
   --------------------------------------------------------------------------
   Fetches every live "For Sale" listing from Discogs, pulls fresh record &
   CD cover art directly from the Discogs listing/release, enriches any new
   releases' genres & styles, and updates data/products.json & data/products.js.

   Usage:
     DISCOGS_TOKEN=your_token node tools/sync-discogs.mjs
   ========================================================================== */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_JSON = path.join(ROOT, "data", "products.json");
const DATA_JS = path.join(ROOT, "data", "products.js");

const USER = (process.env.DISCOGS_USER || "CollectSurvive").trim();
const TOKEN = (process.env.DISCOGS_TOKEN || "").trim();
const KEY = (process.env.DISCOGS_KEY || "").trim();
const SECRET = (process.env.DISCOGS_SECRET || "").trim();
const HAS_AUTH = Boolean(TOKEN || (KEY && SECRET));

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

function pickDiscogsImage(r) {
  if (!r) return "";
  if (Array.isArray(r.images) && r.images.length) {
    const primary = r.images.find((i) => i && i.type === "primary" && (i.uri || i.uri150));
    if (primary) return primary.uri || primary.uri150;
    const first = r.images[0];
    if (first && (first.uri || first.uri150)) return first.uri || first.uri150;
  }
  return r.cover_image || r.thumbnail || r.thumb || "";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function authHeaders() {
  const h = {
    "User-Agent": "CollectAndSurviveShop/2.0 (+https://www.collectandsurvive.co.uk)",
    Accept: "application/vnd.discogs.v2.discogs+json, application/json"
  };
  if (TOKEN) h.Authorization = `Discogs token=${TOKEN}`;
  else if (KEY && SECRET) h.Authorization = `Discogs key=${KEY}, secret=${SECRET}`;
  return h;
}

async function apiGet(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url, { headers: authHeaders() });
    if (r.status === 429) {
      console.log("Rate limited by Discogs — waiting 30s…");
      await sleep(30000);
      continue;
    }
    if (!r.ok) throw new Error(`Discogs answered HTTP ${r.status} for ${url}`);
    const rem = Number(r.headers.get("x-discogs-ratelimit-remaining"));
    const json = await r.json();
    if (!Number.isNaN(rem) && rem < 4) await sleep(15000);
    return json;
  }
  throw new Error(`Discogs kept rate-limiting for ${url}`);
}

function loadExisting() {
  const known = new Map();
  let oldSeller = null;
  let oldPayload = null;
  if (!fs.existsSync(DATA_JSON)) return { known, oldSeller, oldPayload };
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_JSON, "utf8"));
    oldPayload = raw;
    oldSeller = raw.seller || null;
    const cols = raw.columns || [];
    for (const row of raw.items || []) {
      const o = {};
      cols.forEach((c, i) => { o[c] = row[i]; });
      if (o.releaseId) {
        known.set(Number(o.releaseId), {
          genres: o.genres || "",
          styles: o.styles || "",
          image: o.image || ""
        });
      }
    }
  } catch (err) {
    console.warn("Could not read existing data/products.json:", err.message);
  }
  return { known, oldSeller, oldPayload };
}

async function main() {
  const { known, oldSeller, oldPayload } = loadExisting();
  const gap = HAS_AUTH ? 1050 : 2500;

  if (!HAS_AUTH) {
    console.warn("Warning: DISCOGS_TOKEN not set — Discogs only returns fresh cover art for authenticated requests.");
  }

  const base = `https://api.discogs.com/users/${encodeURIComponent(USER)}/inventory?per_page=100&sort=listed&sort_order=desc&status=For%20Sale&page=`;
  const first = await apiGet(base + 1);
  const pages = Math.min(40, (first.pagination && first.pagination.pages) || 1);
  let listings = [...(first.listings || [])];

  for (let p = 2; p <= pages; p++) {
    await sleep(gap);
    const page = await apiGet(base + p);
    listings = listings.concat(page.listings || []);
  }

  listings = listings.filter((l) => !l.status || l.status === "For Sale");
  console.log(`Fetched ${listings.length} active Discogs listings across ${pages} page(s).`);

  let lookups = 0;
  const seen = new Set();
  for (const l of listings) {
    const r = l.release || {};
    const rid = Number(r.id || 0);
    if (!rid || seen.has(rid)) continue;
    seen.add(rid);

    const k = known.get(rid) || { genres: "", styles: "", image: "" };
    const liveImg = pickDiscogsImage(r);
    const needsGenres = !k.genres;
    const needsCover = HAS_AUTH && !liveImg && !k.image;

    if (needsGenres || needsCover) {
      await sleep(gap);
      try {
        const rel = await apiGet(`https://api.discogs.com/releases/${rid}`);
        lookups++;
        known.set(rid, {
          genres: Array.isArray(rel.genres) && rel.genres.length ? rel.genres.join("|") : k.genres,
          styles: Array.isArray(rel.styles) && rel.styles.length ? rel.styles.join("|") : k.styles,
          image: pickDiscogsImage(rel) || liveImg || k.image
        });
      } catch (err) {
        console.warn(`Skipped release ${rid}: ${err.message}`);
      }
    }
  }

  const cols = [
    "id", "releaseId", "artist", "title", "format", "year",
    "label", "catno", "price", "condition", "sleeve", "listed",
    "image", "genres", "styles", "want", "notes", "url", "offers"
  ];

  let freshCovers = 0;
  const rows = listings.map((l) => {
    const r = l.release || {};
    const rid = Number(r.id || 0);
    const k = known.get(rid) || { genres: "", styles: "", image: "" };
    const liveImg = pickDiscogsImage(r);
    if (liveImg) freshCovers++;
    const img = liveImg || k.image || "";
    return [
      l.id,
      rid,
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
      k.genres || "",
      k.styles || "",
      (r.stats && r.stats.community && r.stats.community.in_wantlist) || 0,
      l.comments || "",
      l.uri || "",
      Boolean(l.allow_offers)
    ];
  });

  const s = listings[0] && listings[0].seller;
  const seller = s
    ? { rating: s.stats && s.stats.rating, total: s.stats && s.stats.total, payment: s.payment }
    : oldSeller;

  const prevSig = oldPayload ? JSON.stringify({ seller: oldPayload.seller, columns: oldPayload.columns, items: oldPayload.items }) : "";
  const nextSig = JSON.stringify({ seller, columns: cols, items: rows });
  if (prevSig === nextSig) {
    console.log(`No Discogs changes (${rows.length} items) — skipping file write.`);
    return;
  }

  const generated = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const out = {
    generated,
    currency: (listings[0] && listings[0].price && listings[0].price.currency) || "GBP",
    seller,
    columns: cols,
    items: rows
  };

  fs.writeFileSync(DATA_JSON, JSON.stringify(out, null, 1) + "\n", "utf8");

  const head = JSON.stringify(
    { generated: out.generated, currency: out.currency, seller: out.seller, columns: out.columns },
    null,
    2
  ).replace(/\n\}$/, "");

  const js =
    `/* Collect & Survive saved catalogue. Auto-synced ${generated} from Discogs. */\n` +
    `window.CS_SNAPSHOT = ${head},\n  "items": [\n` +
    rows.map((r) => "    " + JSON.stringify(r)).join(",\n") +
    "\n  ]\n};\n";

  fs.writeFileSync(DATA_JS, js, "utf8");
  console.log(`Updated data/products.json & data/products.js (${rows.length} items, ${freshCovers} direct covers, ${lookups} release lookups).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
