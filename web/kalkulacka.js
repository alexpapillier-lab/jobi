/* Kalkulačka předplatného jobi (appjobi.com, sekce #doplnky).
 *
 * Ceny a pravidla jsou STEJNÁ jako v aplikaci (src/lib/cenik.ts) a v databázi
 * (jobi_predplatne_cena). Blok CENIK níž musí odpovídat src/lib/cenik.ts –
 * hlídá to src/lib/cenik.test.ts, který blok přečte a spočítá s ním stejné
 * scénáře jako aplikace.
 */
(function (koren) {
  "use strict";

  /* CENIK:START */
  var CENIK = {
    "tarify": [
      { "kod": "starter", "nazev": "Starter", "proKoho": "Pro samostatné techniky", "cena": 590, "uzivatelu": 1, "pobocekVCene": 1, "smsVCene": 0, "pobockyNavic": false },
      { "kod": "business", "nazev": "Business", "proKoho": "Pro servisní týmy", "cena": 1490, "uzivatelu": null, "pobocekVCene": 1, "smsVCene": 300, "pobockyNavic": true },
      { "kod": "enterprise", "nazev": "Enterprise", "proKoho": "Pro servisní sítě a pokročilé integrace", "cena": 2490, "uzivatelu": null, "pobocekVCene": 2, "smsVCene": 600, "pobockyNavic": true }
    ],
    "doplnky": [
      { "kod": "web", "nazev": "Jobi Web", "cena": 199, "dokoupitK": ["starter"], "vCene": ["business", "enterprise"] },
      { "kod": "ucetni", "nazev": "Účetní integrace", "cena": 199, "dokoupitK": ["starter"], "vCene": ["business", "enterprise"] },
      { "kod": "api", "nazev": "API a webhooky", "cena": 490, "dokoupitK": ["business"], "vCene": ["enterprise"] }
    ],
    "cenaPobocky": 490,
    "cenaSmsBalicku": 249,
    "smsVBalicku": 100,
    "slevaRocniPct": 15
  };
  /* CENIK:END */

  function tarif(kod) {
    for (var i = 0; i < CENIK.tarify.length; i++) if (CENIK.tarify[i].kod === kod) return CENIK.tarify[i];
    return null;
  }
  function doplnek(kod) {
    for (var i = 0; i < CENIK.doplnky.length; i++) if (CENIK.doplnky[i].kod === kod) return CENIK.doplnky[i];
    return null;
  }
  function cele(n) { n = Math.floor(Number(n) || 0); return n > 0 ? n : 0; }

  /** Stejně jako cenaMesicne() a cenaRocni() v aplikaci. */
  function spocitej(v) {
    var t = tarif(v.tarif);
    if (!t) return null;
    var polozky = [{ nazev: "Tarif " + t.nazev, cena: t.cena }];
    var pob = t.pobockyNavic ? cele(v.pobocky) : 0;
    if (pob) polozky.push({ nazev: pob + "× další pobočka", cena: CENIK.cenaPobocky * pob });
    var sms = cele(v.sms);
    if (sms) polozky.push({ nazev: (sms * CENIK.smsVBalicku) + " SMS segmentů navíc", cena: CENIK.cenaSmsBalicku * sms });
    var zvolene = v.doplnky || [];
    var vCene = [];
    for (var i = 0; i < CENIK.doplnky.length; i++) {
      var d = CENIK.doplnky[i];
      if (d.vCene.indexOf(t.kod) !== -1) { vCene.push(d.nazev); continue; }
      // Doplněk se účtuje jen k tarifu, ke kterému se dokupuje – nikdy dvakrát.
      if (zvolene.indexOf(d.kod) !== -1 && d.dokoupitK.indexOf(t.kod) !== -1) polozky.push({ nazev: d.nazev, cena: d.cena });
    }
    var mesicne = 0;
    for (var j = 0; j < polozky.length; j++) mesicne += polozky[j].cena;
    var rocne = Math.round((mesicne * 12 * (100 - CENIK.slevaRocniPct)) / 100);
    return { polozky: polozky, vCene: vCene, mesicne: mesicne, rocne: rocne, uspora: mesicne * 12 - rocne, sms: t.smsVCene + sms * CENIK.smsVBalicku, pobocek: t.pobocekVCene + pob };
  }

  /** Vyšší tarif, který vyjde stejně nebo levněji (stejně jako doporuceniTarifu() v aplikaci). */
  function doporuceni(v) {
    var t = tarif(v.tarif);
    if (!t) return null;
    var ted = spocitej(v).mesicne;
    var smsPotreba = t.smsVCene + cele(v.sms) * CENIK.smsVBalicku;
    var pobPotreba = t.pobocekVCene + (t.pobockyNavic ? cele(v.pobocky) : 0);
    var nejlepsi = null;
    for (var i = 0; i < CENIK.tarify.length; i++) {
      var x = CENIK.tarify[i];
      if (x.cena <= t.cena) continue;
      var potrebne = [], lzeKoupit = true;
      (v.doplnky || []).forEach(function (k) {
        var d = doplnek(k);
        if (!d || d.dokoupitK.indexOf(t.kod) === -1) return; // u současného tarifu se neúčtuje
        if (d.vCene.indexOf(x.kod) !== -1) return;
        if (d.dokoupitK.indexOf(x.kod) === -1) lzeKoupit = false;
        potrebne.push(k);
      });
      if (!lzeKoupit) continue;
      var r = spocitej({
        tarif: x.kod,
        sms: Math.max(0, Math.ceil((smsPotreba - x.smsVCene) / CENIK.smsVBalicku)),
        pobocky: Math.max(0, pobPotreba - x.pobocekVCene),
        doplnky: potrebne
      });
      if (r.mesicne <= ted && (!nejlepsi || r.mesicne < nejlepsi.mesicne)) nejlepsi = { tarif: x, mesicne: r.mesicne, ted: ted };
    }
    return nejlepsi;
  }

  koren.JobiKalkulacka = { CENIK: CENIK, spocitej: spocitej, doporuceni: doporuceni };

  // ── Rozhraní na webu ────────────────────────────────────────────────────
  if (typeof document === "undefined") return;
  // Pevná mezera, aby se částka nezalomila uprostřed.
  function kc(n) { return Math.round(n).toLocaleString("cs-CZ").replace(/\s/g, "\u00a0") + "\u00a0Kč"; }
  function sklon(n, a, b, c) { return n === 1 ? a : n > 1 && n < 5 ? b : c; }
  function nazvy(kody) { return kody.map(function (k) { return tarif(k).nazev; }).join(" nebo "); }

  function start() {
    var form = document.getElementById("kalkulacka");
    if (!form) return;
    var $ = function (s) { return form.querySelector(s); };
    // Doplňky, které si návštěvník sám vybral. Pamatují se i přes přepnutí na tarif,
    // kde se nedají koupit, ale do ceny jdou jen tam, kde se k tarifu dokupují.
    var zvolene = {};

    function vyber() {
      var t = $('input[name="k-tarif"]:checked');
      var o = $('input[name="k-obdobi"]:checked');
      var kod = t ? t.value : "starter";
      var d = [];
      CENIK.doplnky.forEach(function (x) { if (zvolene[x.kod] && x.dokoupitK.indexOf(kod) !== -1) d.push(x.kod); });
      return { tarif: kod, rocne: o ? o.value === "rocne" : false, doplnky: d, pobocky: $("#k-pobocky").value, sms: $("#k-sms").value };
    }

    function omez(input) {
      var max = Number(input.max) || 0;
      var v = Math.min(max, cele(input.value));
      if (String(v) !== input.value) input.value = v;
      return v;
    }

    function prekresli() {
      var v = vyber();
      var t = tarif(v.tarif);
      var rocne = v.rocne;

      // Karty tarifů: cena podle zvoleného období.
      form.querySelectorAll(".calc-tarif").forEach(function (l) {
        var x = tarif(l.querySelector("input").value);
        l.querySelector("[data-pro]").textContent = x.proKoho;
        l.querySelector("[data-cena]").innerHTML = rocne
          ? kc(spocitej({ tarif: x.kod }).rocne) + " <small>/ rok</small>"
          : kc(x.cena) + " <small>/ měs.</small>";
      });

      // Karty doplňků: v ceně = zaškrtnuté a zamčené, nedostupné = zamčené s vysvětlením.
      form.querySelectorAll(".calc-dop").forEach(function (l) {
        var c = l.querySelector("input");
        var d = doplnek(c.value);
        var vCene = d.vCene.indexOf(t.kod) !== -1;
        var lze = d.dokoupitK.indexOf(t.kod) !== -1;
        var k = vCene ? "vcene" : lze ? "volitelne" : "nedostupne";
        l.setAttribute("data-k", k);
        c.disabled = !lze;
        c.checked = vCene || (lze && !!zvolene[d.kod]);
        l.querySelector("[data-cena]").innerHTML = "+" + kc(d.cena) + " <small>/ měs.</small>";
        var dalsi = CENIK.tarify.filter(function (x) { return d.vCene.indexOf(x.kod) !== -1; }).map(function (x) { return x.kod; });
        l.querySelector("[data-stav]").textContent = k === "vcene" ? "Zahrnuto v tarifu"
          : k === "nedostupne" ? "K tarifu " + t.nazev + " nelze. Dokoupíte k tarifu " + nazvy(d.dokoupitK) + (dalsi.length ? ", v tarifu " + nazvy(dalsi) + " je v ceně." : ".")
          : "";
      });

      // Počty.
      var pob = $("#k-pobocky"), sms = $("#k-sms");
      pob.disabled = !t.pobockyNavic;
      if (!t.pobockyNavic) pob.value = 0;
      omez(pob); omez(sms);
      form.querySelectorAll(".calc-pocet").forEach(function (box) {
        var i = box.querySelector("input");
        var n = cele(i.value);
        box.classList.toggle("is-off", i.disabled);
        box.querySelector('[data-krok="-1"]').disabled = i.disabled || n <= 0;
        box.querySelector('[data-krok="1"]').disabled = i.disabled || n >= Number(i.max);
      });
      $("#kp-pobocky").textContent = t.pobockyNavic
        ? kc(CENIK.cenaPobocky) + " / měs. za každou · v tarifu " + t.pobocekVCene + " " + sklon(t.pobocekVCene, "pobočka", "pobočky", "poboček")
        : "Další pobočky jen od tarifu " + nazvy(CENIK.tarify.filter(function (x) { return x.pobockyNavic; }).map(function (x) { return x.kod; }));
      $("#kp-sms").textContent = kc(CENIK.cenaSmsBalicku) + " / měs. za " + CENIK.smsVBalicku + " segmentů · v tarifu " + t.smsVCene;

      // Souhrn.
      var r = spocitej(v);
      var html = "";
      r.polozky.forEach(function (p) { html += "<li><span>" + p.nazev + "</span><span>" + kc(p.cena) + "</span></li>"; });
      if (r.vCene.length) html += '<li class="ci-incl"><span>V ceně tarifu: ' + r.vCene.join(", ") + "</span><span>0 Kč</span></li>";
      $("[data-polozky]").innerHTML = html;
      $("[data-suma]").innerHTML = rocne ? kc(r.rocne) + " <small>/ rok</small>" : kc(r.mesicne) + " <small>/ měsíc</small>";
      $("[data-mes]").textContent = rocne
        ? "Vychází na " + kc(r.rocne / 12) + " měsíčně, místo " + kc(r.mesicne) + "."
        : "Ročně zaplatíte " + kc(r.rocne) + " místo " + kc(r.mesicne * 12) + ".";
      $("[data-uspora]").textContent = (rocne ? "Ušetříte " : "Při roční platbě ušetříte ") + kc(r.uspora) + " ročně";
      var limity = [
        ["Uživatelé", t.uzivatelu ? String(t.uzivatelu) : "neomezeně"],
        ["Pobočky", String(r.pobocek)],
        ["SMS měsíčně", r.sms.toLocaleString("cs-CZ").replace(/\s/g, "\u00a0")]
      ];
      $("[data-limity]").innerHTML = limity.map(function (x) { return "<div><dt>" + x[0] + "</dt><dd>" + x[1] + "</dd></div>"; }).join("");
      var dop = doporuceni(v), tip = $("[data-tip]");
      tip.hidden = !dop;
      if (dop) tip.innerHTML = "Tip: tarif " + dop.tarif.nazev + " se stejnými službami vyjde na " + kc(dop.mesicne) + " měsíčně místo " + kc(dop.ted) + " a&nbsp;má navíc víc funkcí.";
      var celkem = rocne ? kc(r.rocne) + " / rok" : kc(r.mesicne) + " / měsíc";
      $("[data-lista-cena]").textContent = celkem;
      $("[data-hlaseni]").textContent = "Celkem " + celkem + ", tarif " + t.nazev + ".";
    }

    form.addEventListener("change", function (e) {
      var c = e.target;
      if (c.name === "k-doplnek" && !c.disabled) zvolene[c.value] = c.checked;
      prekresli();
    });
    form.addEventListener("input", function (e) { if (e.target.type === "number") prekresli(); });
    form.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-krok]") : null;
      if (!b || b.disabled) return;
      var i = b.closest(".calc-pocet").querySelector("input");
      i.value = Math.max(0, Math.min(Number(i.max), cele(i.value) + Number(b.getAttribute("data-krok"))));
      prekresli();
      // Když se tlačítko na kraji rozsahu zamkne, fokus zůstane na poli.
      if (b.disabled) i.focus();
    });
    prekresli();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);
