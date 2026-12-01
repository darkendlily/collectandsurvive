/* ==========================================================================
   Collect & Survive — shared behaviour for every page
   Theme toggle, mobile menu, sticky header, scroll reveals, map & video
   facades, opening hours, toasts.
   ========================================================================== */
(function () {
  "use strict";
  var CFG = window.CS_CONFIG || {};
  var root = document.documentElement;
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); }

  /* ---------- theme ---------- */
  function setThemeLabel() {
    var dark = root.getAttribute("data-theme") === "dark";
    $$("[data-theme-toggle]").forEach(function (b) {
      b.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
      b.setAttribute("aria-pressed", dark ? "true" : "false");
    });
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0b0b0a" : "#111110");
  }

  $$("[data-theme-toggle]").forEach(function (b) {
    b.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      var apply = function () { root.setAttribute("data-theme", next); setThemeLabel(); };
      if (document.startViewTransition && !reduceMotion) document.startViewTransition(apply);
      else apply();
      try { localStorage.setItem("cs-theme", next); } catch (e) {}
    });
  });

  if (window.matchMedia) {
    var mq = matchMedia("(prefers-color-scheme: dark)");
    var onScheme = function (e) {
      var saved = null;
      try { saved = localStorage.getItem("cs-theme"); } catch (err) {}
      if (!saved) {
        root.setAttribute("data-theme", e.matches ? "dark" : "light");
        setThemeLabel();
      }
    };
    if (mq.addEventListener) mq.addEventListener("change", onScheme);
    else if (mq.addListener) mq.addListener(onScheme);
  }
  setThemeLabel();

  /* ---------- mobile menu ---------- */
  var menu = $("#mobile-menu");
  var toggle = $("[data-menu-toggle]");
  var menuTimer = null;

  function positionMenu() {
    var hdr = $(".site-header");
    if (!menu || !hdr) return;
    var hb = hdr.getBoundingClientRect().bottom;
    menu.style.top = Math.max(0, Math.round(hb)) + "px";
  }

  function setInert(isOpen) {
    var main = $("main");
    var foot = $("footer");
    if (main) main.inert = isOpen;
    if (foot) foot.inert = isOpen;
  }

  function setMenu(open) {
    if (!menu || !toggle) return;
    clearTimeout(menuTimer);
    if (open) {
      positionMenu();
      menu.hidden = false;
      requestAnimationFrame(function () { menu.classList.add("is-open"); });
    } else {
      menu.classList.remove("is-open");
      menuTimer = setTimeout(function () {
        if (!menu.classList.contains("is-open")) menu.hidden = true;
      }, 340);
    }
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    toggle.innerHTML = '<svg aria-hidden="true" focusable="false"><use href="#i-' + (open ? "close" : "menu") + '"/></svg>';
    document.body.classList.toggle("menu-open", open);
    setInert(open);
    if (open) {
      var first = $("a", menu);
      if (first) first.focus();
    }
  }

  if (toggle) {
    toggle.addEventListener("click", function () {
      setMenu(toggle.getAttribute("aria-expanded") !== "true");
    });
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && toggle && toggle.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      toggle.focus();
    }
  });
  if (menu) {
    $$("a", menu).forEach(function (a) {
      a.addEventListener("click", function () { setMenu(false); });
    });
  }
  window.addEventListener("resize", function () {
    if (!toggle || toggle.getAttribute("aria-expanded") !== "true") return;
    if (innerWidth > 900) setMenu(false);
    else positionMenu();
  });

  /* ---------- header shadow on scroll ---------- */
  var header = $(".site-header");
  if (header) {
    var onScroll = function () { header.classList.toggle("is-scrolled", scrollY > 8); };
    addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* ---------- scroll reveals ---------- */
  var reveals = $$(".reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("is-in");
          io.unobserve(en.target);
        }
      });
    }, { rootMargin: "0px 0px -20px 0px", threshold: 0.01 });
    reveals.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.98) el.classList.add("is-in");
      else io.observe(el);
    });
  } else {
    reveals.forEach(function (el) { el.classList.add("is-in"); });
  }

  /* ---------- page-load intro (cleanly removed once complete) ---------- */
  if (!reduceMotion && document.body.getAttribute("data-page") === "home") {
    root.classList.add("intro");
    setTimeout(function () { root.classList.remove("intro"); }, 1700);
  }

  /* ---------- map facade: no Google cookies until asked ---------- */
  $$("[data-map-load]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var map = btn.closest("[data-map]");
      if (!map) return;
      var f = document.createElement("iframe");
      f.title = "Map showing Collect & Survive, 124 South Road, Waterloo, Liverpool L22 0LR";
      f.loading = "lazy";
      f.referrerPolicy = "no-referrer-when-downgrade";
      f.src = "https://maps.google.com/maps?q=" +
        encodeURIComponent("Collect and Survive, 124 South Road, Waterloo, Liverpool L22 0LR") +
        "&z=16&output=embed";
      map.innerHTML = "";
      map.appendChild(f);
    });
  });

  /* ---------- video facade ---------- */
  $$("[data-video]").forEach(function (frame) {
    var btn = $("[data-video-play]", frame);
    if (!btn) return;
    btn.addEventListener("click", function () {
      var f = document.createElement("iframe");
      f.src = frame.getAttribute("data-video");
      f.title = "Collect & Survive Record Shop flick-through videos";
      f.referrerPolicy = "strict-origin-when-cross-origin";
      f.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      f.allowFullscreen = true;
      frame.innerHTML = "";
      frame.appendChild(f);
    });
  });

  /* ---------- opening hours (from js/config.js) ---------- */
  var days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  var hours = CFG.hours || {};
  var hasHours = days.some(function (d) { return hours[d] && String(hours[d]).trim(); });
  var todayName = days[(new Date().getDay() + 6) % 7];

  var hoursList = $("[data-hours]");
  if (hoursList) {
    hoursList.innerHTML = "";
    if (hasHours) {
      days.forEach(function (d) {
        var row = document.createElement("div");
        if (d === todayName) row.className = "is-today";
        var dt = document.createElement("dt");
        dt.textContent = d + (d === todayName ? " (today)" : "");
        var dd = document.createElement("dd");
        dd.textContent = String(hours[d] || "").trim() || "Closed";
        row.appendChild(dt);
        row.appendChild(dd);
        hoursList.appendChild(row);
      });
    } else {
      var row = document.createElement("div");
      var dt = document.createElement("dt");
      dt.textContent = "Check before you travel";
      var dd = document.createElement("dd");
      var a = document.createElement("a");
      a.href = "https://g.page/collectandsurvive";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "Today's hours on Google";
      dd.appendChild(a);
      row.appendChild(dt);
      row.appendChild(dd);
      hoursList.appendChild(row);
    }
  }

  var summary = $("[data-hours-summary]");
  if (summary && hasHours) {
    var todayHours = String(hours[todayName] || "").trim() || "Closed";
    summary.innerHTML = "";
    var strong = document.createElement("strong");
    strong.textContent = "Today: " + todayHours;
    var link = document.createElement("a");
    link.href = "visit.html";
    link.textContent = "full opening hours";
    summary.appendChild(strong);
    summary.appendChild(document.createTextNode(" \u2014 "));
    summary.appendChild(link);
  }

  /* ---------- toast ---------- */
  var toastEl = $("[data-toast]");
  var toastTimer = null;
  window.CSToast = function (msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-visible"); }, 2800);
  };

  $$("[data-year]").forEach(function (el) { el.textContent = new Date().getFullYear(); });
})();
