/**
 * Vložitelné widgety Jobi na web servisu: ceník (public-embed, /v1/embed.js)
 * a formulář objednávky (public-order-form, /v1/order-form.js).
 *
 * Skripty jsou obyčejný ES5 JavaScript bez závislostí. Vykreslují do
 * <div id="jobi-cenik"> a <div id="jobi-objednavka">, třídy mají prefix
 * jobi-c / jobi-o, aby se nebily se styly webu. Světlý/tmavý vzhled se pozná
 * podle barev stránky (ne podle systému návštěvníka), rozvržení podle šířky
 * místa, kam je widget vložený (container queries). Písmo je systémové
 * bezpatkové. Barva tlačítek: CSS proměnná --jobi-akcent na webu >
 * atribut data-akcent > nastavení formuláře v Jobi > výchozí.
 *
 * Napojení: tlačítko Objednat v ceníku pošle událost `jobi:objednat`
 * { model_id, repair_id } formuláři na stejné stránce; s atributem
 * data-formular="/adresa" otevře formulář jinde s #jobi-objednat=<model>,<oprava>.
 *
 * Zdroj JS je v String.raw – zpětná lomítka se tak nespotřebují (viz #150).
 * Uvnitř nesmí být zpětný apostrof ani dolar se složenou závorkou.
 * Testy: src/lib/embedy.test.ts, e2e/embedy.spec.ts.
 */

const PRODUKCE = "https://ijtvcgolsdsrquqbvjrz.supabase.co";

/** Adresy, na které se widgety ptají. Ceník na produkci přes api.appjobi.com (cache Workeru). */
export function adresyEmbedu(supabaseUrl: string): { katalogVerejny: string; katalog: string; formular: string } {
  const funkce = `${supabaseUrl.replace(/\/+$/, "")}/functions/v1`;
  return {
    katalogVerejny: supabaseUrl.startsWith(PRODUKCE) ? "https://api.appjobi.com/v1/catalog" : `${funkce}/public-catalog`,
    katalog: `${funkce}/public-catalog`,
    formular: `${funkce}/public-order-form`,
  };
}

const CSS_CENIK = String.raw`.jobi-c{--jobi-c-akcent:#0e7c86;--jobi-c-na-akcentu:#fff;--jobi-c-ram:rgba(128,128,128,.32);--jobi-c-tlum:inherit;--jobi-c-plocha:rgba(128,128,128,.05);--jobi-c-pole:#fff;color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:16px;font-weight:400;font-style:normal;color:inherit;line-height:1.45;display:grid;gap:14px;max-width:860px;text-align:left;container-type:inline-size}
.jobi-c.jobi-c--tmavy{--jobi-c-pole:rgba(255,255,255,.06);color-scheme:dark}
@supports (color:color-mix(in srgb,red,blue)){.jobi-c{--jobi-c-ram:color-mix(in srgb,currentColor 20%,transparent);--jobi-c-tlum:color-mix(in srgb,currentColor 66%,transparent);--jobi-c-plocha:color-mix(in srgb,currentColor 4%,transparent)}.jobi-c.jobi-c--tmavy{--jobi-c-pole:color-mix(in srgb,currentColor 6%,transparent)}}
.jobi-c *,.jobi-c *::before,.jobi-c *::after{box-sizing:border-box}
.jobi-c [hidden]{display:none!important}
.jobi-c .jobi-c__stav{margin:0;color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__hledat{display:flex;align-items:center;gap:10px;margin:0;padding:0 14px;border:1px solid var(--jobi-c-ram);border-radius:12px;background:var(--jobi-c-pole);color:var(--jobi-c-tlum);transition:border-color .15s,box-shadow .15s}
.jobi-c .jobi-c__hledat:focus-within{border-color:var(--jobi-c-akcent);box-shadow:0 0 0 3px rgba(14,124,134,.2)}
.jobi-c .jobi-c__vstup{flex:1;min-width:0;width:auto;height:auto;margin:0;padding:12px 0;border:0;border-radius:0;background:transparent;box-shadow:none;outline:none;color:inherit;font:inherit;font-size:max(16px,1em);-webkit-appearance:none;appearance:none}
.jobi-c .jobi-c__vstup::placeholder{color:var(--jobi-c-tlum);opacity:1}
.jobi-c .jobi-c__drobky{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0;font-size:.9em}
.jobi-c .jobi-c__drobek{margin:0;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:var(--jobi-c-akcent);font:inherit;font-weight:600;cursor:pointer;text-decoration:none;text-transform:none;letter-spacing:normal;box-shadow:none;width:auto;height:auto}
.jobi-c .jobi-c__drobek:hover{background:var(--jobi-c-plocha);text-decoration:underline}
.jobi-c .jobi-c__oddelovac{color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__obsah{display:grid;gap:12px}
.jobi-c .jobi-c__nadpis{margin:0;padding:0;font-size:1.15em;font-weight:700;line-height:1.3;outline:none;color:inherit;text-transform:none;letter-spacing:normal}
.jobi-c .jobi-c__mrizka{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.jobi-c .jobi-c__znacka{margin:6px 0 -4px;font-size:.8em;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__mrizka--kategorie{grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
.jobi-c .jobi-c__model{display:grid;gap:2px;align-content:start;width:auto;height:auto;min-height:64px;margin:0;padding:12px 14px;border:1px solid var(--jobi-c-ram);border-radius:12px;background:var(--jobi-c-plocha);color:inherit;font:inherit;text-align:left;text-transform:none;letter-spacing:normal;box-shadow:none;cursor:pointer;transition:border-color .15s,transform .15s}
.jobi-c .jobi-c__model:hover{border-color:var(--jobi-c-akcent)}
.jobi-c .jobi-c__model:active{transform:scale(.98)}
.jobi-c .jobi-c__model--kat{min-height:72px}
.jobi-c .jobi-c__model--kat .jobi-c__model-nazev{font-size:1.05em}
.jobi-c .jobi-c__model-kat{font-size:.78em;color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__model-nazev{font-weight:600}
.jobi-c .jobi-c__model-od{font-size:.85em;color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__opravy{display:grid;gap:0;margin:0;padding:0;list-style:none;border:1px solid var(--jobi-c-ram);border-radius:14px;overflow:hidden}
.jobi-c .jobi-c__oprava{display:grid;grid-template-columns:1fr;gap:10px;margin:0;padding:14px 16px;border-top:1px solid var(--jobi-c-ram);list-style:none}
.jobi-c .jobi-c__oprava:first-child{border-top:0}
.jobi-c .jobi-c__oprava-nazev{font-weight:600}
.jobi-c .jobi-c__oprava-popis{margin:4px 0 0;font-size:.88em;color:var(--jobi-c-tlum)}
.jobi-c .jobi-c__oprava-popis--zkraceny{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.jobi-c .jobi-c__vice{text-transform:none;letter-spacing:normal;box-shadow:none;width:auto;height:auto;margin:2px 0 0;padding:0;border:0;background:none;color:var(--jobi-c-akcent);font:inherit;font-size:.85em;cursor:pointer}
.jobi-c .jobi-c__oprava-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
.jobi-c .jobi-c__cas{font-size:.85em;color:var(--jobi-c-tlum);white-space:nowrap}
.jobi-c .jobi-c__cas::before{content:"";display:inline-block;width:.8em;height:.8em;margin-right:5px;vertical-align:-1px;border:1.5px solid currentColor;border-radius:50%;opacity:.8}
.jobi-c .jobi-c__cena{margin-left:auto;font-weight:700;font-size:1.05em;white-space:nowrap}
.jobi-c .jobi-c__objednat{width:auto;height:auto;margin:0;padding:8px 16px;border:0;border-radius:10px;background:var(--jobi-c-akcent);color:var(--jobi-c-na-akcentu);font:inherit;font-size:.9em;font-weight:700;text-transform:none;letter-spacing:normal;box-shadow:none;cursor:pointer;white-space:nowrap;transition:opacity .15s}
.jobi-c .jobi-c__objednat:hover{opacity:.88}
.jobi-c button:focus-visible{outline:2px solid var(--jobi-c-akcent);outline-offset:2px}
.jobi-c .jobi-c__pata{margin:4px 0 0;font-size:.8em;color:var(--jobi-c-tlum)}
@container (min-width:560px){.jobi-c .jobi-c__oprava{grid-template-columns:1fr auto;align-items:center;gap:16px}.jobi-c .jobi-c__oprava-meta{flex-wrap:nowrap;justify-content:flex-end}.jobi-c .jobi-c__cena{min-width:90px;text-align:right}}
@media (prefers-reduced-motion:reduce){.jobi-c *{transition:none!important}}
@supports (color:color-mix(in srgb,red,blue)){.jobi-c .jobi-c__hledat:focus-within{box-shadow:0 0 0 3px color-mix(in srgb,var(--jobi-c-akcent) 25%,transparent)}}
`;

