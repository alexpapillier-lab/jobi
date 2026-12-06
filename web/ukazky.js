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
    var reset = fig.querySelector(".jd-reset");
    var init = cards.map(function (c) { return c.dataset.s; });
    var filter = "vse";
    var opts = Object.keys(ST).map(function (k) { return '<option value="' + k + '">' + ST[k][0] + "</option>"; }).join("");

    fig.classList.add("is-live");
    cards.forEach(function (c) { var s = c.querySelector("select"); s.innerHTML = opts; s.value = c.dataset.s; });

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
      reset.hidden = false;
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
        fig.classList.add("was-used"); reset.hidden = false;
      });
    });
    each(vBtns, function (b) {
      b.addEventListener("click", function () {
        list.dataset.mode = b.dataset.view; press(vBtns, "view", b.dataset.view);
        fig.classList.add("was-used"); reset.hidden = false;
      });
    });
    reset.addEventListener("click", function () {
      cards.forEach(function (c, i) { setStatus(c, init[i]); });
      filter = "vse"; press(fBtns, "f", "vse");
      list.dataset.mode = "karty"; press(vBtns, "view", "karty");
      counts(); apply(false); list.scrollTop = 0;
      reset.hidden = true; fig.classList.remove("was-used");
      live.textContent = "Ukázka je obnovená do výchozího stavu.";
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
})();
