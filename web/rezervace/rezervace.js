/**
 * Změna nebo zrušení rezervace zákazníkem (B2).
 * appjobi.com/rezervace/?t=<token> – odkaz z e-mailu servisu. Otevření
 * stránky nic nezmění (skenery odkazů GET otevírají samy); změní až tlačítko.
 * Data i zápis: edge funkce rezervace-zakaznik (vrací JSON). Nový termín
 * nabízí jen v otevírací době mimo svátky a zavřené dny – server to ověří
 * znovu stejnými pravidly jako rezervační formulář.
 */
(function () {
  'use strict';
  var CONFIG = window.PORTAL_CONFIG || { supabaseUrl: '' };
  var token = (new URLSearchParams(window.location.search).get('t') || '').trim();
  var url = (CONFIG.supabaseUrl || '').replace(/\/$/, '') + '/functions/v1/rezervace-zakaznik?t=' + encodeURIComponent(token);
  var $ = function (id) { return document.getElementById(id); };
  var DNY = ['', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota', 'neděle'];
  // „V neděli“, „Ve středu“ – den v hlášce o zavřeno.
  var V_DEN = ['', 'V pondělí', 'V úterý', 'Ve středu', 'Ve čtvrtek', 'V pátek', 'V sobotu', 'V neděli'];
  var data = null;

  function nacti(metoda, telo) {
    return fetch(url, {
      method: metoda,
      cache: 'no-store',
      headers: telo ? { 'Content-Type': 'application/json' } : undefined,
      body: telo ? JSON.stringify(telo) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d && d.error ? d.error : 'Něco se nepovedlo. Zkuste to prosím za chvíli znovu.');
        return d;
      });
    }, function () { throw new Error('Nepodařilo se spojit se serverem – zkontrolujte připojení k internetu.'); });
  }

  function terminText(iso, kdykoliv) {
    if (!iso) return 'bez pevného termínu (servis vás kontaktuje)';
    var d = new Date(iso);
    if (kdykoliv) return d.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'long', day: 'numeric', month: 'long' }) + ' kdykoliv během otevírací doby';
    return d.toLocaleString('cs-CZ', { timeZone: 'Europe/Prague', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  }

  /* Pražský den v týdnu (1 = po) a minuta dne pro „YYYY-MM-DD“ + „HH:MM“. */
  function prazskyTermin(den, cas) {
    // Posun Prahy proti UTC v ten den (zimní / letní čas).
    var poledne = new Date(den + 'T12:00:00Z');
    var casti = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Prague', timeZoneName: 'longOffset' }).formatToParts(poledne);
    var posun = (casti.filter(function (p) { return p.type === 'timeZoneName'; })[0] || {}).value || 'GMT+01:00';
    posun = posun.replace('GMT', '') || '+00:00';
    return new Date(den + 'T' + cas + ':00' + posun);
  }
  function denVTydnu(den) { var d = new Date(den + 'T12:00:00Z').getUTCDay(); return d === 0 ? 7 : d; }
  function minuty(hhmm) { var p = hhmm.split(':'); return Number(p[0]) * 60 + Number(p[1]); }
  function hhmm(m) { return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  function dnesPraha() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date()); }

  function chybaDne(den) {
    var o = data.oteviraci;
    if (!den) return 'Vyberte prosím den.';
    if (o.dny.indexOf(denVTydnu(den)) === -1) return V_DEN[denVTydnu(den)] + ' máme zavřeno, vyberte prosím jiný den.';
    if (o.zavreno.indexOf(den) !== -1) return 'V tento den máme zavřeno (svátek nebo dovolená), vyberte prosím jiný den.';
    return '';
  }

  function naplnCasy() {
    var o = data.oteviraci, den = $('den').value, sel = $('cas');
    sel.innerHTML = '';
    var chyba = chybaDne(den);
    $('chybaDne').textContent = den ? chyba : '';
    if (chyba) { bezCasu(sel, 'Nejdřív vyberte den'); return; }
    sel.disabled = false;
    var nejdriv = Date.now() + (o.nejdrivMin || 60) * 60000;
    for (var m = minuty(o.od); m < minuty(o.do); m += o.krokMin) {
      if (prazskyTermin(den, hhmm(m)).getTime() < nejdriv) continue;
      var opt = document.createElement('option');
      opt.value = hhmm(m);
      opt.textContent = hhmm(m);
      sel.appendChild(opt);
    }
    if (!sel.options.length) {
      bezCasu(sel, 'Žádný volný čas');
      $('chybaDne').textContent = 'V tento den už žádný volný čas nenabízíme, vyberte prosím jiný den.';
    }
  }

  /** Prázdný výběr času vypadal jako rozbité pole – řekne, proč v něm nic není. */
  function bezCasu(sel, text) {
    var opt = document.createElement('option');
    opt.value = '';
    opt.textContent = text;
    sel.appendChild(opt);
    sel.disabled = true;
  }

  function konec(nadpis, text) {
    $('nadpis').textContent = nadpis;
    $('text').textContent = text;
    ['akce', 'formPresun', 'potvrzeniZruseni', 'udaje'].forEach(function (id) { $(id).hidden = true; });
    $('zprava').textContent = '';
  }

  function zobraz(d) {
    data = d;
    $('servis').textContent = d.servis.name || '';
    var r = d.rezervace;
    var udaje = $('udaje');
    udaje.innerHTML = '';
    [['Termín', terminText(r.termin, r.kdykoliv)], ['Zařízení', r.zarizeni], ['Oprava', r.oprava]].forEach(function (x) {
      if (!x[1]) return;
      var dt = document.createElement('dt'); dt.textContent = x[0];
      var dd = document.createElement('dd'); dd.textContent = x[1];
      udaje.append(dt, dd);
    });
    udaje.hidden = false;
    var kontakt = [d.servis.telefon ? 'tel. ' + d.servis.telefon : '', d.servis.adresa || '', d.servis.email || ''].filter(Boolean).join(' · ');
    $('kontakt').textContent = kontakt ? (d.servis.name ? d.servis.name + ' · ' : '') + kontakt : '';
    if (r.stav === 'cancelled') { $('nadpis').textContent = 'Rezervace je zrušená'; $('text').textContent = d.duvod || ''; return; }
    if (r.stav === 'converted') { $('nadpis').textContent = 'Servis už z rezervace založil zakázku'; $('text').textContent = d.duvod || ''; return; }
    $('nadpis').textContent = r.stav === 'confirmed' ? 'Vaše rezervace je potvrzená' : 'Vaše rezervace čeká na potvrzení';
    if (!d.muze) { $('text').textContent = d.duvod || ''; return; }
    $('text').textContent = 'Nemůžete přijít? Termín si změňte nebo rezervaci zrušte – servis dostane zprávu.';
    $('akce').hidden = false;
    var o = d.oteviraci;
    $('den').min = dnesPraha();
    var max = new Date(Date.now() + 365 * 86400000);
    $('den').max = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(max);
    $('text').title = 'Otevřeno: ' + o.dny.map(function (x) { return DNY[x]; }).join(', ') + ' ' + o.od + '–' + o.do;
  }

  if (!/^[0-9a-f-]{36}$/i.test(token)) { konec('Odkaz je neplatný', 'Odkaz na rezervaci je neplatný nebo neúplný. Zkopírujte ho prosím z e-mailu celý.'); return; }

  nacti('GET').then(zobraz).catch(function (e) { konec('Rezervaci se nepodařilo načíst', e.message); });

  $('presunout').addEventListener('click', function () { $('akce').hidden = true; $('formPresun').hidden = false; $('den').focus(); });
  $('zpetPresun').addEventListener('click', function () { $('formPresun').hidden = true; $('akce').hidden = false; });
  $('zrusit').addEventListener('click', function () { $('akce').hidden = true; $('potvrzeniZruseni').hidden = false; });
  $('zpetZruseni').addEventListener('click', function () { $('potvrzeniZruseni').hidden = true; $('akce').hidden = false; });
  $('den').addEventListener('change', naplnCasy);

  $('formPresun').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var den = $('den').value, cas = $('cas').value;
    var chyba = chybaDne(den) || (cas ? '' : 'Vyberte prosím čas.');
    if (chyba) { $('chybaDne').textContent = chyba; return; }
    var b = $('potvrditPresun');
    b.disabled = true;
    $('zprava').textContent = '';
    nacti('POST', { akce: 'presunout', termin: prazskyTermin(den, cas).toISOString() })
      .then(function (d) {
        konec('Nový termín jsme předali servisu', 'Navržený termín: ' + terminText(d.termin) + '. Servis vám ho potvrdí, případně se ozve s jiným.');
      })
      .catch(function (e) { b.disabled = false; $('zprava').textContent = e.message; });
  });

  $('anoZrusit').addEventListener('click', function () {
    var b = $('anoZrusit');
    b.disabled = true;
    $('zprava').textContent = '';
    nacti('POST', { akce: 'zrusit' })
      .then(function () { konec('Rezervace je zrušená', 'Děkujeme, že jste dali vědět. Servis dostal zprávu.'); })
      .catch(function (e) { b.disabled = false; $('zprava').textContent = e.message; });
  });
})();
