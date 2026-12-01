/* ==========================================================================
   Collect & Survive — catalogue data layer
   --------------------------------------------------------------------------
   Where the records and fresh covers come from, refreshed every hour:
     1. Hourly Discogs sync endpoint (CS_CONFIG.syncEndpoint, e.g.
        api/discogs-sync.php or a Cloudflare Worker) — authenticated on the
        server so brand-new listings pull fresh record & CD covers directly
        from Discogs every 60 minutes.
     2. Live public Discogs API merged with hourly data/products.json (if an
        hourly Action/cron updated it) and the saved data/products.js backup.
   Nothing here invents stock: every record shown is a real Discogs listing.
   ========================================================================== */
(function () {
  "use strict";

  var CFG = window.CS_CONFIG || {};
  var USER = CFG.discogsUser || "CollectSurvive";
  var CACHE_KEY = "cs-live-v3-" + USER;
  var CACHE_MINUTES = Math.max(5, Number(CFG.cacheMinutes) || 60);
  var CACHE_MS = CACHE_MINUTES * 60 * 1000;
  var API = "https://api.discogs.com/users/" + encodeURIComponent(USER) + "/inventory";
  var SYNC_ENDPOINT = typeof CFG.syncEndpoint === "string" ? CFG.syncEndpoint.trim() : "api/discogs-sync.php";

  /* ---------- small helpers ---------- */
  var GRADES = [
    ["Mint (M)", "M"],
    ["Near Mint (NM or M-)", "NM"],
    ["Very Good Plus (VG+)", "VG+"],
    ["Very Good (VG)", "VG"],
    ["Good Plus (G+)", "G+"],
    ["Good (G)", "G"],
    ["Fair (F)", "F"],
    ["Poor (P)", "P"]
  ];
  var GRADE_NAMES = {};
  GRADES.forEach(function (g) { GRADE_NAMES[g[1]] = g[0]; });
  var GRADE_ORDER = GRADES.map(function (g) { return g[1]; });
  var FORMAT_ORDER = ["LP", '12"', '10"', '7"', "Box set", "CD", "Cassette", "MiniDisc", "DVD", "Other"];

  function orderIndex(list, val) {
    var i = list.indexOf(val);
    return i === -1 ? 999 : i;
  }

  function grade(str) {
    if (!str) return "";
    for (var i = 0; i < GRADES.length; i++) if (GRADES[i][0] === str) return GRADES[i][1];
    var m = /\(([^)]+)\)\s*$/.exec(str);
    return m ? m[1].replace(" or M-", "") : str;
  }

  function cleanArtist(a) {
    return String(a || "").replace(/\s\(\d+\)/g, "").replace(/\*(?=$|\s|,)/g, "").trim();
  }

  function formatCategory(fmt) {
    var f = String(fmt || "");
    if (/\bBox\b/i.test(f)) return "Box set";
    if (/(^|\s|x)LP\b/.test(f)) return "LP";
    if (/12"/.test(f)) return '12"';
    if (/10"/.test(f)) return '10"';
    if (/7"/.test(f)) return '7"';
    if (/\bCD\b/.test(f)) return "CD";
    if (/Cass/i.test(f)) return "Cassette";
    if (/\bMD\b|Minidisc/i.test(f)) return "MiniDisc";
    if (/DVD/i.test(f)) return "DVD";
    return "Other";
  }

  function normText(s) {
    var str = String(s || "").toLowerCase();
    if (str.normalize) str = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return str;
  }

  function b64url(s) {
    return btoa(unescape(encodeURIComponent(s)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  /* Snapshot images are stored compactly as "signature|file" and rebuilt into
     the signed Discogs image-server URL. A full https:// URL also works. */
  function imageURL(v) {
    if (!v) return "";
    if (/^https?:\/\//.test(v)) return v;
    var p = String(v).split("|");
    if (p.length !== 2) return "";
    try {
      var chunks = b64url("s3://discogs-database-images/" + p[1]).match(/.{1,16}/g);
      if (!chunks) return "";
      return "https://i.discogs.com/" + p[0] + "/rs:fit/g:sm/q:40/h:300/w:300/" + chunks.join("/") + ".jpeg";
    } catch (e) {
      return "";
    }
  }

  /* Pick the freshest, highest-quality cover straight from a Discogs release object */
  function pickDiscogsImage(r) {
    if (!r) return "";
    if (Array.isArray(r.images) && r.images.length) {
      for (var i = 0; i < r.images.length; i++) {
        if (r.images[i] && r.images[i].type === "primary" && (r.images[i].uri || r.images[i].uri150)) {
          return r.images[i].uri || r.images[i].uri150;
        }
      }
      if (r.images[0] && (r.images[0].uri || r.images[0].uri150)) {
        return r.images[0].uri || r.images[0].uri150;
      }
    }
    return r.cover_image || r.thumbnail || r.thumb || "";
  }

  var money = {};
  function price(value, currency) {
    var num = Number(value);
    if (!isFinite(num)) num = 0;
    currency = currency || "GBP";
    var hasDec = Math.abs(num % 1) > 0.001;
    var key = currency + (hasDec ? "d" : "i");
    if (!money[key]) {
      try {
        money[key] = new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency: currency,
          minimumFractionDigits: hasDec ? 2 : 0,
          maximumFractionDigits: 2
        });
      } catch (e) {
        money[key] = { format: function (v) { return "\u00A3" + (hasDec ? v.toFixed(2) : Math.round(v)); } };
      }
    }
    return money[key].format(num);
  }

  function isLongPrice(formatted) {
    return String(formatted || "").length >= 6;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function decade(year) {
    var y = Number(year);
    return y >= 1900 ? Math.floor(y / 10) * 10 + "s" : "";
  }

  /* ---------- normalise all data sources to one shape ---------- */
  function finish(it) {
    it.artist = cleanArtist(it.artist);
    it.title = String(it.title || "").trim();
    it.price = Number(it.price) || 0;
    it.year = Number(it.year) || 0;
    it.want = Number(it.want) || 0;
    it.genres = Array.isArray(it.genres) ? it.genres.filter(Boolean) : [];
    it.styles = Array.isArray(it.styles) ? it.styles.filter(Boolean) : [];
    it.formatType = formatCategory(it.format);
    it.decade = decade(it.year);
    it.url = it.url || "https://www.discogs.com/sell/item/" + encodeURIComponent(it.id);
    it.search = normText([
      it.artist, it.title, it.label, it.catno, it.year || "", it.format,
      it.genres.join(" "), it.styles.join(" ")
    ].join(" "));
    it.listedTime = it.listed ? Date.parse(it.listed) || 0 : 0;
    return it;
  }

  function fromSnapshot(snap) {
    if (!snap || !Array.isArray(snap.items)) return [];
    if (Array.isArray(snap.columns)) {
      var cols = snap.columns;
      return snap.items.map(function (row) {
        var o = {};
        cols.forEach(function (c, i) { o[c] = row[i]; });
        return finish({
          id: String(o.id),
          releaseId: o.releaseId,
          artist: o.artist,
          title: o.title,
          format: o.format || "",
          year: o.year || 0,
          label: o.label || "",
          catno: o.catno || "",
          price: Number(o.price),
          currency: snap.currency || "GBP",
          condition: o.condition || "",
          sleeve: o.sleeve || "",
          listed: o.listed || "",
          image: imageURL(o.image),
          genres: o.genres ? String(o.genres).split("|") : [],
          styles: o.styles ? String(o.styles).split("|") : [],
          want: o.want || 0,
          notes: o.notes || "",
          url: o.url || "",
          offers: !!o.offers
        });
      });
    }
    return snap.items.map(function (o) {
      return finish({
        id: String(o.id),
        releaseId: o.releaseId || 0,
        artist: o.artist || "",
        title: o.title || "",
        format: o.format || "",
        year: o.year || 0,
        label: o.label || "",
        catno: o.catno || "",
        price: Number(o.price),
        currency: o.currency || snap.currency || "GBP",
        condition: grade(o.condition),
        sleeve: grade(o.sleeve),
        listed: o.listed || "",
        image: imageURL(o.image),
        genres: Array.isArray(o.genres) ? o.genres : (o.genres ? String(o.genres).split("|") : []),
        styles: Array.isArray(o.styles) ? o.styles : (o.styles ? String(o.styles).split("|") : []),
        want: o.want || 0,
        notes: o.notes || "",
        url: o.url || "",
        offers: !!o.offers
      });
    });
  }

  function indexItems(items) {
    var byId = {}, byRelease = {};
    items.forEach(function (it) {
      byId[it.id] = it;
      if (it.releaseId && (!byRelease[it.releaseId] || (!byRelease[it.releaseId].image && it.image))) {
        byRelease[it.releaseId] = it;
      }
    });
    return { byId: byId, byRelease: byRelease };
  }

  function fromLive(l, byId, byRelease) {
    var r = l.release || {};
    var known = byId[String(l.id)] || byRelease[r.id] || {};
    var liveImg = pickDiscogsImage(r);
    var img = liveImg || known.image || "";
    return finish({
      id: String(l.id),
      releaseId: r.id,
      artist: r.artist,
      title: r.title,
      format: r.format || "",
      year: r.year || 0,
      label: r.label || "",
      catno: r.catalog_number || "",
      price: l.price ? l.price.value : 0,
      currency: l.price ? l.price.currency : "GBP",
      condition: grade(l.condition),
      sleeve: grade(l.sleeve_condition),
      listed: l.posted || "",
      image: img,
      genres: (Array.isArray(r.genres) && r.genres.length ? r.genres : known.genres) || [],
      styles: (Array.isArray(r.styles) && r.styles.length ? r.styles : known.styles) || [],
      want: (r.stats && r.stats.community && r.stats.community.in_wantlist) || known.want || 0,
      notes: l.comments || "",
      url: l.uri || "",
      offers: !!l.allow_offers
    });
  }

  /* ---------- storage ---------- */
  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !Array.isArray(c.items) || !c.ts) return null;
      return c;
    } catch (e) {
      return null;
    }
  }

  function writeCache(items, seller, ts) {
    try {
      var slim = items.map(function (it) {
        var o = {};
        for (var k in it) if (k !== "search") o[k] = it[k];
        return o;
      });
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: ts || Date.now(), items: slim, seller: seller }));
    } catch (e) { /* storage full or blocked — fine, we just skip caching */ }
  }

  /* ---------- network ---------- */
  function getJSON(url, ms) {
    var ctrl = "AbortController" in window ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || 15000);
    return fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: "application/json" } })
      .then(function (r) {
        clearTimeout(timer);
        if (!r.ok) throw new Error("Request answered " + r.status);
        var ct = (r.headers && r.headers.get("content-type")) || "";
        if (ct && ct.indexOf("json") === -1 && ct.indexOf("javascript") === -1 && ct.indexOf("text/plain") === -1) {
          throw new Error("Non-JSON response");
        }
        return r.json();
      }, function (e) {
        clearTimeout(timer);
        throw e;
      });
  }

  function fetchServerSync(force) {
    var isRemote = /^https?:\/\//i.test(SYNC_ENDPOINT);
    if (!SYNC_ENDPOINT || (location.protocol === "file:" && !isRemote)) {
      return Promise.reject(new Error("Sync endpoint unavailable locally"));
    }
    var sep = SYNC_ENDPOINT.indexOf("?") > -1 ? "&" : "?";
    var bucket = Math.floor(Date.now() / CACHE_MS);
    var url = SYNC_ENDPOINT + sep + (force ? "t=" + Date.now() : "h=" + bucket);
    return getJSON(url, 22000).then(function (payload) {
      if (!payload || !Array.isArray(payload.items) || !payload.items.length) {
        throw new Error("Empty sync payload");
      }
      var items = fromSnapshot(payload);
      if (!items.length) throw new Error("No items in sync payload");
      /* Fill any missing covers/genres from local snapshot if server has no token yet */
      items.forEach(function (it) {
        var known = snapById[it.id] || (it.releaseId && snapByRelease[it.releaseId]);
        if (known) {
          if (!it.image && known.image) it.image = known.image;
          if (!it.genres.length && known.genres.length) it.genres = known.genres;
          if (!it.styles.length && known.styles.length) it.styles = known.styles;
        }
      });
      var ts = payload.updatedAt ? Number(payload.updatedAt) : (payload.generated ? Date.parse(payload.generated) || Date.now() : Date.now());
      var seller = sellerInfo(payload.seller);
      writeCache(items, seller, ts);
      return {
        items: items,
        source: "live",
        updatedAt: ts,
        seller: seller,
        fresh: true,
        freshCovers: !!payload.freshCovers
      };
    });
  }

  /* Also check data/products.json (cache-busted hourly) in case an hourly
     GitHub Action or server cron refreshed covers & genres without PHP */
  function fetchFreshSnapshotJSON() {
    if (location.protocol === "file:") return Promise.resolve(null);
    var bucket = Math.floor(Date.now() / CACHE_MS);
    return getJSON("data/products.json?h=" + bucket, 8000).then(function (j) {
      if (!j || !Array.isArray(j.items)) return null;
      return { items: fromSnapshot(j), seller: j.seller || null, updatedAt: Date.parse(j.generated) || 0 };
    }, function () {
      return null;
    });
  }

  function fetchPublicDiscogs() {
    var base = API + "?per_page=100&sort=listed&sort_order=desc&status=For%20Sale&page=";
    return getJSON(base + 1).then(function (first) {
      var pages = (first.pagination && first.pagination.pages) || 1;
      var rest = [];
      for (var p = 2; p <= Math.min(pages, 40); p++) rest.push(getJSON(base + p));
      return Promise.all(rest).then(function (more) {
        var all = first.listings || [];
        more.forEach(function (m) { all = all.concat(m.listings || []); });
        return all.filter(function (l) { return !l.status || l.status === "For Sale"; });
      });
    });
  }

  /* ---------- public API ---------- */
  var snapshot = window.CS_SNAPSHOT || null;
  var snapItems = fromSnapshot(snapshot);
  var snapIdx = indexItems(snapItems);
  var snapById = snapIdx.byId;
  var snapByRelease = snapIdx.byRelease;

  function sellerInfo(fallback) {
    return fallback || (snapshot && snapshot.seller) || null;
  }

  var inflight = null;
  var lastSyncedAt = 0;

  var Catalogue = {
    cacheMinutes: CACHE_MINUTES,

    initial: function () {
      var c = readCache();
      if (c && c.items.length) {
        var fresh = Date.now() - c.ts < CACHE_MS;
        lastSyncedAt = c.ts;
        return {
          items: c.items.map(finish),
          source: fresh ? "live" : "cache",
          updatedAt: c.ts,
          seller: sellerInfo(c.seller),
          fresh: fresh
        };
      }
      var snapTs = snapshot ? Date.parse(snapshot.generated) || 0 : 0;
      return {
        items: snapItems.slice(),
        source: snapItems.length ? "snapshot" : "none",
        updatedAt: snapTs,
        seller: sellerInfo(),
        fresh: false
      };
    },

    refresh: function (opts) {
      opts = opts || {};
      if (CFG.liveUpdates === false) return Promise.reject(new Error("Live updates are switched off"));
      if (!("fetch" in window)) return Promise.reject(new Error("This browser can't fetch live data"));
      if (inflight && !opts.force) return inflight;

      var task = fetchServerSync(!!opts.force).catch(function () {
        var pub = fetchPublicDiscogs().catch(function () { return null; });
        return Promise.all([pub, fetchFreshSnapshotJSON()]).then(function (pair) {
          var listings = pair[0];
          var jsonSnap = pair[1];

          if ((!listings || !listings.length) && jsonSnap && jsonSnap.items.length) {
            var snapSeller = sellerInfo(jsonSnap.seller);
            var snapTs = jsonSnap.updatedAt || Date.now();
            writeCache(jsonSnap.items, snapSeller, snapTs);
            return { items: jsonSnap.items, source: "live", updatedAt: snapTs, seller: snapSeller, fresh: true, freshCovers: true };
          }
          if (!listings || (!listings.length && snapItems.length)) {
            throw new Error("Discogs returned no listings");
          }

          var mergedById = Object.assign({}, snapById);
          var mergedByRelease = Object.assign({}, snapByRelease);
          if (jsonSnap && jsonSnap.items.length) {
            var jIdx = indexItems(jsonSnap.items);
            Object.assign(mergedById, jIdx.byId);
            Object.assign(mergedByRelease, jIdx.byRelease);
          }

          var items = listings.map(function (l) { return fromLive(l, mergedById, mergedByRelease); });
          var s = listings[0] && listings[0].seller;
          var seller = s ? {
            rating: s.stats && s.stats.rating,
            total: s.stats && s.stats.total,
            payment: s.payment,
            shipping: s.shipping
          } : sellerInfo(jsonSnap && jsonSnap.seller);
          var ts = Date.now();
          writeCache(items, seller, ts);
          return { items: items, source: "live", updatedAt: ts, seller: seller, fresh: true, freshCovers: false };
        });
      }).then(function (result) {
        lastSyncedAt = result.updatedAt || Date.now();
        inflight = null;
        return result;
      }, function (err) {
        inflight = null;
        throw err;
      });

      inflight = task;
      return task;
    },

    /* Keeps open tabs automatically synced with Discogs every hour (CACHE_MS) */
    startAutoRefresh: function (onData) {
      if (CFG.liveUpdates === false || typeof onData !== "function") return;
      var timer = null;

      function scheduleNext() {
        clearTimeout(timer);
        var elapsed = lastSyncedAt ? Math.max(0, Date.now() - lastSyncedAt) : CACHE_MS;
        var wait = Math.max(60000, CACHE_MS - elapsed);
        timer = setTimeout(run, wait);
      }

      function run() {
        if (document.hidden) {
          scheduleNext();
          return;
        }
        Catalogue.refresh().then(function (live) {
          onData(live);
          scheduleNext();
        }, function () {
          timer = setTimeout(run, 10 * 60 * 1000);
        });
      }

      document.addEventListener("visibilitychange", function () {
        if (!document.hidden && (!lastSyncedAt || Date.now() - lastSyncedAt >= CACHE_MS)) {
          run();
        }
      });

      scheduleNext();
    },

    tally: function (items, key) {
      var map = {};
      items.forEach(function (it) {
        var v = it[key];
        (Array.isArray(v) ? v : [v]).forEach(function (x) {
          if (x) map[x] = (map[x] || 0) + 1;
        });
      });
      return Object.keys(map).map(function (k) { return { name: k, count: map[k] }; })
        .sort(function (a, b) { return b.count - a.count || a.name.localeCompare(b.name); });
    },

    gradeName: function (code) { return GRADE_NAMES[code] || code; },
    gradeOrder: function (code) { return orderIndex(GRADE_ORDER, code); },
    formatOrder: function (name) { return orderIndex(FORMAT_ORDER, name); },
    GRADE_ORDER: GRADE_ORDER,
    FORMAT_ORDER: FORMAT_ORDER,
    price: price,
    isLongPrice: isLongPrice,
    norm: normText,
    esc: esc,
    snapshotDate: snapshot ? snapshot.generated : null
  };

  /* ---------- shared record card & image hydration ---------- */
  var EXT = '<svg aria-hidden="true" focusable="false"><use href="#i-external"/></svg>';

  function whitelabel(it) {
    return '<span class="whitelabel" aria-hidden="true">' +
      '<span class="whitelabel__note">White label</span>' +
      '<span><span class="whitelabel__artist">' + esc(it.artist) + '</span><br>' +
      '<span class="whitelabel__title">' + esc(it.title) + "</span></span></span>";
  }

  function sleeve(it, sizes) {
    if (!it.image) return whitelabel(it);
    return '<img src="' + esc(it.image) + '" alt="" loading="lazy" decoding="async" width="300" height="300"' +
      (sizes ? ' sizes="' + sizes + '"' : "") +
      ' data-artist="' + esc(it.artist) + '" data-title="' + esc(it.title) + '">';
  }

  function fitSleeve(img) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    var holder = img.closest && img.closest(".record__sleeve, .crate__sleeve, .fan__item, .qv__sleeve");
    if (!holder) return;
    var ratio = img.naturalWidth / img.naturalHeight;
    var tall = ratio < 0.85;
    var wide = ratio > 1.22;
    holder.classList.toggle("is-tall", tall);
    holder.classList.toggle("is-wide", wide);
    if (tall || wide) {
      img.width = img.naturalWidth;
      img.height = img.naturalHeight;
    }
  }

  function swapBroken(img) {
    var holder = img.closest && img.closest(".record__sleeve, .crate__sleeve, .fan__item, .qv__sleeve");
    if (!holder) return;
    holder.classList.remove("is-tall", "is-wide");
    holder.innerHTML = whitelabel({
      artist: img.getAttribute("data-artist") || "",
      title: img.getAttribute("data-title") || ""
    });
  }

  /* Guarantee cached or already-complete images never stay invisible at opacity:0 */
  function hydrateImages(rootEl) {
    var imgs = (rootEl || document).querySelectorAll(".record__sleeve img, .crate__sleeve img, .fan__item img, .qv__sleeve img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.complete) {
        if (img.naturalWidth > 0) {
          fitSleeve(img);
          img.classList.add("is-loaded");
        } else {
          swapBroken(img);
        }
      }
    }
  }

  function onImg(e) {
    var img = e.target;
    if (!img || img.tagName !== "IMG" || !img.closest) return;
    if (!img.closest(".record__sleeve, .crate__sleeve, .fan__item, .qv__sleeve")) return;
    if (e.type === "load") {
      fitSleeve(img);
      img.classList.add("is-loaded");
    } else {
      swapBroken(img);
    }
  }
  document.addEventListener("load", onImg, true);
  document.addEventListener("error", onImg, true);

  Catalogue.sleeve = sleeve;
  Catalogue.whitelabel = whitelabel;
  Catalogue.hydrateImages = hydrateImages;

  Catalogue.card = function (it, opts) {
    opts = opts || {};
    var p = price(it.price, it.currency);
    var label = esc(it.artist + " \u2013 " + it.title);
    var grades = it.condition ? (it.condition + (it.sleeve && it.sleeve !== it.condition ? " / " + it.sleeve : "")) : "";
    var gradeTitle = it.condition
      ? "Media: " + Catalogue.gradeName(it.condition) + (it.sleeve ? ". Sleeve: " + Catalogue.gradeName(it.sleeve) : "")
      : "";
    var mediaOpen = opts.quickView
      ? '<button class="record__media" type="button" data-qv-open="' + esc(it.id) + '" aria-label="Quick look: ' + label + ", " + esc(p) + '">'
      : '<a class="record__media" href="' + esc(it.url) + '" target="_blank" rel="noopener" aria-label="' + label + ", " + esc(p) + ' \u2014 view listing on Discogs (opens in a new tab)">';
    var mediaClose = opts.quickView ? "</button>" : "</a>";
    var stickerClass = "sticker" + (isLongPrice(p) ? " sticker--long" : "");
    var formatClass = it.formatType === "CD" ? " record--cd" : "";

    return '<article class="record' + formatClass + (opts.animate ? " is-entering" : "") + '" style="--i:' + (opts.index || 0) + '" data-id="' + esc(it.id) + '" data-format="' + esc(it.formatType) + '">' +
      mediaOpen +
        '<span class="record__disc" aria-hidden="true"></span>' +
        '<span class="record__sleeve">' + sleeve(it) + "</span>" +
        '<span class="' + stickerClass + '" aria-hidden="true">' + esc(p) + "</span>" +
      mediaClose +
      '<div class="record__body">' +
        '<h3 class="record__artist">' + esc(it.artist) + "</h3>" +
        '<p class="record__title">' + esc(it.title) + "</p>" +
        '<div class="record__meta">' +
          '<span class="tag" title="' + esc(it.format) + '">' + esc(it.formatType) + "</span>" +
          (grades ? '<span class="tag tag--grade" title="' + esc(gradeTitle) + '">' + esc(grades) + "</span>" : "") +
          (it.year ? '<span class="tag tag--grade">' + it.year + "</span>" : "") +
        "</div>" +
        '<div class="record__actions">' +
          '<span class="record__price">' + esc(p) + "</span>" +
          '<a class="record__view" href="' + esc(it.url) + '" target="_blank" rel="noopener" aria-label="View listing: ' + label + ' (opens Discogs in a new tab)">Listing' + EXT + "</a>" +
        "</div>" +
      "</div>" +
    "</article>";
  };

  Catalogue.skeletons = function (n) {
    var s = "";
    for (var i = 0; i < n; i++) {
      s += '<div class="record skeleton" aria-hidden="true"><div class="record__media"><div class="record__sleeve"></div></div>' +
           '<div class="record__body"><div class="sk-line"></div><div class="sk-line sk-line--short"></div></div></div>';
    }
    return s;
  };

  window.CSCatalogue = Catalogue;
})();
