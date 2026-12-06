/* Interaktivní ukázky na homepage. Jen v prohlížeči, fiktivní data, nic se neukládá ani neodesílá. */
(function () {
  "use strict";
  var ST = {
    prijato: ["Přijato", "#3B82F6"],
    diagnostika: ["Diagnostika", "#8B5CF6"],
    oprava: ["Oprava", "#F59E0B"],
    testovani: ["Testování", "#10B981"],
    pripraveno: ["Připraveno", "#06B6D4"],
    dokonceno: ["Dokončeno", "#059669"]
  };
  var FINAL = "dokonceno";
  var rm = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function replay(el, cls, ms) {
    if (rm.matches) return;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    if (ms) setTimeout(function () { el.classList.remove(cls); }, ms);
  }

  /* ---------- Hero: přehled zakázek ---------- */
  var root = document.querySelector("[data-demo-zakazky]");
  if (root) {
    var fig = root.closest("figure");
    var list = root.querySelector(".jd-list");
    var cards = Array.prototype.slice.call(list.children);
    var fBtns = root.querySelectorAll(".jd-filters button");
    var vBtns = root.querySelectorAll(".jd-view button");
    var live = root.querySelector("[data-jd-live]");
    var filter = "vse";
    var opts = Object.keys(ST).map(function (k) { return '<option value="' + k + '">' + ST[k][0] + "</option>"; }).join("");

    var prep = function () {
      cards = Array.prototype.slice.call(list.children);
      cards.forEach(function (c) { var s = c.querySelector("select"); if (s.options.length < 2) s.innerHTML = opts; s.value = c.dataset.s; });
    };

    fig.classList.add("is-live");
    prep();

    var match = function (c, f) {
      var s = c.dataset.s;
      if (f === "aktivni") return s !== FINAL;
      if (f === "dokoncene") return s === FINAL;
      if (f === "terminy") return s !== FINAL && c.hasAttribute("data-termin");
      return true;
    };
    var counts = function () {
      each(fBtns, function (b) {
        var n = String(cards.filter(function (c) { return match(c, b.dataset.f); }).length);
        var el = b.querySelector("b");
        if (el.textContent !== n) { el.textContent = n; replay(el, "bump", 500); }
      });
    };
    var apply = function (animate) {
      cards.forEach(function (c) {
        var show = match(c, filter);
        if (show && c.hidden) { c.hidden = false; if (animate) replay(c, "is-in", 360); }
        else if (!show && !c.hidden) c.hidden = true;
      });
    };
    var setStatus = function (c, s) {
      c.dataset.s = s;
      c.style.setProperty("--c", ST[s][1]);
      c.querySelector("select").value = s;
    };
    var press = function (btns, attr, val) { each(btns, function (b) { b.setAttribute("aria-pressed", String(b.dataset[attr] === val)); }); };

    list.addEventListener("change", function (e) {
      var sel = e.target;
      if (!sel || sel.tagName !== "SELECT") return;
      var c = sel.closest(".jd-card");
      setStatus(c, sel.value);
      live.textContent = "Zakázka " + sel.dataset.code + " je ve stavu " + ST[sel.value][0] + ".";
      counts();
      fig.classList.add("was-used");
      if (!match(c, filter)) {
        c.classList.add("is-out");
        setTimeout(function () { c.classList.remove("is-out"); apply(false); }, rm.matches ? 0 : 700);
      } else {
        replay(c, "is-chg", 900);
      }
    });
    each(fBtns, function (b) {
      b.addEventListener("click", function () {
        filter = b.dataset.f; press(fBtns, "f", filter); apply(true);
        fig.classList.add("was-used");
      });
    });
    each(vBtns, function (b) {
      b.addEventListener("click", function () {
        list.dataset.mode = b.dataset.view; press(vBtns, "view", b.dataset.view);
        fig.classList.add("was-used");
      });
    });
  }

  /* ---------- Průběh zakázky: SMS při změně stavu ---------- */
  var ad = document.querySelector("[data-demo-sms]");
  if (ad) {
    var btns = ad.querySelectorAll(".ad-steps button");
    var badge = ad.querySelector("[data-ad-badge]");
    var rule = ad.querySelector("[data-ad-rule]");
    var toast = ad.querySelector("[data-ad-toast]");
    var msgs = ad.querySelector("[data-ad-msgs]");
    var cur = "testovani", timer = 0;
    var SMS = "Dobrý den, zakázka SN26000124 (Apple iPhone 14 Pro) je připravená k vyzvednutí. Servis Ukázka";

    ad.classList.add("ad-invite");
    var say = function (text, kind) {
      toast.textContent = text;
      toast.className = "ad-toast" + (kind ? " " + kind : "");
      replay(toast, "is-new");
    };
    var node = function (tag, cls, text) { var n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; };
    var sms = function () {
      var empty = msgs.querySelector(".ad-empty");
      if (empty) empty.remove();
      while (msgs.children.length > 4) msgs.removeChild(msgs.firstChild);
      msgs.appendChild(node("p", "ad-time", "Nyní"));
      var ph = ad.querySelector(".ad-phone").getBoundingClientRect();
      if (ph.bottom > window.innerHeight || ph.top < 0) ad.querySelector(".ad-phone").scrollIntoView({ block: "end", behavior: rm.matches ? "auto" : "smooth" });
      var show = function () { var t = msgs.querySelector(".ad-typing"); if (t) t.remove(); msgs.appendChild(node("p", "ad-bub", SMS)); };
      if (rm.matches) { show(); return; }
      var typing = node("div", "ad-typing"); typing.setAttribute("aria-hidden", "true");
      typing.innerHTML = "<i></i><i></i><i></i>";
      msgs.appendChild(typing);
      timer = setTimeout(show, 900);
    };

    each(btns, function (b) {
      b.addEventListener("click", function () {
        var s = b.dataset.st;
        if (s === cur) return;
        cur = s;
        ad.classList.remove("ad-invite");
        each(btns, function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        badge.textContent = ST[s][0];
        badge.style.setProperty("--c", ST[s][1]);
        clearTimeout(timer);
        var t = msgs.querySelector(".ad-typing");
        if (t) { t.remove(); msgs.appendChild(node("p", "ad-bub", SMS)); }
        if (s === "pripraveno" && rule.checked) {
          say("Stav změněn na Připraveno. Pravidlo poslalo zákazníkovi SMS, že si může zařízení vyzvednout. (V ukázce se nic neodesílá.)", "ok");
          sms();
        } else if (s === "pripraveno") {
          say("Stav změněn na Připraveno. Pravidlo je vypnuté, takže zákazník žádnou zprávu nedostane.", "off");
        } else {
          say("Stav změněn na " + ST[s][0] + ". Pro tento stav není nastavené žádné pravidlo.", "");
        }
      });
    });
    rule.addEventListener("change", function () {
      say(rule.checked
        ? "Pravidlo je zapnuté: po přepnutí do stavu Připraveno odejde zákazníkovi SMS."
        : "Pravidlo je vypnuté: změna stavu žádnou zprávu neodešle.", "");
    });
  }
  /* ---------- Průběh zakázky: schválení nabídky v portálu ---------- */
  var pt = document.querySelector("[data-demo-portal]");
  if (pt) {
    var body = pt.querySelector("[data-pt-body]");
    var log = document.querySelector("[data-pt-log]");
    var orig = body.innerHTML;
    var AMOUNT = "3\u00a0490\u00a0Kč";
    var ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
    var ICON_NO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
    var now = function () {
      var d = new Date();
      return d.getDate() + ". " + (d.getMonth() + 1) + ". " + d.getFullYear() + " " + d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
    };
    var toastPt = function (t) {
      var old = pt.querySelector(".pt-toast"); if (old) old.remove();
      var n = document.createElement("div"); n.className = "pt-toast"; n.setAttribute("aria-hidden", "true"); n.textContent = t;
      pt.appendChild(n); setTimeout(function () { n.remove(); }, 2700);
    };
    var focusFirst = function () { var b = body.querySelector("button"); if (b) b.focus({ preventScroll: true }); };
    var view = function (mode) {
      if (mode === "approve") {
        body.innerHTML = '<div class="pt-confirm" role="group" aria-label="Potvrzení schválení"><p>Schválením souhlasíte s opravou za ' + AMOUNT + '.</p><div class="pt-btns"><button type="button" class="pt-btn pt-primary" data-pt="approve-ok">Potvrdit</button><button type="button" class="pt-btn pt-secondary" data-pt="back">Zpět</button></div></div>';
        focusFirst();
      } else if (mode === "reject") {
        body.innerHTML = '<div class="pt-confirm" role="group" aria-label="Zamítnutí nabídky"><p>Nabídku zamítnete a servis se vám ozve s dalším postupem.</p><div class="pt-btns"><button type="button" class="pt-btn pt-danger" data-pt="reject-ok">Potvrdit zamítnutí</button><button type="button" class="pt-btn pt-secondary" data-pt="back">Zpět</button></div></div>';
        focusFirst();
      } else if (mode === "approve-ok") {
        var t = now();
        body.innerHTML = '<div class="pt-result pt-ok" tabindex="-1">' + ICON_OK + "<div>Schváleno " + t + "</div></div>";
        toastPt("Nabídka schválena");
        log.className = "pt-log"; log.innerHTML = 'Zákazník schválil nabídku <small>· v historii zakázky</small>';
        requestAnimationFrame(function () { log.classList.add("on"); });
        body.firstChild.focus({ preventScroll: true });
      } else if (mode === "reject-ok") {
        body.innerHTML = '<div class="pt-result pt-no" tabindex="-1">' + ICON_NO + "<div>Zamítnuto " + now().replace(/ \d+:\d+$/, "") + "<small>Ozveme se vám.</small></div></div>";
        log.className = "pt-log no"; log.innerHTML = 'Zákazník nabídku zamítl <small>· v historii zakázky</small>';
        requestAnimationFrame(function () { log.classList.add("on"); });
        body.firstChild.focus({ preventScroll: true });
      } else {
        body.innerHTML = orig; focusFirst();
      }
    };
    pt.addEventListener("click", function (e) {
      var b = e.target.closest("[data-pt]");
      if (b) view(b.dataset.pt === "back" ? "" : b.dataset.pt);
    });
  }
})();
