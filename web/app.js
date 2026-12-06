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

  /* ---- 6. Výřezy, které se nevejdou a posouvají se do strany ----
     Oblast, kterou jde posouvat, musí jít ovládat i klávesnicí: dostane fokus
     a popisek z popisku obrázku. Jen dokud se opravdu posouvá. */
  var posuvne = doc.querySelectorAll(".break, .break-v");
  if (posuvne.length) {
    var oznac = function () {
      posuvne.forEach(function (el) {
        var posouva = el.scrollWidth > el.clientWidth + 1;
        if (posouva && !el.hasAttribute("tabindex")) {
          var fig = el.closest("figure");
          var popis = fig && fig.querySelector("figcaption");
          el.setAttribute("tabindex", "0");
          el.setAttribute("role", "region");
          el.setAttribute("aria-label", "Posuvný výřez" + (popis ? ": " + popis.textContent.replace(/\s+/g, " ").trim().replace(/^obr\.\s*\d+\s*–\s*/, "").split(/[.:(]/)[0].trim() : ""));
        } else if (!posouva && el.getAttribute("role") === "region") {
          el.removeAttribute("tabindex");
          el.removeAttribute("role");
          el.removeAttribute("aria-label");
        }
      });
    };
    window.addEventListener("load", oznac);
    window.addEventListener("resize", oznac);
    doc.querySelectorAll(".spec details").forEach(function (d) { d.addEventListener("toggle", oznac); });
    oznac();
  }

  /* ---- 7. Formulář konzultace ----
     Web nemá vlastní odesílání pošty. Formulář proto po kontrole složí zprávu
     a otevře ji v poštovním programu návštěvníka (mailto:); odešle ji on sám.
     Bez JavaScriptu funguje totéž přes action="mailto:" s enctype text/plain.
     Žádná data se nikam jinam neposílají a nic se neměří. */
  var form = doc.getElementById("konzultace-form");
  if (form) {
    var stav = form.querySelector(".f-status");
    var pole = [
      { el: form.querySelector("#k-jmeno"), min: 2 },
      { el: form.querySelector("#k-kontakt"), min: 5 },
      { el: form.querySelector("#k-text"), min: 10 }
    ];
    var hp = form.querySelector("#k-web");
    pole.forEach(function (p) {
      if (!p.el) return;
      p.el.addEventListener("input", function () {
        if (p.el.getAttribute("aria-invalid") === "true" && p.el.value.trim().length >= p.min) {
          p.el.removeAttribute("aria-invalid");
          var chyba = doc.getElementById(p.el.id + "-err");
          if (chyba) chyba.hidden = true;
        }
      });
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var prvni = null;
      pole.forEach(function (p) {
        if (!p.el) return;
        var spatne = p.el.value.trim().length < p.min;
        var chyba = doc.getElementById(p.el.id + "-err");
        if (spatne) { p.el.setAttribute("aria-invalid", "true"); if (!prvni) prvni = p.el; }
        else p.el.removeAttribute("aria-invalid");
        if (chyba) chyba.hidden = !spatne;
      });
      if (prvni) {
        stav.textContent = "Zkontrolujte prosím zvýrazněná pole.";
        prvni.focus();
        return;
      }
      // Vyplněná past na roboty: tvářit se jako úspěch, nic neotevírat.
      if (hp && hp.value) { stav.textContent = "Děkujeme."; return; }
      var hodnota = function (id) { var x = form.querySelector(id); return x ? x.value.trim().slice(0, 2000) : ""; };
      var servis = hodnota("#k-servis");
      var telo = [
        hodnota("#k-text"),
        "",
        "Jméno: " + hodnota("#k-jmeno"),
        "Kontakt: " + hodnota("#k-kontakt"),
        servis ? "Servis: " + servis : ""
      ].filter(function (r, i) { return r !== "" || i === 1; }).join("\n");
      var adresa = "mailto:info@appjobi.com?subject=" + encodeURIComponent("Úprava Jobi na míru") + "&body=" + encodeURIComponent(telo);
      stav.textContent = "Otevírá se váš poštovní program s předvyplněnou zprávou. Pokud se neotevřel, napište nám přímo na info@appjobi.com.";
      window.location.href = adresa;
    });
  }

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
