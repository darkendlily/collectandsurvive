/* ==========================================================================
   Collect & Survive — "Selling a collection?" direct notice & box counter
   Sends collection notices directly to collectsurvive@icloud.com via
   FormSubmit AJAX (using literal @ in URL, JSON for text notices, FormData
   when photos are attached), with a direct standard-POST fallback if a
   browser extension blocks AJAX, plus mailto / SMS / copy fallbacks.
   ========================================================================== */
(function () {
  "use strict";
  var form = document.querySelector("[data-sell-form]");
  if (!form) return;

  var CFG = window.CS_CONFIG || {};
  var targetEmail = (CFG.collectionEmail || "collectsurvive@icloud.com").trim();
  var smsNumber = CFG.smsNumber || "+447766666656";
  var customEndpoint = (CFG.collectionEndpoint && CFG.collectionEndpoint.trim()) || "";
  /* FormSubmit expects a literal "@" in the URL path — encoding "@" as "%40" breaks routing */
  var ajaxEndpoint = customEndpoint || ("https://formsubmit.co/ajax/" + targetEmail);
  var postEndpoint = customEndpoint
    ? customEndpoint.replace("/ajax/", "/")
    : ("https://formsubmit.co/" + targetEmail);

  form.action = postEndpoint;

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

  /* Show confirmation banner when returning from a standard FormSubmit redirect (?sent=1) */
  (function checkReturnedSent() {
    if (!("URLSearchParams" in window)) return;
    var p = new URLSearchParams(location.search);
    if (p.get("sent") === "1" && sentBox) {
      if (sentSub) sentSub.textContent = "Sent straight to " + targetEmail + ". We'll reply as soon as we can.";
      if (sentCopy) sentCopy.hidden = true;
      sentBox.hidden = false;
      try {
        p.delete("sent");
        var qs = p.toString();
        history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + "#sell");
      } catch (e) {}
    }
  })();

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
          err = "Please choose image files (JPG, PNG, WEBP or HEIC).";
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

  function sendViaAjax(fields, files) {
    var ctrl = "AbortController" in window ? new AbortController() : null;
    var timeout = setTimeout(function () { if (ctrl) ctrl.abort(); }, 25000);
    var req;

    if (files && files.length) {
      var fd = new FormData();
      Object.keys(fields).forEach(function (k) { fd.append(k, fields[k]); });
      files.forEach(function (file, idx) {
        fd.append(idx === 0 ? "attachment" : "attachment" + (idx + 1), file, file.name);
      });
      req = fetch(ajaxEndpoint, {
        method: "POST",
        body: fd,
        headers: { Accept: "application/json" },
        signal: ctrl ? ctrl.signal : undefined
      });
    } else {
      req = fetch(ajaxEndpoint, {
        method: "POST",
        body: JSON.stringify(fields),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        signal: ctrl ? ctrl.signal : undefined
      });
    }

    return req.then(function (r) {
      clearTimeout(timeout);
      return r.json().then(function (j) { return { ok: r.ok, status: r.status, data: j }; }, function () { return { ok: r.ok, status: r.status, data: null }; });
    }, function (err) {
      clearTimeout(timeout);
      throw err;
    });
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
    var fields = {
      Name: f.name.value.trim(),
      email: f.email.value.trim(),
      "Collection size": f.size.value,
      Mostly: f.format.value,
      Details: f.what.value.trim(),
      _subject: subj,
      _template: "table",
      _captcha: "false",
      _honey: f._honey ? f._honey.value : ""
    };
    if (f.phone.value.trim()) fields.Phone = f.phone.value.trim();
    if (f.area.value.trim()) fields.Location = f.area.value.trim();
    if (breakdownInput && breakdownInput.value) fields["Box counter estimate"] = breakdownInput.value;

    setBusy(true);
    if (sentBox) sentBox.hidden = true;
    if (fallbackBox) fallbackBox.hidden = true;

    sendViaAjax(fields, selectedFiles)
      .then(function (res) {
        setBusy(false);
        var succeeded = res.ok && res.data && (res.data.success === "true" || res.data.success === true || res.data.ok === true);
        if (succeeded) {
          if (sentSub) {
            sentSub.textContent = "Sent straight to " + targetEmail + ". We'll reply to " + f.email.value.trim() + " as soon as we can.";
          }
          if (sentCopy) {
            sentCopy.textContent = lastMessage;
            sentCopy.hidden = false;
          }
          if (sentBox) {
            sentBox.hidden = false;
            sentBox.focus();
          }
          if (window.CSToast) window.CSToast("Collection notice sent to " + targetEmail + "!");
        } else {
          var apiMsg = res.data && typeof res.data.message === "string" ? res.data.message : "";
          var reason = /activat/i.test(apiMsg)
            ? "One-time activation needed! FormSubmit just emailed an Activate Form link to " + targetEmail + " \u2014 click that link once and all future notices will send straight through automatically."
            : (apiMsg
              ? "Email service replied: " + apiMsg + " \u2014 you can also tap \"Open in email app\" below."
              : "Couldn't complete the automatic send just now \u2014 tap \"Open in email app\" below to send straight to " + targetEmail + ", or text 07766 666656.");
          showFallback(reason);
        }
      })
      .catch(function () {
        /* If AJAX was blocked (e.g. FormSubmit multipart CORS), fall back to native HTML POST
           which bypasses CORS completely and supports file attachments cleanly. */
        if (selectedFiles.length && typeof DataTransfer !== "undefined" && photoInput) {
          try {
            var dt = new DataTransfer();
            selectedFiles.forEach(function (fl) { dt.items.add(fl); });
            photoInput.files = dt.files;
            var nextInput = form.querySelector('input[name="_next"]');
            if (!nextInput) {
              nextInput = document.createElement("input");
              nextInput.type = "hidden";
              nextInput.name = "_next";
              form.appendChild(nextInput);
            }
            nextInput.value = location.origin + location.pathname + "?sent=1#sell";
            form.submit();
            return;
          } catch (err) {}
        }
        setBusy(false);
        showFallback("Couldn't reach the email service right now (an ad-blocker or privacy shield can occasionally block it) \u2014 tap \"Open in email app\" below to send straight to " + targetEmail + ", or text 07766 666656.");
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