const JS_CENIK = String.raw`  var host = document.getElementById("jobi-cenik");
  if (!host || host.getAttribute("data-jobi-hotovo")) { return; }
  host.setAttribute("data-jobi-hotovo", "1");
  if (!SLUG) { host.textContent = "Chybí parametr service v adrese skriptu."; return; }

  function el(tag, trida, text) {
    var e = document.createElement(tag);
    if (trida) { e.className = trida; }
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
  }
  function rgb(s) {
    if (!s || s.indexOf("rgb") !== 0) { return null; }
    var c = s.replace(/[^0-9.,]/g, "").split(",").map(Number);
    return c.length >= 3 ? c : null;
  }
  function jas(c) { return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; }
  // Světlý/tmavý web podle skutečných barev stránky, ne podle systému návštěvníka:
  // světlé písmo = tmavý web. Když je písmo šedé, rozhodne první neprůhledné pozadí.
  function tmavyWeb(e) {
    var t = rgb(getComputedStyle(e).color);
    if (t && jas(t) > 0.62) { return true; }
    if (t && jas(t) < 0.38) { return false; }
    for (var x = e; x && x.nodeType === 1; x = x.parentElement) {
      var b = rgb(getComputedStyle(x).backgroundColor);
      if (b && (b.length < 4 || b[3] > 0.5)) { return jas(b) < 0.5; }
    }
    return false;
  }
  // Barva tlačítek: proměnná --jobi-akcent z CSS webu > data-akcent > výchozí.
  function nastavAkcent(koren, zadany) {
    var zWebu = getComputedStyle(host).getPropertyValue("--jobi-akcent").trim();
    var akcent = zWebu || zadany || "#0e7c86";
    var zkouska = el("span");
    zkouska.style.color = akcent;
    host.appendChild(zkouska);
    var c = rgb(getComputedStyle(zkouska).color);
    host.removeChild(zkouska);
    if (!c) { return; }
    koren.style.setProperty("--jobi-c-akcent", akcent);
    koren.style.setProperty("--jobi-c-na-akcentu", jas(c) > 0.6 ? "#111" : "#fff");
  }
  var kc = new Intl.NumberFormat("cs-CZ");
  function cena(o) { return kc.format(o.price_incl_vat) + " Kč"; }
  function bezDiakritiky(s) { return (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }

  if (!document.getElementById("jobi-cenik-styl")) {
    var styl = el("style");
    styl.id = "jobi-cenik-styl";
    styl.textContent = CSS;
    document.head.appendChild(styl);
  }
  var koren = el("div", "jobi-c");
  if (tmavyWeb(host)) { koren.className += " jobi-c--tmavy"; }
  nastavAkcent(koren, host.getAttribute("data-akcent"));
  host.textContent = "";
  host.appendChild(koren);
  var nacitani = el("p", "jobi-c__stav", "Načítám ceník…");
  koren.appendChild(nacitani);

  fetch(URL_KATALOG + "?service=" + encodeURIComponent(SLUG))
    .then(function (r) {
      if (!r.ok) { throw new Error(r.status === 404 ? "Ceník teď není k dispozici." : "Ceník se nepodařilo načíst."); }
      return r.json();
    })
    .then(function (data) { koren.removeChild(nacitani); vykresli(data); })
    .catch(function (e) { nacitani.textContent = (e && e.message) || "Ceník se nepodařilo načíst."; });

  function vykresli(data) {
    var OBECNE = "_obecne";
    var znacky = {}, kategorie = {}, modely = {};
    (data.brands || []).forEach(function (b) { znacky[b.id] = b; });
    (data.categories || []).forEach(function (k) { kategorie[k.id] = { k: k, modely: [] }; });

    // Opravy podle modelu (oprava pro víc modelů je u každého z nich),
    // seřazené podle vlastního pořadí u modelu, jinak podle ceníku.
    var opravy = {};
    (data.repairs || []).forEach(function (o, i) {
      var ids = o.model_ids && o.model_ids.length ? o.model_ids : [OBECNE];
      ids.forEach(function (id) { (opravy[id] = opravy[id] || []).push({ o: o, i: i }); });
    });
    Object.keys(opravy).forEach(function (id) {
      opravy[id] = opravy[id].sort(function (a, b) {
        var pa = a.o.model_order && a.o.model_order[id] !== undefined ? a.o.model_order[id] : 1e9;
        var pb = b.o.model_order && b.o.model_order[id] !== undefined ? b.o.model_order[id] : 1e9;
        return pa - pb || a.i - b.i;
      }).map(function (x) { return x.o; });
    });

    var seznamModelu = [];
    (data.models || []).forEach(function (m) {
      var kat = kategorie[m.category_id];
      if (!kat || !opravy[m.id]) { return; }
      var znacka = znacky[kat.k.brand_id];
      var od = Math.min.apply(null, opravy[m.id].map(function (o) { return o.price_incl_vat; }));
      var zaznam = { m: m, kat: kat.k, znacka: znacka ? znacka.name : "", od: od };
      zaznam.hledat = bezDiakritiky([zaznam.znacka, kat.k.name, m.name].join(" "));
      modely[m.id] = zaznam;
      kat.modely.push(zaznam);
      seznamModelu.push(zaznam);
    });
    var seznamKategorii = (data.categories || []).map(function (k) { return kategorie[k.id]; }).filter(function (k) { return k.modely.length; });
    var viceZnacek = seznamKategorii.some(function (k) { return k.k.brand_id !== seznamKategorii[0].k.brand_id; });
    function nazevKategorie(k) {
      var z = znacky[k.brand_id];
      return viceZnacek && z && bezDiakritiky(k.name).indexOf(bezDiakritiky(z.name)) !== 0 ? z.name + " " + k.name : k.name;
    }

    if (!seznamModelu.length && !opravy[OBECNE]) { koren.appendChild(el("p", "jobi-c__stav", "Ceník je zatím prázdný.")); return; }

    // Hledání
    var hledani = el("label", "jobi-c__hledat");
    hledani.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    var vstup = el("input", "jobi-c__vstup");
    vstup.type = "search";
    var nejvetsi = seznamKategorii.slice().sort(function (a, b) { return b.modely.length - a.modely.length; })[0];
    vstup.placeholder = "Najděte svůj model" + (nejvetsi ? ", např. " + nejvetsi.modely[Math.floor(nejvetsi.modely.length / 2)].m.name : "");
    vstup.setAttribute("aria-label", "Hledat model zařízení");
    vstup.autocomplete = "off";
    hledani.appendChild(vstup);
    if (seznamModelu.length > 6) { koren.appendChild(hledani); }

    var drobky = el("nav", "jobi-c__drobky");
    drobky.setAttribute("aria-label", "Kde v ceníku jste");
    koren.appendChild(drobky);
    var obsah = el("div", "jobi-c__obsah");
    koren.appendChild(obsah);

    var pata = el("p", "jobi-c__pata");
    var vat = data.vat || {};
    pata.textContent = vat.payer ? "Ceny jsou uvedené včetně " + vat.rate + " % DPH." : "Ceny jsou konečné.";
    pata.textContent += " Přesnou cenu potvrdíme po prohlídce zařízení.";
    koren.appendChild(pata);

    var stav = { kat: null, model: null, q: "" };
    if (seznamKategorii.length === 1 && !opravy[OBECNE]) { stav.kat = seznamKategorii[0].k.id; }
    if (seznamModelu.length === 1 && !opravy[OBECNE]) { stav.model = seznamModelu[0].m.id; }

    function tlacitko(trida, text, akce) {
      var b = el("button", trida, text);
      b.type = "button";
      b.addEventListener("click", akce);
      return b;
    }
    function jdi(kat, model) {
      stav.kat = kat; stav.model = model; stav.q = ""; vstup.value = "";
      prekresli(true);
    }
    function nadpis(text) {
      var h = el("div", "jobi-c__nadpis", text);
      h.setAttribute("role", "heading");
      h.setAttribute("aria-level", "3");
      h.tabIndex = -1;
      return h;
    }
    function dlazdiceModelu(z, sKategorii) {
      var b = tlacitko("jobi-c__model", "", function () { jdi(z.kat.id, z.m.id); });
      if (sKategorii) { b.appendChild(el("span", "jobi-c__model-kat", nazevKategorie(z.kat))); }
      b.appendChild(el("span", "jobi-c__model-nazev", z.m.name));
      b.appendChild(el("span", "jobi-c__model-od", "od " + kc.format(z.od) + " Kč"));
      return b;
    }

    function prekresli(fokus) {
      obsah.textContent = "";
      drobky.textContent = "";
      var cesta = [];
      if (seznamKategorii.length > 1 || opravy[OBECNE]) { cesta.push(["Ceník", function () { jdi(null, null); }]); }
      if (stav.kat && kategorie[stav.kat] && (stav.model || seznamModelu.length > 1)) { cesta.push([nazevKategorie(kategorie[stav.kat].k), function () { jdi(stav.kat, null); }]); }
      var h;

      if (stav.q) {
        var q = bezDiakritiky(stav.q).split(" ").filter(Boolean);
        var nalezene = seznamModelu.filter(function (z) { return q.every(function (s) { return z.hledat.indexOf(s) !== -1; }); });
        h = nadpis(nalezene.length ? "Nalezené modely" : "Žádný model neodpovídá");
        obsah.appendChild(h);
        if (!nalezene.length) { obsah.appendChild(el("p", "jobi-c__stav", "Zkuste jiný název, nebo nám zavolejte – poradíme.")); }
        var mrizka = el("div", "jobi-c__mrizka");
        nalezene.slice(0, 60).forEach(function (z) { mrizka.appendChild(dlazdiceModelu(z, true)); });
        obsah.appendChild(mrizka);
        if (nalezene.length > 60) { obsah.appendChild(el("p", "jobi-c__stav", "…a dalších " + (nalezene.length - 60) + ". Upřesněte hledání.")); }
      } else if (stav.model) {
        var z = stav.model === OBECNE ? null : modely[stav.model];
        h = nadpis(z ? z.m.name : "Ostatní služby");
        obsah.appendChild(h);
        var seznam = el("div", "jobi-c__opravy");
        seznam.setAttribute("role", "list");
        opravy[stav.model].forEach(function (o) { seznam.appendChild(radekOpravy(o, stav.model)); });
        obsah.appendChild(seznam);
      } else if (stav.kat && kategorie[stav.kat]) {
        h = nadpis(nazevKategorie(kategorie[stav.kat].k) + " – vyberte model");
        obsah.appendChild(h);
        var mr = el("div", "jobi-c__mrizka");
        kategorie[stav.kat].modely.forEach(function (z2) { mr.appendChild(dlazdiceModelu(z2, false)); });
        obsah.appendChild(mr);
      } else {
        h = nadpis("Co potřebujete opravit?");
        obsah.appendChild(h);
        var dl = null, posledniZnacka = null;
        seznamKategorii.forEach(function (k) {
          if (!dl || (viceZnacek && k.k.brand_id !== posledniZnacka)) {
            if (viceZnacek) { obsah.appendChild(el("div", "jobi-c__znacka", (znacky[k.k.brand_id] || {}).name || "Ostatní")); }
            dl = el("div", "jobi-c__mrizka jobi-c__mrizka--kategorie");
            obsah.appendChild(dl);
            posledniZnacka = k.k.brand_id;
          }
          var b = tlacitko("jobi-c__model jobi-c__model--kat", "", function () { jdi(k.k.id, k.modely.length === 1 ? k.modely[0].m.id : null); });
          b.appendChild(el("span", "jobi-c__model-nazev", k.k.name));
          b.appendChild(el("span", "jobi-c__model-od", k.modely.length === 1 ? "1 model" : k.modely.length + (k.modely.length < 5 ? " modely" : " modelů")));
          dl.appendChild(b);
        });
        if (opravy[OBECNE]) {
          if (!dl || viceZnacek) { dl = el("div", "jobi-c__mrizka jobi-c__mrizka--kategorie"); obsah.appendChild(dl); }
          var ob = tlacitko("jobi-c__model jobi-c__model--kat", "", function () { jdi(null, OBECNE); });
          ob.appendChild(el("span", "jobi-c__model-nazev", "Ostatní služby"));
          ob.appendChild(el("span", "jobi-c__model-od", opravy[OBECNE].length + (opravy[OBECNE].length === 1 ? " položka" : opravy[OBECNE].length < 5 ? " položky" : " položek")));
          dl.appendChild(ob);
        }
      }

      if (cesta.length && (stav.kat || stav.model || stav.q)) {
        cesta.forEach(function (c, i) {
          if (i) { drobky.appendChild(el("span", "jobi-c__oddelovac", "›")); }
          drobky.appendChild(tlacitko("jobi-c__drobek", c[0], c[1]));
        });
        drobky.hidden = false;
      } else { drobky.hidden = true; }
      if (fokus && h) { h.focus({ preventScroll: true }); if (koren.getBoundingClientRect().top < 0) { koren.scrollIntoView({ block: "start" }); } }
    }

    function formularNaStrance() { return document.getElementById("jobi-objednavka"); }
    function radekOpravy(o, modelId) {
      var li = el("div", "jobi-c__oprava");
      li.setAttribute("role", "listitem");
      var text = el("div", "jobi-c__oprava-text");
      text.appendChild(el("div", "jobi-c__oprava-nazev", o.name));
      if (o.details) {
        var popis = el("p", "jobi-c__oprava-popis", o.details);
        text.appendChild(popis);
        if (o.details.length > 140) {
          popis.className += " jobi-c__oprava-popis--zkraceny";
          var vice = tlacitko("jobi-c__vice", "Zobrazit víc", function () {
            var zkr = popis.className.indexOf("--zkraceny") !== -1;
            popis.className = "jobi-c__oprava-popis" + (zkr ? "" : " jobi-c__oprava-popis--zkraceny");
            vice.textContent = zkr ? "Zobrazit méně" : "Zobrazit víc";
            vice.setAttribute("aria-expanded", zkr ? "true" : "false");
          });
          vice.setAttribute("aria-expanded", "false");
          text.appendChild(vice);
        }
      }
      li.appendChild(text);
      var meta = el("div", "jobi-c__oprava-meta");
      if (o.estimated_time_label) { meta.appendChild(el("span", "jobi-c__cas", o.estimated_time_label)); }
      meta.appendChild(el("span", "jobi-c__cena", cena(o)));
      var adresa = host.getAttribute("data-formular");
      if (formularNaStrance() || adresa) {
        var obj = tlacitko("jobi-c__objednat", "Objednat", function () {
          var vyber = { model_id: modelId === OBECNE ? "" : modelId, repair_id: o.id };
          var f = formularNaStrance();
          if (f) {
            window.__jobiObjednat = vyber;
            document.dispatchEvent(new CustomEvent("jobi:objednat", { detail: vyber }));
            f.scrollIntoView({ behavior: "smooth", block: "start" });
          } else {
            location.href = adresa + "#jobi-objednat=" + vyber.model_id + "," + vyber.repair_id;
          }
        });
        obj.setAttribute("aria-label", "Objednat: " + o.name + (modely[modelId] ? ", " + modely[modelId].m.name : ""));
        meta.appendChild(obj);
      }
      li.appendChild(meta);
      return li;
    }

    var casovac;
    vstup.addEventListener("input", function () {
      clearTimeout(casovac);
      casovac = setTimeout(function () { stav.q = vstup.value.trim(); prekresli(false); }, 120);
    });
    prekresli(false);
  }
`;

