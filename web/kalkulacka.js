/* Kalkulačka předplatného Jobi (appjobi.com, sekce #doplnky).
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
  function kc(n) { return Math.round(n).toLocaleString("cs-CZ").replace(/\s/g, " ") + " Kč"; }

  function start() {
    var form = document.getElementById("kalkulacka");
    if (!form) return;
    var vystup = form.querySelector("[data-vystup]");

    function vyber() {
      var t = form.querySelector('input[name="k-tarif"]:checked');
      var o = form.querySelector('input[name="k-obdobi"]:checked');
      var d = [];
      form.querySelectorAll('input[name="k-doplnek"]:checked').forEach(function (c) { d.push(c.value); });
      return {
        tarif: t ? t.value : "starter",
        rocne: o ? o.value === "rocne" : false,
        doplnky: d,
        pobocky: form.querySelector('input[name="k-pobocky"]').value,
        sms: form.querySelector('input[name="k-sms"]').value
      };
    }

    function prekresli() {
      var v = vyber();
      var t = tarif(v.tarif);
      // Doplňky: v ceně = zaškrtnuté a zamčené, nedostupné = zamčené.
      form.querySelectorAll('input[name="k-doplnek"]').forEach(function (c) {
        var d = doplnek(c.value);
        var vCene = d.vCene.indexOf(t.kod) !== -1;
        var lze = d.dokoupitK.indexOf(t.kod) !== -1;
        c.disabled = !lze;
        if (vCene) c.checked = true;
        if (!lze && !vCene) c.checked = false;
        var stav = c.closest("label").querySelector("[data-stav]");
        if (stav) stav.textContent = vCene ? "v ceně" : lze ? "+" + kc(d.cena) + " měsíčně" : "jen k tarifu " + d.dokoupitK.map(function (k) { return tarif(k).nazev; }).join(", ");
      });
      var pob = form.querySelector('input[name="k-pobocky"]');
      pob.disabled = !t.pobockyNavic;
      if (!t.pobockyNavic) pob.value = 0;

      var r = spocitej(v);
      var html = '<ul class="calc-items">';
      r.polozky.forEach(function (p) { html += "<li><span>" + p.nazev + "</span><span>" + kc(p.cena) + "</span></li>"; });
      if (r.vCene.length) html += '<li class="calc-incl"><span>V ceně: ' + r.vCene.map(function (n) { return n.replace(/^Jobi\b/, "jobi"); }).join(", ") + "</span><span></span></li>";
      html += "</ul>";
      html += '<p class="calc-total">' + (v.rocne ? kc(r.rocne) + " <small>ročně</small>" : kc(r.mesicne) + " <small>měsíčně</small>") + "</p>";
      html += '<p class="calc-note mono">' + (v.rocne
        ? "vychází na " + kc(r.rocne / 12) + " měsíčně, ušetříte " + kc(r.uspora) + " (sleva " + CENIK.slevaRocniPct + "&nbsp;%)"
        : "při roční platbě " + kc(r.rocne) + ", ušetříte " + kc(r.uspora)) + "</p>";
      html += '<p class="calc-note">' + r.sms + " SMS segmentů měsíčně · " + r.pobocek + (r.pobocek === 1 ? " pobočka" : r.pobocek < 5 ? " pobočky" : " poboček") + " · " + (t.uzivatelu ? t.uzivatelu + " uživatel" : "neomezeně uživatelů") + "</p>";
      var dop = doporuceni(v);
      if (dop) html += '<p class="calc-tip">Tip: tarif ' + dop.tarif.nazev + " se stejnými službami vyjde na " + kc(dop.mesicne) + " měsíčně místo " + kc(dop.ted) + " a&nbsp;má navíc víc funkcí.</p>";
      vystup.innerHTML = html;
    }

    form.addEventListener("input", prekresli);
    form.addEventListener("change", prekresli);
    prekresli();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);
