/* ==========================================================================
   Collect & Survive — "Selling a collection?" direct notice & box counter
   Sends collection notices directly to collectsurvive@icloud.com via
   FormSubmit AJAX, with a simple box/shelf counter, optional photo uploads,
   and graceful mailto / SMS / copy fallbacks.
   ========================================================================== */
(function () {
  "use strict";
  var form = document.querySelector("[data-sell-form]");
  if (!form) return;

  var CFG = window.CS_CONFIG || {};
  var targetEmail = CFG.collectionEmail || "collectsurvive@icloud.com";
  var smsNumber = CFG.smsNumber || "+447766666656";
  var ajaxEndpoint = (CFG.collectionEndpoint && CFG.collectionEndpoint.trim())
    ? CFG.collectionEndpoint.trim()
    : "https://formsubmit.co/ajax/" + encodeURIComponent(targetEmail);

  var submitBtn = form.querySelector("[data-sell-submit]");
  var submitLabel = form.querySelector("[data-sell-submit-label]");
  var subjectInput = form.querySelector("[data-sell-subject]");
  var breakdownInput = form.querySelector("[data-sell-breakdown]");
  var photoInput = form.querySelector("[data-sell-photos]");
  var photoPreviews = form.querySelector("[data-photo-previews]");

  var sentBox = form.querySelector("[data-sell-sent]");
  var sentSub = form.querySelector("[data-sell-sent-sub]");
  var sentCopy = form.querySelector("[data-sell-sent-copy]");
  var fallbackBox = form.querySelector("[data-sell-fallback]");
  var fallbackMsg = form.querySelector("[data-sell-fallback-msg]");
  var out = form.querySelector("[data-sell-output]");
  var mailtoLink = form.querySelector("[data-sell-mailto]");
  var smsLink = form.querySelector("[data-sell-sms]");

  var selectedFiles = [];
  var lastMessage = "";
  var sending = false;

  var MAX_FILES = 3;
  var MAX_BYTES = 8 * 1024 * 1024;

  /* ---------- simple box / shelf collection counter ---------- */
  var estEl = document.querySelector("[data-estimator]");
  var estCounts = { boxes: 0, cubes: 0, singles: 0 };
  var estLabels = {
    boxes: "record box(es)",
    cubes: "shelf/cube(s)",
    singles: '7"/CD box(es)'
  };
  var estMults = { boxes: 70, cubes: 65, singles: 100 };

  function updateEstimator() {
    if (!estEl) return;
    var total = 0;
    var parts = [];
    Object.keys(estCounts).forEach(function (k) {
      var n = estCounts[k];
      total += n * estMults[k];
      if (n > 0) parts.push(n + " " + estLabels[k]);
      var row = estEl.querySelector('[data-est-unit="' + k + '"]');
      if (row) {
        var val = row.querySelector("[data-est-val]");
        if (val) val.textContent = String(n);
        var dec = row.querySelector("[data-est-dec]");
        if (dec) dec.disabled = n <= 0;
      }
    });

    var totalEl = estEl.querySelector("[data-est-total]");
    var tierEl = estEl.querySelector("[data-est-tier]");
    var resetEl = estEl.querySelector("[data-est-reset]");
    var resultBox = estEl.querySelector("[data-est-result]");

    if (resetEl) resetEl.hidden = total === 0;
    if (resultBox) resultBox.classList.toggle("is-active", total > 0);

    if (total === 0) {
      if (totalEl) totalEl.textContent = "Tap + to estimate your count";
      if (tierEl) tierEl.textContent = "Automatically fills in the size on the form.";
      if (breakdownInput) breakdownInput.value = "";
      return;
    }

    var tier = total < 50 ? "Under 50 records"
      : total < 200 ? "50\u2013200 records"
      : total < 500 ? "200\u2013500 records"
      : "500+ records";

    if (form.elements.size) form.elements.size.value = tier;
    if (totalEl) totalEl.textContent = "~" + total.toLocaleString("en-GB") + " records (" + tier + ")";
    if (tierEl) {
      tierEl.textContent = total >= 150
        ? "Size selected \u2014 home visits available for collections this size."
        : "Size selected on the form.";
    }
    if (breakdownInput) {
      breakdownInput.value = "~" + total + " records (" + parts.join(", ") + ")";
    }
  }

  if (estEl) {
    estEl.addEventListener("click", function (e) {
      var reset = e.target.closest("[data-est-reset]");
      if (reset) {
        Object.keys(estCounts).forEach(function (k) { estCounts[k] = 0; });
        updateEstimator();
        return;
      }
      var btn = e.target.closest("[data-est-inc], [data-est-dec]");
      if (!btn) return;
      var row = btn.closest("[data-est-unit]");
      if (!row) return;
      var unit = row.getAttribute("data-est-unit");
      var delta = btn.hasAttribute("data-est-inc") ? 1 : -1;
      estCounts[unit] = Math.max(0, Math.min(99, (estCounts[unit] || 0) + delta));
      updateEstimator();
    });
    updateEstimator();
  }

  /* ---------- optional spine / box photos ---------- */
  function formatBytes(b) {
    if (b < 1024 * 1024) return Math.round(b / 1024) + " KB";
    return (b / (1024 * 1024)).toFixed(1) + " MB";
  }

  function renderPhotoPreviews() {
    if (!photoPreviews) return;
    if (!selectedFiles.length) {
      photoPreviews.innerHTML = "";
      photoPreviews.hidden = true;
      return;
    }
    photoPreviews.hidden = false;
    photoPreviews.innerHTML = "";
    selectedFiles.forEach(function (file, i) {
      var item = document.createElement("div");
      item.className = "photo-chip";
      var thumb = document.createElement("img");
      thumb.alt = "";
      if (window.URL && URL.createObjectURL) {
        var u = URL.createObjectURL(file);
        thumb.src = u;
        thumb.onload = function () { try { URL.revokeObjectURL(u); } catch (e) {} };
      }
      var meta = document.createElement("span");
      meta.className = "photo-chip__meta";
      meta.textContent = file.name + " (" + formatBytes(file.size) + ")";
      var rm = document.createElement("button");
      rm.type = "button";
      rm.className = "photo-chip__rm";
      rm.setAttribute("aria-label", "Remove " + file.name);
      rm.textContent = "\u00D7";
      rm.addEventListener("click", function () {
        selectedFiles.splice(i, 1);
        setFieldError("photos", "");
        renderPhotoPreviews();
      });
      item.appendChild(thumb);
      item.appendChild(meta);
      item.appendChild(rm);
      photoPreviews.appendChild(item);
    });
  }

  if (photoInput) {
    photoInput.addEventListener("change", function () {
      var incoming = Array.prototype.slice.call(photoInput.files || []);
      photoInput.value = "";
      if (!incoming.length) return;
      var next = selectedFiles.slice();
      var err = "";
      incoming.forEach(function (file) {
        if (next.length >= MAX_FILES) {
          err = "You can attach up to " + MAX_FILES + " photos.";
          return;
        }
        if (file.type && file.type.indexOf("image/") !== 0) {
          err = "Please choose image files (JPG, PNG or HEIC).";
          return;
        }
        next.push(file);
      });
      var totalSize = next.reduce(function (sum, f) { return sum + (f.size || 0); }, 0);
      if (totalSize > MAX_BYTES) {
        err = "Total photo size must be under 8 MB.";
      } else {
        selectedFiles = next;
      }
      setFieldError("photos", err);
      renderPhotoPreviews();
    });
  }

  /* ---------- validation & formatting ---------- */
  function setFieldError(name, msg) {
    var input = form.elements[name];
    var err = form.querySelector('[data-error="' + name + '"]');
    if (input && input.setAttribute) input.setAttribute("aria-invalid", msg ? "true" : "false");
    if (err) {
      err.textContent = msg || "";
      err.hidden = !msg;
    }
  }

  function isValidEmail(val) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(val || "").trim());
  }

  function buildSubject() {
    var f = form.elements;
    var who = f.name.value.trim() || "Website visitor";
    return "Collection notice: " + f.size.value + " (" + f.format.value + ") \u2014 " + who;
  }

  function buildMessage() {
    var f = form.elements;
    var lines = [
      "Hi Collect & Survive, I've got a record collection I'd like to sell.",
      "",
      "Name: " + f.name.value.trim(),
      "Email: " + f.email.value.trim()
    ];
    if (f.phone.value.trim()) lines.push("Phone: " + f.phone.value.trim());
    if (f.area.value.trim()) lines.push("Location: " + f.area.value.trim());
    lines.push("Size: " + f.size.value + (breakdownInput && breakdownInput.value ? " [" + breakdownInput.value + "]" : ""));
    lines.push("Mostly: " + f.format.value);
    lines.push("", f.what.value.trim());
    if (selectedFiles.length) {
      lines.push("", "Photos attached: " + selectedFiles.map(function (fl) { return fl.name; }).join(", "));
    }
    lines.push("", "Thanks!");
    return lines.join("\n");
  }

  function validate() {
    var f = form.elements;
    var nameOk = !!f.name.value.trim();
    var emailVal = f.email.value.trim();
    var emailOk = isValidEmail(emailVal);
    var whatOk = !!f.what.value.trim();

    setFieldError("name", nameOk ? "" : "Please add your name so we know who's getting in touch.");
    setFieldError("email", emailOk ? "" : (emailVal ? "That doesn't look like a valid email address." : "Add your email so we can reply to you."));
    setFieldError("what", whatOk ? "" : "Tell us a little about the records (genres, artists, rough condition).");

    if (!nameOk || !emailOk || !whatOk) {
      var firstBad = !nameOk ? f.name : (!emailOk ? f.email : f.what);
      firstBad.focus();
      if (window.CSToast) {
        window.CSToast(!nameOk ? "Add your name first." : (!emailOk ? "Add a valid email so we can reply." : "Tell us a little about the records."));
      }
      return false;
    }
    return true;
  }

  function showFallback(reason) {
    lastMessage = buildMessage();
    var subj = buildSubject();
    if (sentBox) sentBox.hidden = true;
    if (fallbackMsg) fallbackMsg.textContent = reason;
    if (out) out.textContent = lastMessage;
    if (mailtoLink) {
      mailtoLink.href = "mailto:" + targetEmail +
        "?subject=" + encodeURIComponent(subj) +
        "&body=" + encodeURIComponent(lastMessage);
    }
    if (smsLink) {
      smsLink.href = "sms:" + smsNumber + "?body=" + encodeURIComponent(lastMessage);
    }
    if (fallbackBox) {
      fallbackBox.hidden = false;
      fallbackBox.focus();
    }
  }

  function setBusy(busy) {
    sending = busy;
    if (submitBtn) submitBtn.disabled = busy;
    if (submitLabel) submitLabel.textContent = busy ? "Sending\u2026" : "Send collection notice";
  }

  form.addEventListener("input", function (e) {
    var n = e.target && e.target.name;
    if (n === "name" && e.target.value.trim()) setFieldError("name", "");
    if (n === "email" && isValidEmail(e.target.value)) setFieldError("email", "");
    if (n === "what" && e.target.value.trim()) setFieldError("what", "");
  });

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (sending) return;
    if (!validate()) return;

    var subj = buildSubject();
    if (subjectInput) subjectInput.value = subj;
    lastMessage = buildMessage();

    if (location.protocol === "file:" || !("fetch" in window)) {
      showFallback("Direct email sending works once the site is live online. Use the email button below to send straight to " + targetEmail + ".");
      return;
    }

    var f = form.elements;
    var payload = new FormData();
    payload.append("Name", f.name.value.trim());
    payload.append("email", f.email.value.trim());
    if (f.phone.value.trim()) payload.append("Phone", f.phone.value.trim());
    if (f.area.value.trim()) payload.append("Location", f.area.value.trim());
    payload.append("Collection size", f.size.value);
    if (breakdownInput && breakdownInput.value) payload.append("Box counter estimate", breakdownInput.value);
    payload.append("Mostly", f.format.value);
    payload.append("Details", f.what.value.trim());
    payload.append("_subject", subj);
    payload.append("_template", "table");
    payload.append("_captcha", "false");
    payload.append("_honey", f._honey ? f._honey.value : "");
    selectedFiles.forEach(function (file, idx) {
      payload.append(idx === 0 ? "attachment" : "attachment" + (idx + 1), file, file.name);
    });

    setBusy(true);
    if (sentBox) sentBox.hidden = true;
    if (fallbackBox) fallbackBox.hidden = true;

    var ctrl = "AbortController" in window ? new AbortController() : null;
    var timeout = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);

    fetch(ajaxEndpoint, {
      method: "POST",
      body: payload,
      headers: { Accept: "application/json" },
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(function (r) {
        clearTimeout(timeout);
        return r.json().then(function (j) { return { ok: r.ok, data: j }; }, function () { return { ok: r.ok, data: null }; });
      })
      .then(function (res) {
        setBusy(false);
        var succeeded = res.ok && res.data && (res.data.success === "true" || res.data.success === true || res.data.ok === true);
        if (succeeded) {
          if (sentSub) {
            sentSub.textContent = "Sent straight to " + targetEmail + ". We'll reply to " + f.email.value.trim() + " as soon as we can.";
          }
          if (sentCopy) sentCopy.textContent = lastMessage;
          if (sentBox) {
            sentBox.hidden = false;
            sentBox.focus();
          }
          if (window.CSToast) window.CSToast("Collection notice sent to " + targetEmail + "!");
        } else {
          var apiMsg = res.data && typeof res.data.message === "string" ? res.data.message : "";
          var reason = /activat/i.test(apiMsg)
            ? "Almost ready! FormSubmit just sent a one-time activation email to " + targetEmail + " \u2014 click the link in that email once and future notices will deliver automatically. Meanwhile, tap \"Open in email app\" below."
            : "Couldn't complete the automatic send just now \u2014 tap \"Open in email app\" below to send straight to " + targetEmail + ", or text 07766 666656.";
          showFallback(reason);
        }
      })
      .catch(function () {
        clearTimeout(timeout);
        setBusy(false);
        showFallback("Couldn't reach the email service right now \u2014 tap \"Open in email app\" below to send straight to " + targetEmail + ", or text 07766 666656.");
      });
  });

  form.addEventListener("click", function (e) {
    var copyBtn = e.target.closest("[data-sell-copy]");
    if (copyBtn) {
      var text = lastMessage || buildMessage();
      var done = function () {
        if (window.CSToast) window.CSToast("Collection notice copied to clipboard.");
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text, done); });
      } else {
        fallbackCopy(text, done);
      }
      return;
    }

    var resetBtn = e.target.closest("[data-sell-reset]");
    if (resetBtn) {
      form.reset();
      selectedFiles = [];
      lastMessage = "";
      if (breakdownInput) breakdownInput.value = "";
      Object.keys(estCounts).forEach(function (k) { estCounts[k] = 0; });
      updateEstimator();
      renderPhotoPreviews();
      if (sentBox) sentBox.hidden = true;
      if (fallbackBox) fallbackBox.hidden = true;
      setFieldError("name", "");
      setFieldError("email", "");
      setFieldError("what", "");
      setFieldError("photos", "");
      form.elements.name.focus();
    }
  });

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      done();
    } catch (e) {
      if (window.CSToast) window.CSToast("Select the summary text and copy it.");
    }
    ta.remove();
  }
})();