const CSS_FORMULAR = String.raw`.jobi-o{--jobi-o-akcent:#0e7c86;--jobi-o-na-akcentu:#fff;--jobi-o-ram:rgba(128,128,128,.4);--jobi-o-tlum:inherit;--jobi-o-plocha:rgba(128,128,128,.05);--jobi-o-pole:#fff;--jobi-o-chyba:#c62828;color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:16px;font-weight:400;font-style:normal;color:inherit;line-height:1.45;max-width:640px;text-align:left;container-type:inline-size}
.jobi-o.jobi-o--tmavy{--jobi-o-pole:rgba(255,255,255,.07);--jobi-o-chyba:#ff8a80;color-scheme:dark}
@supports (color:color-mix(in srgb,red,blue)){.jobi-o{--jobi-o-ram:color-mix(in srgb,currentColor 26%,transparent);--jobi-o-tlum:color-mix(in srgb,currentColor 68%,transparent);--jobi-o-plocha:color-mix(in srgb,currentColor 3.5%,transparent)}.jobi-o.jobi-o--tmavy{--jobi-o-pole:color-mix(in srgb,currentColor 7%,transparent)}}
.jobi-o *,.jobi-o *::before,.jobi-o *::after{box-sizing:border-box}
.jobi-o [hidden]{display:none!important}
.jobi-o .jobi-o__stav{margin:0;color:var(--jobi-o-tlum)}
.jobi-o .jobi-o__form{display:grid;gap:14px;margin:0;padding:0}
.jobi-o .jobi-o__uvod{margin:0;color:var(--jobi-o-tlum);line-height:1.55}
.jobi-o .jobi-o__sekce{display:grid;gap:14px;min-width:0;margin:0;padding:16px 14px;border:1px solid var(--jobi-o-ram);border-radius:16px;background:var(--jobi-o-plocha)}
.jobi-o .jobi-o__legenda{display:flex;align-items:center;gap:10px;float:left;width:100%;margin:0;padding:0;font-weight:700;font-size:1.02em;line-height:1.3;color:inherit}
.jobi-o .jobi-o__legenda+*{clear:both}
.jobi-o .jobi-o__cislo{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--jobi-o-akcent);color:var(--jobi-o-na-akcentu);font-size:.78em;font-weight:700;flex:0 0 auto}
.jobi-o .jobi-o__radek{display:grid;gap:14px;grid-template-columns:1fr}
.jobi-o .jobi-o__pole{display:grid;gap:6px;min-width:0;margin:0}
.jobi-o .jobi-o__popisek{display:block;margin:0;font-size:.92em;font-weight:600;color:inherit}
.jobi-o .jobi-o__povinne{color:var(--jobi-o-akcent)}
.jobi-o .jobi-o__nepovinne{font-weight:400;color:var(--jobi-o-tlum)}
.jobi-o .jobi-o__vstup{display:block;width:100%;max-width:none;height:auto;min-height:46px;margin:0;padding:11px 13px;border:1px solid var(--jobi-o-ram);border-radius:10px;background:var(--jobi-o-pole);box-shadow:none;color:inherit;font:inherit;font-size:max(16px,1em);line-height:1.35;text-transform:none;letter-spacing:normal;-webkit-appearance:none;appearance:none;transition:border-color .15s,box-shadow .15s}
.jobi-o textarea.jobi-o__vstup{min-height:88px;resize:vertical}
.jobi-o .jobi-o__vstup--select{padding-right:38px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 19px) 50%,calc(100% - 14px) 50%;background-size:5px 5px;background-repeat:no-repeat;cursor:pointer}
.jobi-o .jobi-o__vstup::placeholder{color:var(--jobi-o-tlum);opacity:.8}
.jobi-o .jobi-o__vstup:hover{border-color:var(--jobi-o-tlum)}
.jobi-o .jobi-o__vstup:focus{outline:none;border-color:var(--jobi-o-akcent);box-shadow:0 0 0 3px rgba(14,124,134,.22)}
.jobi-o .jobi-o__vstup[aria-invalid=true]{border-color:var(--jobi-o-chyba)}
.jobi-o .jobi-o__napoveda{margin:0;font-size:.84em;color:var(--jobi-o-tlum);line-height:1.45}
.jobi-o .jobi-o__prijemce{margin:0 0 10px;font-size:.9em;line-height:1.45}
.jobi-o .jobi-o__chyba-pole{margin:0;font-size:.85em;font-weight:600;color:var(--jobi-o-chyba)}
.jobi-o .jobi-o__opravy{display:grid;gap:8px}
.jobi-o .jobi-o__volba{display:flex;gap:10px;align-items:flex-start;margin:0;padding:0;font-size:.94em;line-height:1.45;cursor:pointer;color:inherit;font-weight:400}
.jobi-o .jobi-o__volba input{width:18px;height:18px;min-height:0;margin:2px 0 0;padding:0;flex:0 0 auto;accent-color:var(--jobi-o-akcent);box-shadow:none;cursor:pointer}
.jobi-o .jobi-o__volba-text{flex:1;min-width:0}
.jobi-o .jobi-o__volba--hlavni{font-weight:600}
.jobi-o .jobi-o__volba--mala{font-size:.86em}
.jobi-o .jobi-o__oprava{align-items:center;padding:11px 13px;border:1px solid var(--jobi-o-ram);border-radius:10px;background:var(--jobi-o-pole);transition:border-color .15s,background .15s}
.jobi-o .jobi-o__oprava input{margin:0}
.jobi-o .jobi-o__oprava:hover{border-color:var(--jobi-o-akcent)}
.jobi-o .jobi-o__oprava:has(input:checked){border-color:var(--jobi-o-akcent);box-shadow:inset 0 0 0 1px var(--jobi-o-akcent)}
.jobi-o .jobi-o__oprava-nazev{display:block;font-weight:600}
.jobi-o .jobi-o__oprava-cas{display:block;font-size:.84em;color:var(--jobi-o-tlum)}
.jobi-o .jobi-o__oprava-cena{margin-left:auto;padding-left:8px;font-weight:700;white-space:nowrap}
.jobi-o .jobi-o__dalsi{justify-self:start;width:auto;height:auto;margin:0;padding:6px 2px;border:0;background:none;box-shadow:none;color:var(--jobi-o-akcent);font:inherit;font-size:.9em;font-weight:600;text-transform:none;letter-spacing:normal;cursor:pointer}
.jobi-o .jobi-o__dalsi:hover{text-decoration:underline}
.jobi-o .jobi-o__prepinac{display:grid;grid-template-columns:1fr 1fr;gap:0;padding:4px;border:1px solid var(--jobi-o-ram);border-radius:12px;background:var(--jobi-o-pole)}
.jobi-o .jobi-o__segment{position:relative;line-height:1.25;justify-content:center;align-items:center;padding:10px 8px;border-radius:9px;font-weight:600;text-align:center}
.jobi-o .jobi-o__segment input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.jobi-o .jobi-o__segment .jobi-o__volba-text{flex:0 1 auto}
.jobi-o .jobi-o__segment:has(input:checked){background:var(--jobi-o-akcent);color:var(--jobi-o-na-akcentu)}
.jobi-o .jobi-o__segment:has(input:focus-visible){outline:2px solid var(--jobi-o-akcent);outline-offset:2px}
.jobi-o .jobi-o__adresa{display:grid;gap:14px}
.jobi-o .jobi-o__odkaz{color:var(--jobi-o-akcent);font-weight:600;text-decoration:underline}
.jobi-o .jobi-o__sms{display:grid;gap:10px;margin-top:2px;padding-top:14px;border-top:1px solid var(--jobi-o-ram)}
.jobi-o .jobi-o__sms-nadpis{font-size:.88em;font-weight:600;color:var(--jobi-o-tlum)}
.jobi-o .jobi-o__konec{display:grid;gap:10px}
.jobi-o .jobi-o__souhrn{display:flex;align-items:baseline;gap:12px;padding:12px 16px;border-radius:12px;background:var(--jobi-o-plocha);border:1px dashed var(--jobi-o-ram);font-size:.94em}
.jobi-o .jobi-o__souhrn-co{flex:1;min-width:0}
.jobi-o .jobi-o__souhrn-cena{font-weight:700;white-space:nowrap}
.jobi-o .jobi-o__chyba{margin:0;padding:11px 14px;border-radius:10px;border:1px solid var(--jobi-o-chyba);color:var(--jobi-o-chyba);font-size:.92em;font-weight:600}
.jobi-o .jobi-o__odeslat{display:block;width:100%;height:auto;min-height:50px;margin:0;padding:14px 22px;border:0;border-radius:12px;background:var(--jobi-o-akcent);color:var(--jobi-o-na-akcentu);font:inherit;font-size:1.02em;font-weight:700;text-transform:none;letter-spacing:normal;box-shadow:none;cursor:pointer;transition:opacity .15s,transform .15s}
.jobi-o .jobi-o__odeslat:hover{opacity:.9}
.jobi-o .jobi-o__odeslat:active{transform:scale(.99)}
.jobi-o .jobi-o__odeslat:disabled{opacity:.6;cursor:progress}
.jobi-o .jobi-o__odeslat:focus-visible{outline:2px solid var(--jobi-o-akcent);outline-offset:3px}
.jobi-o .jobi-o__past{position:absolute!important;left:-9999px!important;width:1px!important;height:1px!important;opacity:0!important}
.jobi-o .jobi-o__hotovo{display:grid;justify-items:center;gap:8px;padding:32px 22px;border:1px solid var(--jobi-o-ram);border-radius:16px;background:var(--jobi-o-plocha);text-align:center;outline:none}
.jobi-o .jobi-o__hotovo-ikona{display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:var(--jobi-o-akcent);color:var(--jobi-o-na-akcentu)}
.jobi-o .jobi-o__hotovo-nadpis{margin:6px 0 0;padding:0;font-size:1.25em;font-weight:700;color:inherit}
.jobi-o .jobi-o__hotovo-cislo{margin:0;font-size:1.02em}
.jobi-o .jobi-o__hotovo-cislo strong{font-weight:700;letter-spacing:.02em}
@container (min-width:520px){.jobi-o .jobi-o__radek{grid-template-columns:1fr 1fr}.jobi-o .jobi-o__radek--psc{grid-template-columns:2fr 1fr}.jobi-o .jobi-o__sekce{padding:20px 22px}.jobi-o .jobi-o__odeslat{width:auto;justify-self:start}}
@supports (color:color-mix(in srgb,red,blue)){.jobi-o .jobi-o__vstup:focus{box-shadow:0 0 0 3px color-mix(in srgb,var(--jobi-o-akcent) 25%,transparent)}}
@media (prefers-reduced-motion:reduce){.jobi-o *{transition:none!important}}
`;

