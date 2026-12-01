/* ==========================================================================
   Collect & Survive — shop page
   Search, faceted filters, sorting, quick view and shareable URLs over the
   real Discogs inventory.
   ========================================================================== */
(function () {
  "use strict";
  var C = window.CSCatalogue, CFG = window.CS_CONFIG || {};
  if (!C) return;
  var esc = C.esc;
  var norm = C.norm;
  var PAGE = 48;
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }

  var PRICES = [
    { id: "0-20", label: "Under \u00A320", test: function (p) { return p < 20; } },
    { id: "20-40", label: "\u00A320 \u2013 \u00A340", test: function (p) { return p >= 20 && p < 40; } },
    { id: "40-100", label: "\u00A340 \u2013 \u00A3100", test: function (p) { return p >= 40 && p < 100; } },
    { id: "100+", label: "\u00A3100 and up", test: function (p) { return p >= 100; } }
  ];
  function findPriceBand(id) {
    for (var i = 0; i < PRICES.length; i++) if (PRICES[i].id === id) return PRICES[i];
    return null;
  }

  var SORTS = {
    "newest": function (a, b) { return b.listedTime - a.listedTime; },
    "wanted": function (a, b) { return b.want - a.want; },
    "price-asc": function (a, b) { return a.price - b.price; },
    "price-desc": function (a, b) { return b.price - a.price; },
    "artist": function (a, b) { return a.artist.localeCompare(b.artist, "en", { sensitivity: "base" }) || a.title.localeCompare(b.title); },
    "title": function (a, b) { return a.title.localeCompare(b.title, "en", { sensitivity: "base" }); },
    "year-asc": function (a, b) { return (a.year || 9999) - (b.year || 9999); },
    "year-desc": function (a, b) { return (b.year || 0) - (a.year || 0); }
  };

  var state = { q: "", genre: "", style: "", format: [], price: "", condition: [], decade: [], sort: "newest", shown: PAGE };
  var pendingItem = new URLSearchParams(location.search).get("item");
  var data = { items: [], source: "", updatedAt: 0, seller: null };
  var styleExpanded = false;
  var currentQVId = null;

  /* ---------- URL <-> state ---------- */
  function readURL() {
    var p = new URLSearchParams(location.search);
    state.q = p.get("q") || "";
    state.genre = p.get("genre") || "";
    state.style = p.get("style") || "";
    state.format = (p.get("format") || "").split(",").filter(Boolean);
    var priceParam = p.get("price") || "";
    state.price = findPriceBand(priceParam) ? priceParam : "";
    state.condition = (p.get("cond") || "").split(",").filter(Boolean);
    state.decade = (p.get("decade") || "").split(",").filter(Boolean);
    state.sort = SORTS[p.get("sort")] ? p.get("sort") : "newest";
  }

  function writeURL() {
    var p = new URLSearchParams();
    if (state.q) p.set("q", state.q);
    if (state.genre) p.set("genre", state.genre);
    if (state.style) p.set("style", state.style);
    if (state.format.length) p.set("format", state.format.join(","));
    if (state.price) p.set("price", state.price);
    if (state.condition.length) p.set("cond", state.condition.join(","));
    if (state.decade.length) p.set("decade", state.decade.join(","));
    if (state.sort !== "newest") p.set("sort", state.sort);
    if (currentQVId && qv && qv.open) p.set("item", currentQVId);
    var qs = p.toString();
    try { history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "")); } catch (e) {}
  }

  /* ---------- filtering ---------- */
  function matches(it, skip) {
    if (state.q) {
      var terms = norm(state.q).split(/\s+/).filter(Boolean);
      for (var i = 0; i < terms.length; i++) if (it.search.indexOf(terms[i]) === -1) return false;
    }
    if (skip !== "genre" && state.genre && it.genres.indexOf(state.genre) === -1) return false;
    if (skip !== "style" && state.style && it.styles.indexOf(state.style) === -1) return false;
    if (skip !== "format" && state.format.length && state.format.indexOf(it.formatType) === -1) return false;
    if (skip !== "price" && state.price) {
      var band = findPriceBand(state.price);
      if (band && !band.test(it.price)) return false;
    }
    if (skip !== "condition" && state.condition.length && state.condition.indexOf(it.condition) === -1) return false;
    if (skip !== "decade" && state.decade.length && state.decade.indexOf(it.decade) === -1) return false;
    return true;
  }

  function filtered(skip) {
    return data.items.filter(function (it) { return matches(it, skip); });
  }

  /* ---------- filter UI ---------- */
  function check(type, group, value, label, count, checked) {
    return '<label class="check' + (count ? "" : " is-empty") + '">' +
      '<input type="' + type + '" name="' + group + '" value="' + esc(value) + '"' +
      (checked ? " checked" : "") + "> <span>" + esc(label) +
      '</span><span class="count">' + (count == null ? "" : count) + "</span></label>";
  }

  function renderFilters() {
    var scrollContainer = $(".filters__body") || $("[data-filters]");
    var prevScroll = scrollContainer ? scrollContainer.scrollTop : 0;

    // Genre (single choice)
    var gBase = filtered("genre"), gT = C.tally(gBase, "genres");
    $('[data-filter="genre"]').innerHTML = check("radio", "genre", "", "All genres", gBase.length, !state.genre) +
      gT.map(function (g) { return check("radio", "genre", g.name, g.name, g.count, state.genre === g.name); }).join("") +
      (state.genre && !gT.some(function (g) { return g.name === state.genre; })
        ? check("radio", "genre", state.genre, state.genre, 0, true) : "");

    // Style (single choice, scoped by other filters)
    var sBase = filtered("style"), sT = C.tally(sBase, "styles");
    var limit = styleExpanded ? sT.length : 10;
    var sel = state.style && !sT.slice(0, limit).some(function (s) { return s.name === state.style; });
    var selCount = sel ? ((sT.filter(function (s) { return s.name === state.style; })[0] || {}).count || 0) : 0;
    $('[data-filter="style"]').innerHTML = check("radio", "style", "", "All styles", sBase.length, !state.style) +
      sT.slice(0, limit).map(function (s) { return check("radio", "style", s.name, s.name, s.count, state.style === s.name); }).join("") +
      (sel ? check("radio", "style", state.style, state.style, selCount, true) : "") +
      (sT.length > 10
        ? '<button class="filter-more" type="button" data-more-styles>' +
          (styleExpanded ? "Show fewer styles" : "Show all " + sT.length + " styles") + "</button>"
        : "");

    // Format (multi — unknown formats safely sort at the end)
    var fBase = filtered("format"), fT = C.tally(fBase, "formatType");
    var fCounts = {};
    fT.forEach(function (f) { fCounts[f.name] = f.count; });
    var allFormats = C.tally(data.items, "formatType").map(function (f) { return f.name; })
      .sort(function (a, b) { return C.formatOrder(a) - C.formatOrder(b) || a.localeCompare(b); });
    $('[data-filter="format"]').innerHTML = allFormats.map(function (f) {
      return check("checkbox", "format", f, f, fCounts[f] || 0, state.format.indexOf(f) > -1);
    }).join("");

    // Price (single)
    var pBase = filtered("price");
    $('[data-filter="price"]').innerHTML = check("radio", "price", "", "Any price", pBase.length, !state.price) +
      PRICES.map(function (b) {
        return check("radio", "price", b.id, b.label, pBase.filter(function (i) { return b.test(i.price); }).length, state.price === b.id);
      }).join("");

    // Condition (multi — unknown grades sort at the end, never above Mint)
    var cBase = filtered("condition"), cT = C.tally(cBase, "condition"), cCounts = {};
    cT.forEach(function (c) { cCounts[c.name] = c.count; });
    var present = C.tally(data.items, "condition").map(function (c) { return c.name; })
      .sort(function (a, b) { return C.gradeOrder(a) - C.gradeOrder(b) || a.localeCompare(b); });
    $('[data-filter="condition"]').innerHTML = present.map(function (g) {
      return check("checkbox", "condition", g, C.gradeName(g), cCounts[g] || 0, state.condition.indexOf(g) > -1);
    }).join("");

    // Decade (multi)
    var dBase = filtered("decade"), dT = C.tally(dBase, "decade"), dCounts = {};
    dT.forEach(function (d) { dCounts[d.name] = d.count; });
    var decades = C.tally(data.items, "decade").map(function (d) { return d.name; }).sort();
    $('[data-filter="decade"]').innerHTML = decades.map(function (d) {
      return check("checkbox", "decade", d, d, dCounts[d] || 0, state.decade.indexOf(d) > -1);
    }).join("");

    if (scrollContainer) scrollContainer.scrollTop = prevScroll;

    // Quick genre chips
    var all = C.tally(filtered("genre"), "genres").slice(0, 9);
    $("[data-quick-genres]").innerHTML =
      '<button class="chip" type="button" data-quick-genre="" aria-pressed="' + (!state.genre) + '">All</button>' +
      all.map(function (g) {
        return '<button class="chip" type="button" data-quick-genre="' + esc(g.name) +
          '" aria-pressed="' + (state.genre === g.name) + '">' + esc(g.name) +
          ' <span class="count">' + g.count + "</span></button>";
      }).join("");

    // Active filter chips
    var chips = [];
    function chip(label, key, value) {
      chips.push(
        '<button class="chip is-active" type="button" data-remove="' + key + '" data-value="' + esc(value) +
        '" aria-label="Remove filter: ' + esc(label) + '">' + esc(label) +
        ' <svg aria-hidden="true" focusable="false"><use href="#i-close"/></svg></button>'
      );
    }
    if (state.q) chip('"' + state.q + '"', "q", "");
    if (state.genre) chip(state.genre, "genre", "");
    if (state.style) chip(state.style, "style", "");
    state.format.forEach(function (f) { chip(f, "format", f); });
    var activeBand = findPriceBand(state.price);
    if (activeBand) chip(activeBand.label, "price", "");
    state.condition.forEach(function (c) { chip(c, "condition", c); });
    state.decade.forEach(function (d) { chip(d, "decade", d); });

    $("[data-active-filters]").innerHTML = chips.join("");
    var n = chips.length;
    $("[data-filter-count]").textContent = n ? "(" + n + ")" : "";
  }

  /* ---------- results ---------- */
  var grid = $("[data-grid]");

  function renderResults(animate) {
    var list = filtered().sort(SORTS[state.sort]);
    var count = list.length;
    $("[data-results-count]").innerHTML =
      '<span class="results-count__num">' + count.toLocaleString("en-GB") + "</span> " +
      (count === 1 ? "record" : "records") +
      (count !== data.items.length
        ? ' <span class="results-count__total">of ' + data.items.length.toLocaleString("en-GB") + "</span>"
        : "");
    $("[data-apply-count]").textContent = count + (count === 1 ? " record" : " records");
    grid.setAttribute("aria-busy", "false");

    if (!count) {
      var q = state.q ? encodeURIComponent(state.q) : "";
      grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="empty__disc" aria-hidden="true"></div>' +
        '<h2 class="display">Nothing in this crate</h2>' +
        "<p>No records match " + (state.q ? "\u201C" + esc(state.q) + "\u201D with " : "") +
        "these filters. Try removing a filter or searching for something broader.</p>" +
        '<div class="btn-row" style="justify-content:center"><button class="btn" type="button" data-reset>Clear all filters</button>' +
        (q ? '<a class="btn btn--ghost" href="https://www.discogs.com/seller/' +
          encodeURIComponent(CFG.discogsUser || "CollectSurvive") + "/profile?q=" + q +
          '" target="_blank" rel="noopener">Search our Discogs store</a>' : "") +
        "</div></div>";
      $("[data-load-more]").hidden = true;
      return;
    }

    var shown = Math.min(state.shown, count);
    grid.innerHTML = list.slice(0, shown).map(function (it, i) {
      return C.card(it, { quickView: true, animate: animate && !reduceMotion && i < 24, index: i });
    }).join("");
    C.hydrateImages(grid);

    var lm = $("[data-load-more]");
    lm.hidden = shown >= count;
    $("[data-progress]").style.width = Math.round(shown / count * 100) + "%";
    $("[data-load-more-text]").textContent = "Showing " + shown + " of " + count;
  }

  function appendMore() {
    var list = filtered().sort(SORTS[state.sort]);
    if (state.shown >= list.length) {
      $("[data-load-more]").hidden = true;
      return;
    }
    var from = state.shown;
    state.shown = Math.min(state.shown + PAGE, list.length);
    var html = list.slice(from, state.shown).map(function (it, i) {
      return C.card(it, { quickView: true, animate: !reduceMotion, index: i % 12 });
    }).join("");
    grid.insertAdjacentHTML("beforeend", html);
    C.hydrateImages(grid);
    $("[data-load-more]").hidden = state.shown >= list.length;
    $("[data-progress]").style.width = Math.round(state.shown / list.length * 100) + "%";
    $("[data-load-more-text]").textContent = "Showing " + state.shown + " of " + list.length;
  }

  function update(opts) {
    opts = opts || {};
    if (!opts.keepPage) state.shown = PAGE;
    renderFilters();
    renderResults(opts.animate !== false);
    writeURL();
  }

  /* ---------- status pill ---------- */
  function ago(ts) {
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    var h = Math.round(m / 60);
    if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }

  function setStatus(kind, text, showRetry) {
    var el = $("[data-status]");
    if (!el) return;
    el.setAttribute("data-state", kind);
    $("[data-status-text]").textContent = text;
    var retry = $("[data-status-refresh]");
    if (retry) retry.hidden = !showRetry || CFG.liveUpdates === false;
  }

  /* ---------- quick view ---------- */
  var qv = $("[data-qv]");
  var lastFocus = null;

  function openQV(id) {
    var it = data.items.filter(function (i) { return i.id === String(id); })[0];
    if (!it || !qv) return;
    currentQVId = it.id;
    lastFocus = document.activeElement;
    var p = C.price(it.price, it.currency);
    $("[data-qv-artist]", qv).textContent = it.artist;
    $("[data-qv-title]", qv).textContent = it.title;
    var sleeveBox = $("[data-qv-sleeve]", qv);
    sleeveBox.classList.remove("is-tall", "is-wide");
    sleeveBox.innerHTML = it.image
      ? '<img src="' + esc(it.image) + '" alt="Sleeve of ' + esc(it.artist + " \u2013 " + it.title) +
        '" width="300" height="300" data-artist="' + esc(it.artist) + '" data-title="' + esc(it.title) + '">'
      : C.whitelabel(it);
    C.hydrateImages(sleeveBox);

    var sticker = $("[data-qv-sticker]", qv);
    sticker.textContent = p;
    sticker.classList.toggle("sticker--long", C.isLongPrice(p));

    var rows = [
      ["Price", p + (it.offers ? " (offers considered)" : "")],
      ["Format", it.format],
      ["Media", it.condition ? C.gradeName(it.condition) : ""],
      ["Sleeve", it.sleeve ? C.gradeName(it.sleeve) : ""],
      ["Label", [it.label, it.catno].filter(Boolean).join(", ")],
      ["Year", it.year || ""],
      ["Genre", it.genres.join(", ")],
      ["Style", it.styles.join(", ")],
      ["Listed", it.listedTime ? new Date(it.listedTime).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : ""]
    ];
    $("[data-qv-specs]", qv).innerHTML = rows.filter(function (r) { return r[1]; })
      .map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd></div>"; }).join("");

    var notes = $("[data-qv-notes]", qv);
    if (it.notes) {
      notes.innerHTML = "<strong>Seller notes</strong>" + esc(it.notes);
      notes.hidden = false;
    } else {
      notes.hidden = true;
    }

    var link = $("[data-qv-link]", qv);
    link.href = it.url;
    link.setAttribute("aria-label", "View listing on Discogs: " + it.artist + " \u2013 " + it.title + " (opens in a new tab)");

    $("[data-qv-fine]", qv).textContent = data.source === "live"
      ? "Price and availability checked with Discogs " + ago(data.updatedAt) + ". Postage is calculated at checkout."
      : "Saved listing details. Discogs shows the current price and availability. Postage is calculated at checkout.";

    if (typeof qv.showModal === "function") {
      if (!qv.open) qv.showModal();
    } else {
      qv.setAttribute("open", "");
    }
    qv.scrollTop = 0;
    writeURL();
  }

  function closeQV() {
    if (!qv) return;
    if (typeof qv.close === "function" && qv.open) qv.close();
    else {
      qv.removeAttribute("open");
      currentQVId = null;
      writeURL();
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
  }

  if (qv) {
    qv.addEventListener("close", function () {
      currentQVId = null;
      writeURL();
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    });
    qv.addEventListener("click", function (e) { if (e.target === qv) closeQV(); });
    $("[data-qv-close]", qv).addEventListener("click", closeQV);
    var shareBtn = $("[data-qv-copy]", qv);
    if (shareBtn) {
      shareBtn.addEventListener("click", function () {
        var url = location.href;
        var done = function () { if (window.CSToast) window.CSToast("Record link copied to clipboard."); };
        if (navigator.clipboard && window.isSecureContext) {
          navigator.clipboard.writeText(url).then(done, function () { if (window.CSToast) window.CSToast("Copy the address bar link to share."); });
        } else if (window.CSToast) {
          window.CSToast("Copy the address bar link to share.");
        }
      });
    }
  }

  /* ---------- events ---------- */
  var search = $("[data-search]");
  var clear = $("[data-search-clear]");
  var timer = null;

  search.addEventListener("input", function () {
    clear.hidden = !search.value;
    clearTimeout(timer);
    timer = setTimeout(function () { state.q = search.value.trim(); update(); }, 150);
  });
  search.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && search.value) {
      search.value = "";
      clear.hidden = true;
      state.q = "";
      update();
    }
  });
  clear.addEventListener("click", function () {
    search.value = "";
    clear.hidden = true;
    state.q = "";
    update();
    search.focus();
  });

  $("[data-sort]").addEventListener("change", function (e) {
    state.sort = e.target.value;
    update();
  });

  $("[data-filters]").addEventListener("change", function (e) {
    var t = e.target;
    if (!t.name) return;
    if (t.type === "radio") {
      state[t.name] = t.value;
      if (t.name === "genre") state.style = "";
    } else {
      var arr = state[t.name], i = arr.indexOf(t.value);
      if (t.checked && i === -1) arr.push(t.value);
      if (!t.checked && i > -1) arr.splice(i, 1);
    }
    var focusName = t.name, focusValue = t.value;
    update();
    // Safe focus restoration that never fails on quotes like 7" or 12"
    var inputs = $$('[data-filters] input');
    for (var k = 0; k < inputs.length; k++) {
      if (inputs[k].name === focusName && inputs[k].value === focusValue) {
        inputs[k].focus({ preventScroll: true });
        break;
      }
    }
  });

  document.addEventListener("click", function (e) {
    var t = e.target.closest("[data-more-styles],[data-quick-genre],[data-remove],[data-reset],[data-qv-open],[data-load-more-btn],[data-status-refresh]");
    if (!t) return;
    if (t.hasAttribute("data-more-styles")) { styleExpanded = !styleExpanded; renderFilters(); return; }
    if (t.hasAttribute("data-quick-genre")) { state.genre = t.getAttribute("data-quick-genre"); state.style = ""; update(); return; }
    if (t.hasAttribute("data-remove")) {
      var k = t.getAttribute("data-remove"), v = t.getAttribute("data-value");
      if (Array.isArray(state[k])) state[k] = state[k].filter(function (x) { return x !== v; });
      else state[k] = "";
      if (k === "q") { search.value = ""; clear.hidden = true; }
      update();
      return;
    }
    if (t.hasAttribute("data-reset")) {
      state.q = ""; state.genre = ""; state.style = ""; state.format = [];
      state.price = ""; state.condition = []; state.decade = [];
      search.value = ""; clear.hidden = true;
      update();
      return;
    }
    if (t.hasAttribute("data-qv-open")) { openQV(t.getAttribute("data-qv-open")); return; }
    if (t.hasAttribute("data-load-more-btn")) { appendMore(); return; }
    if (t.hasAttribute("data-status-refresh")) { loadLive(true); }
  });

  // Auto-load more when the button scrolls near the viewport
  if ("IntersectionObserver" in window && $("[data-load-more]")) {
    new IntersectionObserver(function (en) {
      if (en[0].isIntersecting && !$("[data-load-more]").hidden) appendMore();
    }, { rootMargin: "320px 0px" }).observe($("[data-load-more]"));
  }

  // Mobile filter drawer (with resize cleanup so body scroll never locks!)
  var drawer = $("[data-filters]");
  var scrim = $("[data-scrim]");
  var openBtn = $("[data-filters-open]");

  function setDrawer(open) {
    if (!drawer || !scrim || !openBtn) return;
    drawer.classList.toggle("is-open", open);
    scrim.classList.toggle("is-visible", open);
    openBtn.setAttribute("aria-expanded", open ? "true" : "false");
    document.body.classList.toggle("menu-open", open);
    if (open) {
      var f = $("button, input", drawer);
      if (f) f.focus();
    } else if (innerWidth <= 900) {
      openBtn.focus();
    }
  }

  if (openBtn) openBtn.addEventListener("click", function () { setDrawer(true); });
  $$("[data-filters-close]").forEach(function (b) { b.addEventListener("click", function () { setDrawer(false); }); });
  if (scrim) scrim.addEventListener("click", function () { setDrawer(false); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && drawer && drawer.classList.contains("is-open")) setDrawer(false);
  });
  window.addEventListener("resize", function () {
    if (innerWidth > 900 && drawer && drawer.classList.contains("is-open")) setDrawer(false);
  });

  /* ---------- seller info in the Discogs band ---------- */
  function renderSeller(s) {
    if (!s) return;
    if (s.payment) {
      $$("[data-seller-payment]").forEach(function (el) {
        el.textContent = s.payment.replace(/ Commerce$/, "");
      });
    }
  }

  /* ---------- boot & live sync ---------- */
  readURL();
  search.value = state.q;
  clear.hidden = !state.q;
  $("[data-sort]").value = state.sort;

  function apply(d, animate) {
    data = d;
    renderSeller(d.seller);
    update({ animate: animate, keepPage: true });
    if (pendingItem && qv && !qv.open && data.items.some(function (i) { return i.id === pendingItem; })) {
      openQV(pendingItem);
      pendingItem = null;
    } else if (currentQVId && qv && qv.open) {
      openQV(currentQVId);
    }
  }

  var first = C.initial();
  if (first.items.length) {
    apply(first, true);
  } else {
    grid.innerHTML = C.skeletons(12);
  }

  function sig(arr) {
    return arr.map(function (i) {
      return i.id + ":" + i.price + ":" + (i.image || "") + ":" + (i.notes || "") + ":" + (i.offers ? 1 : 0);
    }).join("|");
  }

  function applyLive(live) {
    var changed = sig(live.items) !== sig(data.items);
    if (changed || !data.items.length) {
      apply(live, !data.items.length);
    } else {
      data = live;
      renderSeller(live.seller);
      if (currentQVId && qv && qv.open) openQV(currentQVId);
    }
    setStatus("live", "Live from Discogs \u00B7 updated " + ago(live.updatedAt) + " \u00B7 refreshes hourly", true);
  }

  function loadLive(force) {
    setStatus("loading", "Checking Discogs for fresh stock & covers\u2026", false);
    C.refresh({ force: !!force }).then(applyLive, function () {
      if (data.source === "cache" || first.source === "cache") {
        setStatus("offline", "Discogs isn't responding \u2014 showing stock from " + ago(first.updatedAt) + ".", true);
      } else if (data.source === "snapshot" || first.source === "snapshot") {
        setStatus("offline", "Saved catalogue from " + new Date(first.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) + ". Discogs has live prices.", true);
      } else {
        setStatus("offline", "Discogs can't be reached right now", true);
        grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="empty__disc" aria-hidden="true"></div>' +
          '<h2 class="display">The racks didn\'t load</h2>' +
          "<p>We couldn't reach Discogs to fetch the records. Check your connection and try again, or browse on Discogs directly.</p>" +
          '<div class="btn-row" style="justify-content:center"><button class="btn" type="button" data-status-refresh>Try again</button>' +
          '<a class="btn btn--ghost" href="https://www.discogs.com/user/' + encodeURIComponent(CFG.discogsUser || "CollectSurvive") +
          '" target="_blank" rel="noopener">Open Discogs</a></div></div>';
        $("[data-results-count]").innerHTML = '<span class="results-count__num">0</span> records';
      }
    });
  }

  if (first.fresh) {
    setStatus("live", "Live from Discogs \u00B7 updated " + ago(first.updatedAt) + " \u00B7 refreshes hourly", true);
  } else {
    loadLive(false);
  }

  if (C.startAutoRefresh) {
    C.startAutoRefresh(applyLive);
  }
})();
