/* Jobi – veřejný web.
   Stránka funguje i bez tohoto skriptu: menu a rozbalovací řádky jsou <details>,
   přepínač měsíční/roční ceny řeší CSS (:has) a počet servisů je skrytý
   atributem hidden. Skript jen doplňuje drobnosti a zálohy pro starší
   prohlížeče. Stejný soubor načítají i starší podstránky (blok na konci). */
(function () {
  "use strict";

  var doc = document;

  /* ---- 1. Hlavička: linka pod ní se objeví až po odjetí z vrcholu stránky ---- */
  var nav = doc.getElementById("hlavicka");
  if (nav && "IntersectionObserver" in window) {
    var zarazka = doc.createElement("div");
    zarazka.setAttribute("aria-hidden", "true");
    zarazka.style.cssText = "position:absolute;top:0;left:0;width:1px;height:8px;pointer-events:none";
    doc.body.insertBefore(zarazka, doc.body.firstChild);
    new IntersectionObserver(function (zaznamy) {
      nav.toggleAttribute("data-nahore", zaznamy[zaznamy.length - 1].isIntersecting);
    }).observe(zarazka);
  }

  /* ---- 2. Mobilní menu (<details id="menu">) ---- */
  var menu = doc.getElementById("menu");
  if (menu) {
    var menuBtn = menu.querySelector("summary");
    var zbytek = [doc.querySelector("main"), doc.getElementById("paticka")];

    // Otevřené menu překrývá stránku; obsah pod ním nemá jít procházet klávesnicí.
    menu.addEventListener("toggle", function () {
      zbytek.forEach(function (el) { if (el) el.inert = menu.open; });
    });
    doc.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menu.open) {
        menu.open = false;
        if (menuBtn) menuBtn.focus();
      }
    });
    menu.addEventListener("click", function (e) {
      if (e.target.closest && e.target.closest("a")) menu.open = false;
    });
    if (window.matchMedia) {
      var desktop = window.matchMedia("(min-width: 1001px)");
      var zavriNaDesktopu = function () { if (desktop.matches) menu.open = false; };
      if (desktop.addEventListener) desktop.addEventListener("change", zavriNaDesktopu);
      else if (desktop.addListener) desktop.addListener(zavriNaDesktopu);
    }
  }

  /* ---- 3. Ceník: měsíčně / ročně (záloha pro prohlížeče bez CSS :has) ---- */
  var cenik = doc.getElementById("cenik");
  if (cenik) {
    var nastavObdobi = function () {
      var zvolene = cenik.querySelector('input[name="obdobi"]:checked');
      if (zvolene) cenik.setAttribute("data-obdobi", zvolene.value);
    };
    cenik.querySelectorAll('input[name="obdobi"]').forEach(function (r) {
      r.addEventListener("change", nastavObdobi);
    });
    window.addEventListener("pageshow", nastavObdobi);
    nastavObdobi();
  }

  /* ---- 4. „Jobi aktuálně používá X servisů“ ----
     Číslo doplňuje majitel v /site-config.js. Bez platného celého čísla ≥ 1
     zůstává prvek skrytý. Číslo se nepočítá od nuly ani se neanimuje. */
  var nastaveni = window.JOBI_WEB || {};
  var pocet = nastaveni.POCET_SERVISU;
  var prvek = doc.querySelector("[data-pocet-servisu]");
  if (prvek && typeof pocet === "number" && isFinite(pocet) && pocet >= 1 && Math.floor(pocet) === pocet) {
    var malo = pocet >= 2 && pocet <= 4;
    var tvar = pocet === 1 ? "servis" : (malo ? "servisy" : "servisů");
    var dt = prvek.querySelector("dt");
    var dd = prvek.querySelector("dd");
    if (dt && dd) {
      var cislo = doc.createElement("span");
      cislo.className = "num";
      cislo.textContent = String(pocet).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
      dt.textContent = "";
      dt.appendChild(cislo);
      dt.appendChild(doc.createTextNode(" " + tvar));
      dd.textContent = malo ? "aktuálně používají Jobi" : "aktuálně používá Jobi";
      var kDatu = nastaveni.POCET_SERVISU_K_DATU;
      if (typeof kDatu === "string" && /^\d{1,2}\/\d{4}$/.test(kDatu)) {
        var datum = doc.createElement("span");
        datum.className = "mono";
        datum.textContent = " · k " + kDatu;
        dd.appendChild(datum);
      }
      prvek.hidden = false;
    }
  }

  /* ---- 5. Odkaz na kotvu v zavřeném řádku (např. /#integrace) ---- */
  var otevriCil = function () {
    var id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (e) { return; }
    var cil = id && doc.getElementById(id);
    if (!cil || !cil.closest) return;
    var zmena = false;
    var radek = cil.closest("details");
    while (radek) {
      if (radek !== menu && !radek.open) { radek.open = true; zmena = true; }
      radek = radek.parentElement ? radek.parentElement.closest("details") : null;
    }
    if (zmena) cil.scrollIntoView();
  };
  window.addEventListener("hashchange", otevriCil);
  otevriCil();

  /* ---- Starší podstránky (site.css): mobilní menu v původní hlavičce ----
     Zůstává do převodu podstránek na nový vzhled. */
  var header = doc.getElementById("site-header");
  var toggle = doc.getElementById("nav-toggle");
  if (header && toggle) {
    toggle.addEventListener("click", function () {
      var open = header.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Zavřít menu" : "Otevřít menu");
    });
    header.querySelectorAll(".nav-links a").forEach(function (a) {
      a.addEventListener("click", function () {
        header.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
      });
    });
  }
})();