const JS_FORMULAR = String.raw`  var host = document.getElementById("jobi-objednavka");
  if (!host || host.getAttribute("data-jobi-hotovo")) { return; }
  host.setAttribute("data-jobi-hotovo", "1");

  var pocitadlo = 0;
  function el(tag, trida, text) {
    var e = document.createElement(tag);
    if (trida) { e.className = trida; }
    if (text !== undefined && text !== null) { e.textContent = text; }
    return e;
  }
  function rgb(s) {
    if (!s || s.indexOf("rgb") !== 0) { return null; }
    var c = s.replace(/[^0-9.,]/g, "").split(",").map(Number);
    return c.length >= 3 ? c : null;
  }
  function jas(c) { return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; }
  // Světlý/tmavý web podle skutečných barev stránky, ne podle systému návštěvníka.
  function tmavyWeb(e) {
    var t = rgb(getComputedStyle(e).color);
    if (t && jas(t) > 0.62) { return true; }
    if (t && jas(t) < 0.38) { return false; }
    for (var x = e; x && x.nodeType === 1; x = x.parentElement) {
      var b = rgb(getComputedStyle(x).backgroundColor);
      if (b && (b.length < 4 || b[3] > 0.5)) { return jas(b) < 0.5; }
    }
    return false;
  }
  // Barva tlačítek: proměnná --jobi-akcent z CSS webu > data-akcent > nastavení v Jobi > výchozí.
  function nastavAkcent(koren, zNastaveni) {
    var akcent = getComputedStyle(host).getPropertyValue("--jobi-akcent").trim() || host.getAttribute("data-akcent") || zNastaveni || "#0e7c86";
    var zkouska = el("span");
    zkouska.style.color = akcent;
    host.appendChild(zkouska);
    var c = rgb(getComputedStyle(zkouska).color);
    host.removeChild(zkouska);
    if (!c) { return; }
    koren.style.setProperty("--jobi-o-akcent", akcent);
    koren.style.setProperty("--jobi-o-na-akcentu", jas(c) > 0.6 ? "#111" : "#fff");
  }
  var kc = new Intl.NumberFormat("cs-CZ");

  // Pole s viditelným popiskem, nápovědou a místem pro chybu (propojené přes aria).
  function pole(popisek, typ, moznosti) {
    moznosti = moznosti || {};
    var id = "jobi-o-" + (++pocitadlo);
    var obal = el("div", "jobi-o__pole");
    var lbl = el("label", "jobi-o__popisek", popisek);
    lbl.htmlFor = id;
    if (moznosti.povinne) { var hv = el("span", "jobi-o__povinne", " *"); hv.setAttribute("aria-hidden", "true"); lbl.appendChild(hv); }
    else if (moznosti.nepovinne !== false) { lbl.appendChild(el("span", "jobi-o__nepovinne", " (nepovinné)")); }
    obal.appendChild(lbl);
    var vstup = el(typ === "textarea" || typ === "select" ? typ : "input", "jobi-o__vstup" + (typ === "select" ? " jobi-o__vstup--select" : ""));
    vstup.id = id;
    if (typ !== "textarea" && typ !== "select") { vstup.type = typ; }
    if (moznosti.placeholder) { vstup.placeholder = moznosti.placeholder; }
    if (moznosti.autocomplete) { vstup.setAttribute("autocomplete", moznosti.autocomplete); }
    if (moznosti.inputmode) { vstup.setAttribute("inputmode", moznosti.inputmode); }
    if (moznosti.max) { vstup.maxLength = moznosti.max; }
    if (moznosti.povinne) { vstup.setAttribute("aria-required", "true"); }
    obal.appendChild(vstup);
    var popis = [];
    if (moznosti.napoveda) { var n = el("p", "jobi-o__napoveda", moznosti.napoveda); n.id = id + "-n"; obal.appendChild(n); popis.push(n.id); }
    var chyba = el("p", "jobi-o__chyba-pole"); chyba.id = id + "-ch"; chyba.hidden = true; obal.appendChild(chyba);
    if (popis.length) { vstup.setAttribute("aria-describedby", popis.join(" ")); }
    return {
      obal: obal, vstup: vstup,
      chyba: function (text) {
        chyba.textContent = text || ""; chyba.hidden = !text;
        if (text) { vstup.setAttribute("aria-invalid", "true"); vstup.setAttribute("aria-describedby", popis.concat([chyba.id]).join(" ")); }
        else { vstup.removeAttribute("aria-invalid"); if (popis.length) { vstup.setAttribute("aria-describedby", popis.join(" ")); } else { vstup.removeAttribute("aria-describedby"); } }
      },
    };
  }
  function sekce(cislo, nadpis) {
    var fs = el("fieldset", "jobi-o__sekce");
    var lg = el("legend", "jobi-o__legenda");
    lg.appendChild(el("span", "jobi-o__cislo", String(cislo)));
    lg.appendChild(document.createTextNode(nadpis));
    fs.appendChild(lg);
    return fs;
  }
  function volba(typ, name, text, trida) {
    var lbl = el("label", "jobi-o__volba" + (trida ? " " + trida : ""));
    var i = el("input"); i.type = typ; i.name = name;
    lbl.appendChild(i);
    var t = el("span", "jobi-o__volba-text");
    if (typeof text === "string") { t.textContent = text; } else { t.appendChild(text); }
    lbl.appendChild(t);
    return { obal: lbl, vstup: i };
  }
  function radek(deti, trida) { var r = el("div", "jobi-o__radek" + (trida ? " " + trida : "")); deti.forEach(function (d) { r.appendChild(d); }); return r; }

  if (!document.getElementById("jobi-objednavka-styl")) {
    var styl = el("style"); styl.id = "jobi-objednavka-styl"; styl.textContent = CSS;
    document.head.appendChild(styl);
  }
  var koren = el("div", "jobi-o");
  if (tmavyWeb(host)) { koren.className += " jobi-o--tmavy"; }
  nastavAkcent(koren, null);
  host.textContent = "";
  host.appendChild(koren);
  var nacitani = el("p", "jobi-o__stav", "Načítám formulář…");
  koren.appendChild(nacitani);

  Promise.all([
    fetch(URL_FORMULAR + "?service=" + encodeURIComponent(SLUG)).then(function (r) { if (!r.ok) { throw new Error("nedostupny"); } return r.json(); }),
    fetch(URL_KATALOG + "?service=" + encodeURIComponent(SLUG)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
  ]).then(function (v) {
    koren.removeChild(nacitani);
    if (v[0].akcent) { nastavAkcent(koren, v[0].akcent); }
    vykresli(v[0], v[1]);
  }).catch(function () {
    nacitani.textContent = "Objednávka opravy teď online není dostupná. Zavolejte nám prosím.";
  });

  function vykresli(n, cenik) {
    var form = el("form", "jobi-o__form");
    form.noValidate = true;
    form.setAttribute("aria-label", "Objednávka opravy");
    if (n.uvod) { form.appendChild(el("p", "jobi-o__uvod", n.uvod)); }

    var souhrn = el("div", "jobi-o__souhrn"); souhrn.hidden = true; souhrn.setAttribute("aria-live", "polite");

    // ── 1. Zařízení a oprava ──
    var s1 = sekce(1, "Zařízení a oprava");
    var kategorie = [], modely = {}, opravyModelu = {};
    if (cenik && cenik.models && cenik.models.length) {
      var znacky = {}; (cenik.brands || []).forEach(function (b) { znacky[b.id] = b.name; });
      var poKat = {};
      (cenik.repairs || []).forEach(function (o, i) {
        (o.model_ids || []).forEach(function (id) { (opravyModelu[id] = opravyModelu[id] || []).push({ o: o, i: i }); });
      });
      Object.keys(opravyModelu).forEach(function (id) {
        opravyModelu[id] = opravyModelu[id].sort(function (a, b) {
          var pa = a.o.model_order && a.o.model_order[id] !== undefined ? a.o.model_order[id] : 1e9;
          var pb = b.o.model_order && b.o.model_order[id] !== undefined ? b.o.model_order[id] : 1e9;
          return pa - pb || a.i - b.i;
        }).map(function (x) { return x.o; });
      });
      cenik.models.forEach(function (m) { (poKat[m.category_id] = poKat[m.category_id] || []).push(m); });
      var jednaZnacka = (cenik.categories || []).every(function (k) { return k.brand_id === (cenik.categories[0] || {}).brand_id; });
      (cenik.categories || []).forEach(function (k) {
        if (!poKat[k.id]) { return; }
        var z = znacky[k.brand_id] || "";
        var nazev = !jednaZnacka && z && k.name.toLowerCase().indexOf(z.toLowerCase()) !== 0 ? z + " " + k.name : k.name;
        kategorie.push({ id: k.id, nazev: nazev, modely: poKat[k.id] });
        poKat[k.id].forEach(function (m) {
          var plny = z && m.name.toLowerCase().indexOf(z.toLowerCase()) !== 0 && m.name.toLowerCase().indexOf(k.name.toLowerCase()) !== 0 ? z + " " + m.name : m.name;
          modely[m.id] = { m: m, kat: k.id, plny: plny };
        });
      });
    }
    var JINE = "_jine";
    var typ = null, model = null;
    if (kategorie.length) {
      if (kategorie.length > 1) {
        typ = pole("Typ zařízení", "select", { nepovinne: false });
        typ.vstup.appendChild(el("option", "", "Vyberte…")).value = "";
        kategorie.forEach(function (k) { var o = el("option", "", k.nazev); o.value = k.id; typ.vstup.appendChild(o); });
        typ.vstup.appendChild(el("option", "", "Něco jiného")).value = JINE;
      }
      model = pole("Model", "select", { nepovinne: false });
      if (typ) { model.obal.hidden = true; }
      s1.appendChild(typ ? radek([typ.obal, model.obal]) : model.obal);
    }
    var zarizeni = pole(kategorie.length ? "Napište zařízení" : "Zařízení", "text", { max: 200, povinne: true, placeholder: "např. iPhone 13, notebook Lenovo T14", autocomplete: "off" });
    if (kategorie.length) { zarizeni.obal.hidden = true; }
    s1.appendChild(zarizeni.obal);

    var opravyObal = el("div", "jobi-o__pole");
    var opravyNadpis = el("div", "jobi-o__popisek", "Oprava");
    opravyNadpis.id = "jobi-o-opr-" + (++pocitadlo);
    opravyNadpis.appendChild(el("span", "jobi-o__nepovinne", " (nepovinné)"));
    var opravySeznam = el("div", "jobi-o__opravy");
    opravySeznam.setAttribute("role", "radiogroup");
    opravySeznam.setAttribute("aria-labelledby", opravyNadpis.id);
    opravyObal.appendChild(opravyNadpis);
    opravyObal.appendChild(opravySeznam);
    var opravyTip = el("p", "jobi-o__napoveda", "Po výběru modelu uvidíte opravy s cenou.");
    if (kategorie.length) { s1.appendChild(opravyTip); }
    opravyObal.hidden = true;
    s1.appendChild(opravyObal);

    var zavada = pole("Popis závady", "textarea", { max: 4000, povinne: true, placeholder: "Co se stalo a jak se závada projevuje" });
    var zavadaPovinne = zavada.obal.querySelector(".jobi-o__povinne");
    s1.appendChild(zavada.obal);
    var seriove = pole("Sériové číslo / IMEI", "text", { max: 100, autocomplete: "off", napoveda: "Najdete ho v nastavení zařízení nebo na krabici." });
    s1.appendChild(seriove.obal);
    form.appendChild(s1);

    function vybranaOprava() {
      var r = opravySeznam.querySelector("input:checked");
      return r && r.value ? r.value : "";
    }
    function naplnModely() {
      if (!model) { return; }
      var k = typ ? typ.vstup.value : (kategorie[0] && kategorie[0].id);
      model.vstup.textContent = "";
      model.vstup.appendChild(el("option", "", "Vyberte model…")).value = "";
      var kat = kategorie.filter(function (x) { return x.id === k; })[0];
      var seznam = kat ? kat.modely : [];
      if (!typ && kategorie.length > 0) { seznam = []; kategorie.forEach(function (x) { seznam = seznam.concat(x.modely); }); }
      seznam.forEach(function (m) { var o = el("option", "", m.name); o.value = m.id; model.vstup.appendChild(o); });
      model.vstup.appendChild(el("option", "", "Můj model tu není")).value = JINE;
      model.obal.hidden = typ ? !k || k === JINE : false;
    }
    function zmenaModelu() {
      var jine = (typ && typ.vstup.value === JINE) || (model && model.vstup.value === JINE);
      var vybrany = model && model.vstup.value && model.vstup.value !== JINE && !(typ && typ.vstup.value === JINE) ? model.vstup.value : "";
      if (kategorie.length) { zarizeni.obal.hidden = !jine; }
      if (jine) { zarizeni.vstup.value = ""; }
      opravySeznam.textContent = "";
      var opr = vybrany ? opravyModelu[vybrany] || [] : [];
      opr.forEach(function (o) {
        var t = document.createDocumentFragment();
        var radekText = el("span", "jobi-o__oprava-nazev", o.name);
        t.appendChild(radekText);
        if (o.estimated_time_label) { t.appendChild(el("span", "jobi-o__oprava-cas", o.estimated_time_label)); }
        var v = volba("radio", "jobi-oprava", t, "jobi-o__oprava");
        v.vstup.value = o.id;
        v.obal.appendChild(el("span", "jobi-o__oprava-cena", kc.format(o.price_incl_vat) + " Kč"));
        opravySeznam.appendChild(v.obal);
      });
      var NAHLED = 5;
      if (opr.length > NAHLED + 2) {
        var skryte = [].slice.call(opravySeznam.children, NAHLED);
        skryte.forEach(function (x) { x.hidden = true; });
        var dalsi = el("button", "jobi-o__dalsi", "Zobrazit další opravy (" + skryte.length + ")");
        dalsi.type = "button";
        dalsi.addEventListener("click", function () {
          skryte.forEach(function (x) { x.hidden = false; });
          opravySeznam.removeChild(dalsi);
          var prvni = skryte[0] && skryte[0].querySelector("input"); if (prvni) { prvni.focus(); }
        });
        opravySeznam.appendChild(dalsi);
      }
      if (opr.length) {
        var nevim = volba("radio", "jobi-oprava", "Nevím / jiná závada", "jobi-o__oprava");
        nevim.vstup.value = ""; nevim.vstup.checked = true;
        opravySeznam.appendChild(nevim.obal);
      }
      opravyObal.hidden = !opr.length;
      opravyTip.hidden = !!opr.length || jine;
      prepocitej();
    }
    function prepocitej() {
      var oid = vybranaOprava();
      if (zavadaPovinne) { zavadaPovinne.hidden = !!oid; }
      zavada.vstup.setAttribute("aria-required", oid ? "false" : "true");
      var o = null;
      (cenik && cenik.repairs || []).forEach(function (x) { if (x.id === oid) { o = x; } });
      var m = model && modely[model.vstup.value];
      souhrn.hidden = !m;
      souhrn.textContent = "";
      if (m) {
        souhrn.appendChild(el("span", "jobi-o__souhrn-co", m.plny + (o ? " · " + o.name : "")));
        if (o) { souhrn.appendChild(el("span", "jobi-o__souhrn-cena", kc.format(o.price_incl_vat) + " Kč")); }
      }
    }
    if (typ) { typ.vstup.addEventListener("change", function () { naplnModely(); zmenaModelu(); typ.chyba(""); }); }
    if (model) { model.vstup.addEventListener("change", function () { zmenaModelu(); model.chyba(""); }); }
    opravySeznam.addEventListener("change", prepocitej);
    naplnModely();

    // ── 2. Kontakt ──
    var s2 = sekce(2, "Kontakt na vás");
    var jmeno = pole("Jméno a příjmení", "text", { max: 200, povinne: true, autocomplete: "name" });
    var telefon = pole("Telefon", "tel", { max: 40, povinne: true, autocomplete: "tel", inputmode: "tel", placeholder: "+420" });
    var email = pole("E-mail", "email", { max: 200, autocomplete: "email", inputmode: "email" });
    s2.appendChild(jmeno.obal);
    s2.appendChild(radek([telefon.obal, email.obal]));
    form.appendChild(s2);

    // ── 3. Předání ──
    var s3 = sekce(3, "Jak zařízení předáte");
    var prepinac = el("div", "jobi-o__prepinac");
    prepinac.setAttribute("role", "radiogroup");
    prepinac.setAttribute("aria-label", "Způsob předání");
    var osobne = volba("radio", "jobi-predani", "Přinesu osobně", "jobi-o__segment");
    var postou = volba("radio", "jobi-predani", "Pošlu přepravcem", "jobi-o__segment");
    osobne.vstup.checked = true;
    prepinac.appendChild(osobne.obal); prepinac.appendChild(postou.obal);
    s3.appendChild(prepinac);
    var adresa = el("div", "jobi-o__adresa");
    adresa.appendChild(el("p", "jobi-o__napoveda", "Kam vám zařízení po opravě pošleme zpět."));
    var ulice = pole("Ulice a číslo", "text", { max: 200, povinne: true, autocomplete: "street-address" });
    var mesto = pole("Město", "text", { max: 120, povinne: true, autocomplete: "address-level2" });
    var psc = pole("PSČ", "text", { max: 20, autocomplete: "postal-code", inputmode: "numeric" });
    adresa.appendChild(ulice.obal);
    adresa.appendChild(radek([mesto.obal, psc.obal], "jobi-o__radek--psc"));
    adresa.hidden = true;
    s3.appendChild(adresa);
    function prepni() { adresa.hidden = !postou.vstup.checked; }
    osobne.vstup.addEventListener("change", prepni); postou.vstup.addEventListener("change", prepni);
    var pozn = pole("Poznámka pro servis", "textarea", { max: 4000, placeholder: "Např. kdy se vám hodí volat" });
    pozn.vstup.rows = 2;
    s3.appendChild(pozn.obal);
    form.appendChild(s3);

    // ── 4. Souhlas ──
    var s4 = sekce(4, "Souhlas");
    var souhlasText = "Souhlasím se zakázkovým listem a podmínkami servisu" + (n.service ? " " + n.service : "") + ".";
    var souhlasObsah = document.createDocumentFragment();
    souhlasObsah.appendChild(document.createTextNode(souhlasText));
    if (n.podminky) {
      souhlasObsah.appendChild(document.createTextNode(" "));
      var a = el("a", "jobi-o__odkaz", "Přečíst podmínky"); a.href = n.podminky; a.target = "_blank"; a.rel = "noopener";
      souhlasObsah.appendChild(a);
    }
    // Kdo zakázku přijme (víc firem v servisu – pravidla podle zařízení a
    // předání). Servis bez pravidel: server vrátí null a nic se neukáže.
    var prijemce = el("p", "jobi-o__prijemce");
    prijemce.setAttribute("data-jobi", "prijemce");
    prijemce.setAttribute("aria-live", "polite");
    prijemce.hidden = true;
    s4.appendChild(prijemce);
    var souhlas = volba("checkbox", "jobi-souhlas", souhlasObsah, "jobi-o__volba--hlavni");
    s4.appendChild(souhlas.obal);
    var souhlasChyba = el("p", "jobi-o__chyba-pole"); souhlasChyba.hidden = true; souhlasChyba.id = "jobi-o-sch-" + (++pocitadlo);
    s4.appendChild(souhlasChyba);
    s4.appendChild(el("p", "jobi-o__napoveda", "Místo podpisu uložíme čas odsouhlasení, IP adresu a prohlížeč – vytisknou se na zakázkovém listu."));

    // Souhlasy se SMS – nepovinné, nic předvyplněné. Znění = zneniSouhlasu()
    // v _shared/smsSouhlas.ts (server jiné neuloží).
    var nazevSms = (n.service || "").trim() || "servisu";
    var smsZneni = {
      servisni: "Souhlasím se zasíláním servisních SMS k mým zakázkám (stav opravy, vyzvednutí) od " + nazevSms + ".",
      recenze: "Souhlasím se zasláním SMS se žádostí o hodnocení služeb " + nazevSms + ".",
      marketing: "Souhlasím se zasíláním obchodních sdělení (nabídky, akce) formou SMS od " + nazevSms + ".",
    };
    var sms = el("div", "jobi-o__sms");
    sms.appendChild(el("div", "jobi-o__sms-nadpis", "SMS od servisu (nepovinné)"));
    var smsVolby = {};
    Object.keys(smsZneni).forEach(function (druh) {
      smsVolby[druh] = volba("checkbox", "jobi-sms-" + druh, smsZneni[druh], "jobi-o__volba--mala");
      sms.appendChild(smsVolby[druh].obal);
    });
    sms.appendChild(el("p", "jobi-o__napoveda", "Souhlas můžete kdykoli odvolat odpovědí STOP nebo u servisu."));
    s4.appendChild(sms);
    form.appendChild(s4);

    // ── Odeslání ──
    var chyba = el("div", "jobi-o__chyba"); chyba.setAttribute("role", "alert"); chyba.hidden = true;
    var tlacitko = el("button", "jobi-o__odeslat", "Odeslat objednávku"); tlacitko.type = "submit";
    var past = el("input", "jobi-o__past"); past.type = "text"; past.name = "web"; past.tabIndex = -1; past.autocomplete = "off"; past.setAttribute("aria-hidden", "true");
    var konec = el("div", "jobi-o__konec");
    konec.appendChild(souhrn); konec.appendChild(chyba); konec.appendChild(tlacitko);
    form.appendChild(konec);
    form.appendChild(past);

    var prijemceDotaz = "", prijemceCasovac = 0;
    function obnovPrijemce() {
      clearTimeout(prijemceCasovac);
      prijemceCasovac = setTimeout(function () {
        var m = model && modely[model.vstup.value];
        var dotaz = "?service=" + encodeURIComponent(SLUG) + "&firma=1"
          + "&device=" + encodeURIComponent((m ? m.plny : zarizeni.vstup.value).slice(0, 200))
          + "&model_id=" + encodeURIComponent(m ? m.m.id : "")
          + "&handoff=" + (postou.vstup.checked ? "postou" : "osobne");
        if (dotaz === prijemceDotaz) { return; }
        prijemceDotaz = dotaz;
        fetch(URL_FORMULAR + dotaz)
          .then(function (r) { return r.ok ? r.json() : {}; })
          .then(function (b) {
            if (dotaz !== prijemceDotaz) { return; }
            var f = b && b.firma;
            if (!f) { prijemce.hidden = true; prijemce.textContent = ""; return; }
            var casti = [f.nazev || "servis"];
            if (f.ico) { casti.push("IČO " + f.ico); }
            if (f.sidlo) { casti.push("sídlo " + f.sidlo); }
            prijemce.textContent = "Zakázku přijímá: " + casti.join(", ") + ".";
            prijemce.hidden = false;
          })
          .catch(function () { prijemceDotaz = ""; });
      }, 350);
    }
    form.addEventListener("change", obnovPrijemce);
    zarizeni.vstup.addEventListener("input", obnovPrijemce);

    function zkontroluj() {
      var spatne = [];
      function over(p, podminka, text) { p.chyba(podminka ? "" : text); if (!podminka) { spatne.push(p.vstup); } }
      if (typ) { over(typ, !!typ.vstup.value, "Vyberte typ zařízení, nebo zvolte „Něco jiného“."); }
      if (model && !model.obal.hidden && zarizeni.obal.hidden) { over(model, !!model.vstup.value, "Vyberte model, nebo zvolte „Můj model tu není“."); }
      if (!zarizeni.obal.hidden) { over(zarizeni, zarizeni.vstup.value.trim().length >= 2, "Napište, o jaké zařízení jde."); }
      over(zavada, !!vybranaOprava() || zavada.vstup.value.trim().length >= 2, "Popište prosím, co je potřeba opravit.");
      over(jmeno, jmeno.vstup.value.trim().length >= 2, "Vyplňte jméno.");
      over(telefon, telefon.vstup.value.replace(/[^0-9]/g, "").length >= 9, "Telefon musí mít aspoň 9 číslic.");
      var e = email.vstup.value.trim();
      over(email, !e || (e.indexOf("@") > 0 && e.indexOf(".", e.indexOf("@")) > e.indexOf("@") + 1 && e.indexOf(" ") === -1), "E-mail nevypadá platně.");
      if (postou.vstup.checked) {
        over(ulice, !!ulice.vstup.value.trim(), "Vyplňte ulici a číslo.");
        over(mesto, !!mesto.vstup.value.trim(), "Vyplňte město.");
      } else { ulice.chyba(""); mesto.chyba(""); }
      souhlasChyba.hidden = souhlas.vstup.checked;
      souhlasChyba.textContent = souhlas.vstup.checked ? "" : "Bez souhlasu s podmínkami objednávku odeslat nejde.";
      if (!souhlas.vstup.checked) { souhlas.vstup.setAttribute("aria-invalid", "true"); souhlas.vstup.setAttribute("aria-describedby", souhlasChyba.id); spatne.push(souhlas.vstup); }
      else { souhlas.vstup.removeAttribute("aria-invalid"); souhlas.vstup.removeAttribute("aria-describedby"); }
      return spatne;
    }

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      chyba.hidden = true;
      var spatne = zkontroluj();
      if (spatne.length) { spatne[0].focus(); return; }
      var m = model && modely[model.vstup.value];
      var oid = vybranaOprava();
      var o = null; (cenik && cenik.repairs || []).forEach(function (x) { if (x.id === oid) { o = x; } });
      tlacitko.disabled = true; tlacitko.textContent = "Odesílám…";
      fetch(URL_FORMULAR, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service: SLUG, name: jmeno.vstup.value, phone: telefon.vstup.value, email: email.vstup.value,
          device: m ? m.plny : zarizeni.vstup.value, serial: seriove.vstup.value,
          issue: zavada.vstup.value.trim() || (o ? o.name : ""),
          model_id: m ? m.m.id : "", repair_id: oid,
          handoff: postou.vstup.checked ? "postou" : "osobne", street: ulice.vstup.value, city: mesto.vstup.value, zip: psc.vstup.value,
          note: pozn.vstup.value, consent: souhlas.vstup.checked, consent_text: souhlasText, web: past.value,
          sms_consent: Object.keys(smsVolby).reduce(function (acc, d) { if (smsVolby[d].vstup.checked) { acc[d] = smsZneni[d]; } return acc; }, {}),
        }),
      })
        // Každý prohlížeč hlásí výpadek jinak a anglicky („Load failed“, „NetworkError…“).
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { ok: r.ok, b: b }; }); },
          function () { throw new Error("Odeslání se nezdařilo – zkontrolujte připojení a zkuste to znovu."); })
        .then(function (res) {
          if (!res.ok) { throw new Error(res.b && res.b.error ? res.b.error : "Odeslání se nezdařilo. Zkuste to prosím znovu."); }
          hotovo(res.b.number || "", postou.vstup.checked);
        })
        .catch(function (e) {
          tlacitko.disabled = false; tlacitko.textContent = "Odeslat objednávku";
          chyba.textContent = e && e.message ? e.message : "Odeslání se nezdařilo. Zkuste to prosím znovu.";
          chyba.hidden = false;
        });
    });

    function hotovo(cislo, poPoste) {
      koren.textContent = "";
      var box = el("div", "jobi-o__hotovo");
      box.setAttribute("role", "status");
      box.tabIndex = -1;
      var ikona = el("div", "jobi-o__hotovo-ikona");
      ikona.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      box.appendChild(ikona);
      box.appendChild(el("h3", "jobi-o__hotovo-nadpis", "Děkujeme, objednávku máme"));
      if (cislo) {
        var c = el("p", "jobi-o__hotovo-cislo", "Číslo objednávky: ");
        c.appendChild(el("strong", "", cislo));
        box.appendChild(c);
      }
      box.appendChild(el("p", "jobi-o__napoveda", poPoste
        ? "Ozveme se vám s dalším postupem. Číslo objednávky prosím napište i na balík."
        : "Ozveme se vám s dalším postupem. Při předání stačí nahlásit číslo objednávky."));
      koren.appendChild(box);
      box.focus({ preventScroll: true });
      if (box.getBoundingClientRect().top < 0) { box.scrollIntoView({ block: "start" }); }
    }

    koren.appendChild(form);

    // Předvyplnění z ceníku na stejné stránce (událost jobi:objednat) nebo
    // z odkazu #jobi-objednat=<model>,<oprava> z ceníku na jiné stránce.
    function predvypln(vyber) {
      if (!vyber || !model) { return; }
      var m = modely[vyber.model_id];
      if (m) {
        if (typ) { typ.vstup.value = m.kat; naplnModely(); }
        model.vstup.value = m.m.id;
        zmenaModelu();
        var r = vyber.repair_id && opravySeznam.querySelector('input[value="' + String(vyber.repair_id).replace(/[^0-9a-f-]/gi, "") + '"]');
        if (r) {
          r.checked = true; prepocitej();
          var dal = opravySeznam.querySelector(".jobi-o__dalsi");
          if (r.closest(".jobi-o__volba").hidden && dal) { dal.click(); r.checked = true; }
        }
        obnovPrijemce();
      }
      setTimeout(function () { (m ? zavada.vstup : (typ || model).vstup).focus({ preventScroll: true }); }, 350);
    }
    document.addEventListener("jobi:objednat", function (e) { predvypln(e.detail); });
    if (window.__jobiObjednat) { predvypln(window.__jobiObjednat); }
    else if (location.hash.indexOf("#jobi-objednat=") === 0) {
      var cast = location.hash.slice(15).split(",");
      predvypln({ model_id: cast[0], repair_id: cast[1] });
    }

  }
`;

/** Hodnoty jdou do skriptu přes JSON.stringify, ať se z nich nedá vylomit. */
function obal(promenne: Record<string, string>, telo: string): string {
  const deklarace = Object.entries(promenne).map(([k, v]) => `  var ${k} = ${JSON.stringify(v).replace(/</g, "\\u003c")};`).join("\n");
  return `(function () {\n  "use strict";\n${deklarace}\n${telo}})();\n`;
}

/** Skript ceníku pro <div id="jobi-cenik">. */
export function cenikSkript(slug: string, urlKatalogu: string): string {
  return obal({ SLUG: slug, URL_KATALOG: urlKatalogu, CSS: CSS_CENIK }, JS_CENIK);
}

/** Skript formuláře objednávky pro <div id="jobi-objednavka">. */
export function formularSkript(slug: string, urlFormulare: string, urlKatalogu: string): string {
  return obal({ SLUG: slug, URL_FORMULAR: urlFormulare, URL_KATALOG: urlKatalogu, CSS: CSS_FORMULAR }, JS_FORMULAR);
}
