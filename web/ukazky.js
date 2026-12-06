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
  var SETS = {"mix":[["SN26000124","5. 12. 2026","Apple iPhone 13","phone","Jan Novák",["g","termín zítra"],"Výměna displeje, prasklé sklo.","prijato","3 490,00 Kč"],["SN26000123","5. 12. 2026","Jízdní kolo Author Grand","bike","Eva Dvořáková",["o","termín dnes"],"Seřízení přehazovačky, přeskakuje řetěz.","oprava","650,00 Kč"],["SN26000122","4. 12. 2026","Pračka Bosch Serie 4","appliance","Petr Svoboda",null,"Diagnostika závady, nevypouští vodu.","diagnostika","490,00 Kč"],["SN26000121","3. 12. 2026","Kočárek Cybex Priam","stroller","Lucie Černá",["r","po termínu · 1 d"],"Oprava skládacího mechanismu.","testovani","1 290,00 Kč"],["SN26000120","2. 12. 2026","Kávovar De'Longhi Magnifica","coffee","Tomáš Král",null,"Servis a čištění, odvápnění.","pripraveno","990,00 Kč"],["SN26000119","1. 12. 2026","Apple MacBook Air M2","pc","Martina Veselá",["f","FV2026-0042"],"Nefunguje část klávesnice.","dokonceno","4 750,00 Kč"]],"elektronika":[["SN26000124","5. 12. 2026","Apple iPhone 14 Pro","phone","Jan Novák",["g","termín zítra"],"Prasklý displej po pádu, dotyk funguje.","prijato","3 490,00 Kč"],["SN26000123","5. 12. 2026","Samsung Galaxy S23","phone","Eva Dvořáková",["o","termín dnes"],"Nenabíjí, uvolněný konektor.","oprava","1 290,00 Kč"],["SN26000122","4. 12. 2026","Lenovo ThinkPad T14","pc","Petr Svoboda",null,"Přehřívá se a vypíná při zátěži.","diagnostika","890,00 Kč"],["SN26000121","3. 12. 2026","Apple iPad Air","phone","Lucie Černá",["r","po termínu · 1 d"],"Výměna baterie, drží jen pár hodin.","testovani","2 190,00 Kč"],["SN26000120","2. 12. 2026","Xiaomi Redmi Note 13","phone","Tomáš Král",null,"Výměna zadního skla.","pripraveno","990,00 Kč"],["SN26000119","1. 12. 2026","Apple MacBook Air M2","pc","Martina Veselá",["f","FV2026-0042"],"Nefunguje část klávesnice.","dokonceno","4 750,00 Kč"]],"kola":[["SN26000124","5. 12. 2026","Elektrokolo Specialized Turbo Vado","bike","Jan Novák",["g","termín zítra"],"Motor vypíná při jízdě do kopce.","prijato","890,00 Kč"],["SN26000123","5. 12. 2026","Horské kolo Author Grand","bike","Eva Dvořáková",["o","termín dnes"],"Seřízení přehazovačky, přeskakuje řetěz.","oprava","650,00 Kč"],["SN26000122","4. 12. 2026","Silniční kolo Merida Scultura","bike","Petr Svoboda",null,"Výměna řetězu a kazety.","diagnostika","2 380,00 Kč"],["SN26000121","3. 12. 2026","Elektrokolo Crussis e-Cross","bike","Lucie Černá",["r","po termínu · 1 d"],"Baterie nedrží, test kapacity.","testovani","1 190,00 Kč"],["SN26000120","2. 12. 2026","Dětské kolo Woom 4","bike","Tomáš Král",null,"Výměna brzdových špalků a lanek.","pripraveno","540,00 Kč"],["SN26000119","1. 12. 2026","Trekové kolo Kellys Carson","bike","Martina Veselá",["f","FV2026-0042"],"Sezónní servis, centrování kol.","dokonceno","1 450,00 Kč"]],"spotrebice":[["SN26000124","5. 12. 2026","Myčka Electrolux EEM48321L","appliance","Jan Novák",["g","termín zítra"],"Neohřívá vodu.","prijato","690,00 Kč"],["SN26000123","5. 12. 2026","Lednice Samsung RB34","appliance","Eva Dvořáková",["o","termín dnes"],"Hlučný kompresor, výměna ventilátoru.","oprava","1 890,00 Kč"],["SN26000122","4. 12. 2026","Pračka Bosch Serie 4","appliance","Petr Svoboda",null,"Diagnostika závady, nevypouští vodu.","diagnostika","490,00 Kč"],["SN26000121","3. 12. 2026","Sušička Beko DS8433","appliance","Lucie Černá",["r","po termínu · 1 d"],"Výměna hnacího řemene.","testovani","1 150,00 Kč"],["SN26000120","2. 12. 2026","Trouba Whirlpool AKZ9","appliance","Tomáš Král",null,"Nefunguje horkovzdušný ventilátor.","pripraveno","1 340,00 Kč"],["SN26000119","1. 12. 2026","Robotický vysavač Roborock S8","appliance","Martina Veselá",["f","FV2026-0042"],"Výměna hlavního kartáče a filtru.","dokonceno","860,00 Kč"]],"dalsi":[["SN26000124","5. 12. 2026","Kávovar Jura E8","coffee","Jan Novák",["g","termín zítra"],"Neteče káva, ucpaný spařovač.","prijato","1 290,00 Kč"],["SN26000123","5. 12. 2026","Kočárek Cybex Priam","stroller","Eva Dvořáková",["o","termín dnes"],"Oprava skládacího mechanismu.","oprava","1 290,00 Kč"],["SN26000122","4. 12. 2026","Aku vrtačka Makita DDF485","tool","Petr Svoboda",null,"Jiskří motor, výměna uhlíků.","diagnostika","450,00 Kč"],["SN26000121","3. 12. 2026","Hodinky Seiko 5 Sports","watch","Lucie Černá",["r","po termínu · 1 d"],"Výměna baterie a těsnění.","testovani","690,00 Kč"],["SN26000120","2. 12. 2026","Kávovar De'Longhi Magnifica","coffee","Tomáš Král",null,"Servis a čištění, odvápnění.","pripraveno","990,00 Kč"],["SN26000119","1. 12. 2026","Sekačka Honda HRG 416","tool","Martina Veselá",["f","FV2026-0042"],"Servis před sezónou, broušení nože.","dokonceno","1 190,00 Kč"]]};
  var NAMES = {"mix": "Různé", "elektronika": "Elektronika", "kola": "Kola", "spotrebice": "Spotřebiče", "dalsi": "Další obory"};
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

    var oBtns = fig.querySelectorAll(".jd-obor button");
    var esc = function (t) { return String(t).replace(/[&<>"']/g, function (ch) { return "&#" + ch.charCodeAt(0) + ";"; }); };
    var cardHtml = function (o) {
      var b = o[5], st = o[7];
      return '<li class="jd-card" data-s="' + st + '"' + (b && b[0] !== "f" ? " data-termin" : "") + ' style="--c:' + ST[st][1] + '">' +
        '<div class="jd-h"><b>' + o[0] + "</b><span>" + o[1] + "</span></div>" +
        '<div class="jd-b"><i class="jd-ico" style="--i:var(--ic-' + o[3] + ')" aria-hidden="true"></i><div class="jd-who"><b>' + esc(o[2]) + "</b><span>" + esc(o[4]) +
        (b ? ' <em class="jd-t jd-t-' + b[0] + '">' + esc(b[1]) + "</em>" : "") + "</span></div></div>" +
        '<p class="jd-rep">' + esc(o[6]) + "</p>" +
        '<div class="jd-f"><label class="jd-sel"><span class="sr-only">Stav zakázky ' + o[0] + '</span><select data-code="' + o[0] + '">' + opts + "</select></label>" +
        '<span class="jd-print" aria-hidden="true"></span><span class="jd-price">' + o[8] + "</span></div></li>";
    };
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
    each(oBtns, function (b) {
      b.addEventListener("click", function () {
        var k = b.dataset.obor;
        if (b.getAttribute("aria-pressed") === "true" || !SETS[k]) return;
        press(oBtns, "obor", k);
        list.innerHTML = SETS[k].map(cardHtml).join("");
        prep(); list.scrollTop = 0;
        counts(); apply(false);
        if (!rm.matches) cards.forEach(function (c, i) { if (!c.hidden) { c.style.animationDelay = i * 40 + "ms"; replay(c, "is-in", 600); } });
        live.textContent = "Ukázka přepnuta na servis: " + NAMES[k] + ".";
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
})();
