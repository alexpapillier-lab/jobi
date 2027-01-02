/* jobi – veřejný web.
   Stránka funguje i bez tohoto skriptu: menu a rozbalovací řádky jsou <details>,
   přepínač měsíční/roční ceny řeší CSS (:has) a počet servisů je skrytý
   atributem hidden. Skript jen doplňuje drobnosti a zálohy pro starší
   prohlížeče. Stejný soubor načítají i starší podstránky (blok na konci). */
(function () {
  "use strict";

  var doc = document;
  /* Anglická verze webu (/en/) má <html lang="en">; texty, které skript sám
     vypisuje, se pak berou z anglického slovníku. */
  var en = (doc.documentElement.getAttribute("lang") || "").slice(0, 2) === "en";
  var T = en ? {
    posuvny: "Scrollable area",
    jmeno: "Name: ", kontakt: "Contact: ", servis: "Shop: ",
    predmet: "Question about jobi",
    otevrit: "Open the message in your own mail app",
    nebo: ", or write directly to info@appjobi.com.",
    odesilam: "Sending…", odeslat: "Send",
    zkontrolujte: "Please check the highlighted fields.",
    diky: "Thank you.",
    posta: "Your mail app is opening with the message filled in. If it didn't open, write to us directly at info@appjobi.com.",
    odesilamZpravu: "Sending your message…",
    odeslano: "Thank you, your message has been sent. We'll reply to the contact you gave.",
    neplatne: "Please check the form and try again.",
    mnoho: "Too many messages have arrived at once.",
    selhalo: "Your message couldn't be sent.",
    sit: "Your message couldn't be sent, the connection failed."
  } : {
    posuvny: "Posuvný výřez",
    jmeno: "Jméno: ", kontakt: "Kontakt: ", servis: "Servis: ",
    predmet: "Úprava jobi na míru",
    otevrit: "Otevřít zprávu ve vlastní poště",
    nebo: ", nebo napište přímo na info@appjobi.com.",
    odesilam: "Odesílám…", odeslat: "Odeslat zprávu",
    zkontrolujte: "Zkontrolujte prosím zvýrazněná pole.",
    diky: "Děkujeme.",
    posta: "Otevírá se váš poštovní program s předvyplněnou zprávou. Pokud se neotevřel, napište nám přímo na info@appjobi.com.",
    odesilamZpravu: "Odesílám zprávu…",
    odeslano: "Děkujeme, zpráva odešla. Odpovíme na kontakt, který jste uvedli.",
    neplatne: null,
    mnoho: "Zpráv teď přišlo příliš mnoho najednou.",
    selhalo: "Zprávu se nepodařilo odeslat.",
    sit: "Zprávu se nepodařilo odeslat, spojení selhalo."
  };

  /* ---- 0. Nabídka anglické verze ----
     Kdo nemá v prohlížeči češtinu ani slovenštinu, uvidí na české stránce
     jednou nabídku anglické verze. Nikdo se nepřesměrovává: Čech na cizím
     počítači i vyhledávač dostanou vždy stránku, na kterou přišli. Volba
     (i ta z odkazu English / Česky) se pamatuje a web se znovu neptá. */
  var KLIC_JAZYKA = "jobi-web-jazyk";
  var ulozJazyk = function (j) { try { localStorage.setItem(KLIC_JAZYKA, j); } catch (e) { /* bez úložiště se jen zeptá příště */ } };
  var volbaJazyka = function () { try { return localStorage.getItem(KLIC_JAZYKA); } catch (e) { return null; } };
  var odkazEn = doc.querySelector('a[hreflang="en"][lang="en"]');
  doc.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[hreflang][lang]");
    if (a && a.getAttribute("hreflang") === a.getAttribute("lang")) ulozJazyk(a.getAttribute("lang"));
  });
  var jazyky = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""]);
  var rozumiCesky = jazyky.some(function (j) { return /^(cs|sk)\b/i.test(j); });
  if (!en && odkazEn && jazyky[0] && !rozumiCesky && !volbaJazyka()) {
    var nabidka = doc.createElement("div");
    nabidka.className = "nabidka-en";
    nabidka.lang = "en";
    nabidka.setAttribute("role", "region");
    nabidka.setAttribute("aria-label", "Language");
    var veta = doc.createElement("p");
    veta.textContent = "View this site in English?";
    var ano = doc.createElement("a");
    ano.href = odkazEn.getAttribute("href");
    ano.hreflang = "en";
    ano.lang = "en";
    ano.textContent = "View in English";
    var ne = doc.createElement("button");
    ne.type = "button";
    ne.textContent = "Stay in Czech";
    ne.addEventListener("click", function () { ulozJazyk("cs"); nabidka.remove(); });
    nabidka.append(veta, ano, ne);
    var hlavicka = doc.getElementById("hlavicka");
    if (hlavicka) hlavicka.parentNode.insertBefore(nabidka, hlavicka);
  }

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

  /* ---- 4. „jobi aktuálně používá X servisů“ ----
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
      dd.textContent = malo ? "aktuálně používají jobi" : "aktuálně používá jobi";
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
          el.setAttribute("aria-label", T.posuvny + (popis ? ": " + popis.textContent.replace(/\s+/g, " ").trim().replace(/^obr\.\s*\d+\s*–\s*/, "").split(/[.:(]/)[0].trim() : ""));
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
     S JavaScriptem se zpráva po kontrole polí odešle na edge funkci kontakt-web
     (data-endpoint formuláře), která ji pošle e-mailem na info@appjobi.com.
     Když odeslání selže (výpadek, limit, síť), nabídne se záloha: stejná
     zpráva předvyplněná v poštovním programu návštěvníka (mailto:).
     Bez JavaScriptu funguje rovnou action="mailto:" s enctype text/plain.
     Nic se neměří, údaje jdou jen do toho jednoho e-mailu. */
  var form = doc.getElementById("konzultace-form");
  if (form) {
    var stav = form.querySelector(".f-status");
    var tlacitko = form.querySelector('button[type="submit"]');
    var endpoint = form.getAttribute("data-endpoint");
    var pole = [
      { el: form.querySelector("#k-jmeno"), min: 2 },
      { el: form.querySelector("#k-kontakt"), min: 5 },
      { el: form.querySelector("#k-text"), min: 10 }
    ];
    var hp = form.querySelector("#k-web");
    // Formulář může mít vlastní předmět (data-predmet), např. zájem o anglickou verzi.
    // Ten jde i do těla zprávy, aby byl vidět v e-mailu z edge funkce.
    var predmet = form.getAttribute("data-predmet") || T.predmet;
    var odesilam = false;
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
    var hodnota = function (id) { var x = form.querySelector(id); return x ? x.value.trim().slice(0, 2000) : ""; };
    var mailtoZpravy = function () {
      var servis = hodnota("#k-servis");
      var telo = [
        hodnota("#k-text"),
        "",
        T.jmeno + hodnota("#k-jmeno"),
        T.kontakt + hodnota("#k-kontakt"),
        servis ? T.servis + servis : ""
      ].filter(function (r, i) { return r !== "" || i === 1; }).join("\n");
      return "mailto:info@appjobi.com?subject=" + encodeURIComponent(predmet) + "&body=" + encodeURIComponent(telo);
    };
    var hlaseni = function (text) { stav.textContent = text; };
    // Chyba odeslání: text + odkaz na zálohu přes poštovní program (zpráva se neztratí).
    var hlaseniChyby = function (text) {
      stav.textContent = text + " ";
      var a = doc.createElement("a");
      a.className = "link";
      a.href = mailtoZpravy();
      a.textContent = T.otevrit;
      stav.appendChild(a);
      stav.appendChild(doc.createTextNode(T.nebo));
    };
    var nastavOdesilani = function (ano) {
      odesilam = ano;
      if (!tlacitko) return;
      tlacitko.disabled = ano;
      tlacitko.textContent = ano ? T.odesilam : T.odeslat;
    };
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (odesilam) return;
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
        hlaseni(T.zkontrolujte);
        prvni.focus();
        return;
      }
      // Vyplněná past na roboty: tvářit se jako úspěch, nic neodesílat.
      if (hp && hp.value) { hlaseni(T.diky); return; }
      // Starý prohlížeč bez fetch: rovnou záloha přes poštovní program.
      if (!endpoint || !window.fetch) {
        hlaseni(T.posta);
        window.location.href = mailtoZpravy();
        return;
      }
      nastavOdesilani(true);
      hlaseni(T.odesilamZpravu);
      var ovladac = window.AbortController ? new AbortController() : null;
      var casovac = ovladac ? setTimeout(function () { ovladac.abort(); }, 15000) : null;
      fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jmeno: hodnota("#k-jmeno"),
          kontakt: hodnota("#k-kontakt"),
          servis: hodnota("#k-servis"),
          text: form.hasAttribute("data-predmet") ? "[" + predmet + "]\n\n" + hodnota("#k-text") : hodnota("#k-text"),
          web: hp ? hp.value : ""
        }),
        signal: ovladac ? ovladac.signal : undefined,
        credentials: "omit",
        referrerPolicy: "no-referrer"
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) { return { ok: r.ok, status: r.status, data: data }; });
      }).then(function (v) {
        if (casovac) clearTimeout(casovac);
        nastavOdesilani(false);
        if (v.ok && v.data && v.data.ok) {
          form.reset();
          hlaseni(T.odeslano);
          return;
        }
        // Server vrací chyby česky; anglická stránka ukáže vlastní obecnou hlášku.
        if (v.status === 400 && v.data && v.data.error) { hlaseni(T.neplatne || v.data.error); return; }
        if (v.status === 429) { hlaseniChyby(T.mnoho); return; }
        hlaseniChyby(T.selhalo);
      }, function () {
        if (casovac) clearTimeout(casovac);
        nastavOdesilani(false);
        hlaseniChyby(T.sit);
      });
    });
  }

  /* ---- Odložené snímky: <img data-src> a <source data-srcset> ----
     Načtou se, až se k nim čtenář posune (200 px předem). Samotné
     loading="lazy" nestačí: Chrome stahuje líné obrázky až ~1 250 px pod
     viditelnou částí, takže se na úvodu načetly i bez posunu. Bez
     IntersectionObserveru se načtou hned, bez JavaScriptu je ukáže <noscript>. */
  var odlozene = doc.querySelectorAll("img[data-src]");
  if (odlozene.length) {
    var nacti = function (img) {
      var obal = img.parentNode;
      if (obal && obal.tagName === "PICTURE") {
        obal.querySelectorAll("source[data-srcset]").forEach(function (s) {
          s.setAttribute("srcset", s.getAttribute("data-srcset"));
          s.removeAttribute("data-srcset");
        });
      }
      img.setAttribute("src", img.getAttribute("data-src"));
      img.removeAttribute("data-src");
    };
    if ("IntersectionObserver" in window) {
      var hlidac = new IntersectionObserver(function (zaznamy) {
        zaznamy.forEach(function (z) {
          if (!z.isIntersecting) return;
          hlidac.unobserve(z.target);
          nacti(z.target);
        });
      }, { rootMargin: "200px 0px" });
      odlozene.forEach(function (img) { hlidac.observe(img); });
    } else {
      odlozene.forEach(nacti);
    }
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
