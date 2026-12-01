/* ==========================================================================
   Collect & Survive — homepage
   The flick-through crate, "just in" ticker, most-wanted records, genre
   crates and live shop facts. All built from real Discogs listings.
   ========================================================================== */
(function () {
  "use strict";
  var C = window.CSCatalogue, CFG = window.CS_CONFIG || {};
  if (!C) return;
  var esc = C.esc;
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }
  function withArt(items) { return items.filter(function (i) { return i.image; }); }
  function byNewest(a, b) { return b.listedTime - a.listedTime; }

  /* ---------------- live facts ---------------- */
  function renderFacts(data) {
    var n = data.items.length;
    if (n) {
      var formatted = n.toLocaleString("en-GB");
      $$('[data-fact="count"]').forEach(function (el) { el.textContent = formatted; });
      $$('[data-fact="count-inline"]').forEach(function (el) { el.textContent = formatted; });
      $$('[data-fact="count-tile"]').forEach(function (el) { el.textContent = formatted + " records for sale"; });
    }
    var s = data.seller;
    if (s && s.rating) {
      $$('[data-fact="rating"]').forEach(function (el) {
        el.textContent = Math.round(parseFloat(s.rating)) + "%";
      });
    }
    if (s && s.total) {
      $$('[data-fact="ratings"]').forEach(function (el) {
        el.textContent = Number(s.total).toLocaleString("en-GB");
      });
    }
  }

  /* ---------------- the crate ---------------- */
  var crate = { items: [], order: [], busy: false, key: "" };
  var VISIBLE = 6;
  var stage = $(".crate__stage");
  var sleevesEl = $("[data-crate-sleeves]");
  var crateEl = $("[data-crate]");

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  function crateCaption() {
    var idx = crate.order[0];
    var it = crate.items[idx];
    if (!it) return;
    var p = C.price(it.price, it.currency);
    $("[data-crate-artist]").textContent = it.artist;
    $("[data-crate-title]").textContent = it.title;
    var link = $("[data-crate-link]");
    if (link) {
      link.href = it.url;
      link.target = "_blank";
      link.rel = "noopener";
    }
    var listing = $("[data-crate-listing]");
    if (listing) {
      listing.href = it.url;
      listing.setAttribute("aria-label", "View listing: " + it.artist + " \u2013 " + it.title + " (opens Discogs)");
    }
    var priceEl = $("[data-crate-price]");
    if (priceEl) {
      priceEl.textContent = p;
      priceEl.classList.toggle("sticker--long", C.isLongPrice(p));
    }
    var counter = $("[data-crate-counter]");
    if (counter) {
      counter.textContent = pad2(idx + 1) + " / " + pad2(crate.items.length);
    }
    var g = it.condition ? it.condition + (it.sleeve && it.sleeve !== it.condition ? " / " + it.sleeve : "") : "";
    $("[data-crate-meta]").innerHTML =
      '<span class="tag">' + esc(it.formatType) + "</span>" +
      (g ? '<span class="tag tag--grade" title="Media / sleeve condition">' + esc(g) + "</span>" : "") +
      (it.year ? '<span class="tag tag--grade">' + it.year + "</span>" : "");
  }

  function layout(instant) {
    crate.order.forEach(function (idx, pos) {
      var el = sleevesEl.children[idx];
      if (!el) return;
      if (instant) el.style.transition = "none";
      el.style.setProperty("--d", Math.min(pos, VISIBLE));
      el.style.zIndex = String(40 - pos);
      el.classList.toggle("is-hidden", pos >= VISIBLE);
      el.setAttribute("aria-hidden", pos === 0 ? "false" : "true");
      if (instant) { void el.offsetWidth; el.style.transition = ""; }
    });
    crateCaption();
  }

  function buildCrate(items) {
    if (!sleevesEl) return;
    var picks = withArt(items).sort(byNewest).slice(0, 12);
    if (!picks.length) picks = items.slice().sort(byNewest).slice(0, 12);
    var key = picks.map(function (i) { return i.id; }).join(",");
    if (!picks.length || key === crate.key) return;
    crate.key = key;
    crate.items = picks;
    crate.order = picks.map(function (_, i) { return i; });
    sleevesEl.innerHTML = picks.map(function (it, i) {
      var inner = it.image
        ? '<img src="' + esc(it.image) + '" alt="Sleeve of ' + esc(it.artist + " \u2013 " + it.title) + '" width="300" height="300" decoding="async"' +
          (i > 3 ? ' loading="lazy"' : "") + ' data-artist="' + esc(it.artist) + '" data-title="' + esc(it.title) + '">'
        : C.whitelabel(it);
      return '<div class="crate__sleeve" style="--d:' + Math.min(i, VISIBLE) + '">' + inner + "</div>";
    }).join("");
    C.hydrateImages(sleevesEl);
    layout(false);
  }

  function flick(dir) {
    if (crate.busy || crate.items.length < 2 || !sleevesEl || !crateEl) return;
    crate.busy = true;
    document.documentElement.classList.remove("intro");
    var dur = reduceMotion ? 0 : 400;
    crateEl.classList.add("is-flicking");
    if (dir > 0) {
      var front = sleevesEl.children[crate.order[0]];
      front.classList.add("is-gone");
      crate.order.push(crate.order.shift());
      crate.order.forEach(function (idx, pos) {
        if (pos === crate.order.length - 1) return;
        var el = sleevesEl.children[idx];
        el.style.setProperty("--d", Math.min(pos, VISIBLE));
        el.style.zIndex = String(40 - pos);
        el.classList.toggle("is-hidden", pos >= VISIBLE);
        el.setAttribute("aria-hidden", pos === 0 ? "false" : "true");
      });
      setTimeout(function () {
        front.style.transition = "none";
        front.classList.remove("is-gone");
        front.classList.add("is-hidden");
        front.style.setProperty("--d", VISIBLE);
        front.style.zIndex = "1";
        front.setAttribute("aria-hidden", "true");
        void front.offsetWidth;
        front.style.transition = "";
        if (crate.items.length <= VISIBLE) front.classList.remove("is-hidden");
        crate.busy = false;
        crateEl.classList.remove("is-flicking");
      }, dur);
      setTimeout(crateCaption, Math.round(dur / 2));
    } else {
      crate.order.unshift(crate.order.pop());
      var incoming = sleevesEl.children[crate.order[0]];
      incoming.style.transition = "none";
      incoming.classList.remove("is-hidden");
      incoming.classList.add("is-gone");
      incoming.style.setProperty("--d", 0);
      incoming.style.zIndex = "41";
      void incoming.offsetWidth;
      incoming.style.transition = "";
      requestAnimationFrame(function () {
        incoming.classList.remove("is-gone");
        layout(false);
        setTimeout(function () {
          crate.busy = false;
          crateEl.classList.remove("is-flicking");
        }, dur);
      });
    }
  }

  if (stage) {
    var nextBtn = $("[data-crate-next]");
    var prevBtn = $("[data-crate-prev]");
    if (nextBtn) nextBtn.addEventListener("click", function () { flick(1); });
    if (prevBtn) prevBtn.addEventListener("click", function () { flick(-1); });

    stage.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); flick(1); }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); flick(-1); }
      if (e.key === "Enter") {
        var it = crate.items[crate.order[0]];
        if (it) window.open(it.url, "_blank", "noopener");
      }
    });

    var sx = 0, sy = 0, down = false, moved = false, activePointer = null;
    stage.addEventListener("pointerdown", function (e) {
      if (e.button && e.button !== 0) return;
      down = true; moved = false; sx = e.clientX; sy = e.clientY; activePointer = e.pointerId;
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    });
    stage.addEventListener("pointermove", function (e) {
      if (down && (Math.abs(e.clientX - sx) > 6 || Math.abs(e.clientY - sy) > 6)) moved = true;
    });
    function releasePointer(e, isCancel) {
      if (!down) return;
      down = false;
      try { if (activePointer != null) stage.releasePointerCapture(activePointer); } catch (err) {}
      activePointer = null;
      if (isCancel) return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) flick(dx < 0 ? 1 : -1);
      else if (dy > 36) flick(1);
      else if (dy < -36) flick(-1);
      else if (!moved) flick(1);
    }
    stage.addEventListener("pointerup", function (e) { releasePointer(e, false); });
    stage.addEventListener("pointercancel", function (e) { releasePointer(e, true); });
  }

  /* ---------------- ticker ---------------- */
  function renderTicker(items) {
    var ticker = $("[data-ticker]");
    var track = $("[data-ticker-track]");
    if (!ticker || !track) return;
    var fresh = items.slice().sort(byNewest).slice(0, 18);
    if (!fresh.length) { ticker.hidden = true; return; }
    ticker.hidden = false;
    var list = fresh.map(function (it) {
      return '<a class="ticker__item" href="' + esc(it.url) + '" target="_blank" rel="noopener">' +
        esc(it.artist) + " \u2014 " + esc(it.title) +
        ' <span class="ticker__label">' + esc(C.price(it.price, it.currency)) + "</span></a>";
    }).join("");
    track.innerHTML = '<div class="ticker__list">' + list + '</div><div class="ticker__list" aria-hidden="true">' +
      list.replace(/<a /g, '<a tabindex="-1" ') + "</div>";
  }

  /* ---------------- most wanted ---------------- */
  function renderFeatured(items) {
    var box = $("[data-featured]");
    if (!box) return;
    var pinned = (CFG.featuredListingIds || []).map(String);
    var picks = [];
    if (pinned.length) {
      var byId = {};
      items.forEach(function (i) { byId[i.id] = i; });
      picks = pinned.map(function (id) { return byId[id]; }).filter(Boolean);
    }
    if (picks.length < 8) {
      var have = {};
      picks.forEach(function (p) { have[p.id] = 1; });
      var pool = withArt(items).filter(function (i) { return !have[i.id]; })
        .sort(function (a, b) { return b.want - a.want; });
      picks = picks.concat(pool).slice(0, 8);
    }
    if (!picks.length) {
      var user = encodeURIComponent(CFG.discogsUser || "CollectSurvive");
      box.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="empty__disc" aria-hidden="true"></div>' +
        '<h3 class="display h-sub">The racks are being restocked</h3>' +
        '<p>Browse everything on <a href="https://www.discogs.com/user/' + user + '" target="_blank" rel="noopener">our Discogs store</a>.</p></div>';
      return;
    }
    box.innerHTML = picks.map(function (it, i) { return C.card(it, { index: i }); }).join("");
    C.hydrateImages(box);
  }

  /* ---------------- genre crates ---------------- */
  var genreState = { items: [], current: null };
  var fanTimer = null;

  function renderGenres(items) {
    var tabs = $("[data-dividers]");
    if (!tabs) return;
    var sec = tabs.closest("section");
    genreState.items = items;
    var genres = C.tally(items, "genres").filter(function (g) { return g.count >= 2; });
    if (!genres.length) {
      if (sec) sec.hidden = true;
      return;
    }
    if (sec) sec.hidden = false;
    var max = genres[0].count;
    tabs.innerHTML = genres.map(function (g, i) {
      var h = Math.round(100 * Math.log(g.count + 1) / Math.log(max + 1));
      return '<button class="divider" type="button" role="tab" id="tab-' + i +
        '" aria-controls="genre-panel" aria-selected="false" tabindex="-1" style="--h:' + h +
        '" data-genre="' + esc(g.name) + '">' +
        '<span class="divider__name">' + esc(g.name) + "</span>" +
        '<span class="divider__count">' + g.count + (g.count === 1 ? " record" : " records") + "</span></button>";
    }).join("");
    $("[data-genre-panel]").id = "genre-panel";
    var keep = genreState.current && genres.some(function (g) { return g.name === genreState.current; })
      ? genreState.current
      : genres[0].name;
    selectGenre(keep, false);
  }

  function selectGenre(name, focus) {
    genreState.current = name;
    var tabs = $$("[data-dividers] .divider");
    tabs.forEach(function (t) {
      var on = t.getAttribute("data-genre") === name;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      if (on) {
        $("[data-genre-panel]").setAttribute("aria-labelledby", t.id);
        if (focus) t.focus();
      }
    });
    var inGenre = genreState.items.filter(function (i) { return i.genres.indexOf(name) > -1; });
    var prices = inGenre.map(function (i) { return i.price; }).filter(function (p) { return p > 0; });
    var currency = (inGenre[0] && inGenre[0].currency) || "GBP";
    var lo = prices.length ? Math.min.apply(null, prices) : 0;
    var hi = prices.length ? Math.max.apply(null, prices) : 0;

    $("[data-genre-name]").textContent = name;
    $("[data-genre-blurb]").textContent =
      inGenre.length + (inGenre.length === 1 ? " record" : " records") + " in this crate right now" +
      (prices.length > 1 && lo !== hi ? ", from " + C.price(lo, currency) + " to " + C.price(hi, currency) + "." : ".");

    var styles = C.tally(inGenre, "styles").slice(0, 8);
    $("[data-genre-styles]").innerHTML = styles.map(function (s) {
      return '<a class="chip" href="shop.html?genre=' + encodeURIComponent(name) +
        "&style=" + encodeURIComponent(s.name) + '">' + esc(s.name) +
        ' <span class="count">' + s.count + "</span></a>";
    }).join("");

    var cta = $("[data-genre-cta]");
    cta.href = "shop.html?genre=" + encodeURIComponent(name);
    cta.textContent = "Browse " + inGenre.length + " " + name + (inGenre.length === 1 ? " record" : " records");

    var fan = $("[data-genre-fan]");
    var covers = withArt(inGenre).sort(function (a, b) { return b.want - a.want; }).slice(0, 5);
    clearTimeout(fanTimer);
    var draw = function () {
      var mid = (covers.length - 1) / 2;
      fan.innerHTML = covers.map(function (it, i) {
        var o = i - mid;
        var label = esc(it.artist + " \u2013 " + it.title + " (" + C.price(it.price, it.currency) + ")");
        return '<a class="fan__item" href="' + esc(it.url) + '" target="_blank" rel="noopener" title="' + label +
          '" aria-label="' + label + ' \u2014 view on Discogs" style="--o:' + o + ";--a:" + Math.abs(o) +
          ";z-index:" + (10 - Math.round(Math.abs(o) * 2)) + '">' +
          '<img src="' + esc(it.image) + '" alt="" width="300" height="300" loading="lazy" decoding="async" data-artist="' +
          esc(it.artist) + '" data-title="' + esc(it.title) + '"></a>';
      }).join("");
      C.hydrateImages(fan);
      fan.classList.remove("is-swapping");
    };
    if (fan.children.length && !reduceMotion) {
      fan.classList.add("is-swapping");
      fanTimer = setTimeout(draw, 220);
    } else {
      draw();
    }
  }

  var dividers = $("[data-dividers]");
  if (dividers) {
    dividers.addEventListener("click", function (e) {
      var b = e.target.closest(".divider");
      if (b) selectGenre(b.getAttribute("data-genre"), false);
    });
    dividers.addEventListener("keydown", function (e) {
      var tabs = $$(".divider", dividers);
      var i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      var n = null;
      if (e.key === "ArrowRight") n = (i + 1) % tabs.length;
      if (e.key === "ArrowLeft") n = (i - 1 + tabs.length) % tabs.length;
      if (e.key === "Home") n = 0;
      if (e.key === "End") n = tabs.length - 1;
      if (n !== null) {
        e.preventDefault();
        selectGenre(tabs[n].getAttribute("data-genre"), true);
        tabs[n].scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });
  }

  /* ---------------- boot ---------------- */
  function renderAll(data) {
    renderFacts(data);
    buildCrate(data.items);
    renderTicker(data.items);
    renderFeatured(data.items);
    renderGenres(data.items);
  }

  var first = C.initial();
  var featuredBox = $("[data-featured]");
  if (!first.items.length && featuredBox) featuredBox.innerHTML = C.skeletons(8);
  if (first.items.length) renderAll(first);
  if (!first.fresh) {
    C.refresh().then(renderAll, function () {
      if (!first.items.length && featuredBox) renderFeatured([]);
    });
  }
  if (C.startAutoRefresh) {
    C.startAutoRefresh(renderAll);
  }
})();
