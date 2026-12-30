/**
 * Faktura pro zákazníka z odkazu v SMS: appjobi.com/z/f/#<token>.
 * Data i PDF vrací edge funkce faktura-odkaz; token jde jen v těle požadavku.
 */
(function () {
  'use strict';
  var CONFIG = window.PORTAL_CONFIG || { supabaseUrl: '' };
  var url = (CONFIG.supabaseUrl || '').replace(/\/$/, '') + '/functions/v1/faktura-odkaz';
  var $ = function (id) { return document.getElementById(id); };
  var STAVY = { zaplaceno: 'Zaplaceno', k_uhrade: 'K úhradě', stornovano: 'STORNO', vystaveno: 'Vystaveno' };
  var data = null;

  function token() { return window.location.hash.replace(/^#/, '').trim(); }

  function posli(telo) {
    return fetch(url, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(telo) })
      .catch(function () { throw { text: 'Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu.' }; })
      .then(function (r) {
        if (r.ok) return r;
        return r.json().catch(function () { return {}; }).then(function (d) {
          throw { status: r.status, text: (d && d.error) || 'Něco se nepovedlo. Zkuste to prosím za chvíli znovu.' };
        });
      });
  }

  function castka(n, mena) {
    try { return new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: mena, minimumFractionDigits: n % 1 ? 2 : 0 }).format(n); } catch (e) { return n + ' ' + mena; }
  }
  function datum(x) {
    if (!x) return '';
    var d = new Date(String(x).length === 10 ? x + 'T12:00:00Z' : x);
    return isNaN(d) ? '' : d.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });
  }
  function radky(dl, seznam) {
    dl.textContent = '';
    seznam.forEach(function (r) {
      if (!r[1]) return;
      var dt = document.createElement('dt'); dt.textContent = r[0];
      var dd = document.createElement('dd'); dd.textContent = r[1];
      dl.appendChild(dt); dl.appendChild(dd);
    });
    dl.hidden = !dl.children.length;
  }

  function ukazChybu(e) {
    var neplatny = e.status === 404;
    $('nacitani').hidden = true; $('obsah').hidden = true; $('chyba').hidden = false;
    $('chybaNadpis').textContent = neplatny ? 'Odkaz není platný' : 'Fakturu se nepodařilo načíst';
    $('chybaText').textContent = neplatny ? 'Odkaz už neplatí, nebo se zkopíroval jen kus. Požádejte servis, ať vám fakturu pošle znovu.' : e.text;
    $('znovu').hidden = neplatny;
  }

  function vykresli(f) {
    data = f;
    var storno = f.stav === 'stornovano';
    $('servis').textContent = f.dodavatel.nazev || '';
    $('nadpis').textContent = f.druh + ' ' + f.cislo;
    document.title = f.druh + ' ' + f.cislo;
    $('stav').textContent = STAVY[f.stav] || '';
    $('stav').className = 'stav ' + f.stav;
    $('obsah').className = storno ? 'jeStorno' : '';
    $('castka').textContent = castka(f.castka, f.mena);
    $('storno').hidden = !storno;
    $('stahnout').hidden = !f.pdf;
    radky($('udaje'), [['Vystaveno', datum(f.vystaveno)], ['Splatnost', datum(f.splatnost)], ['Zaplaceno', datum(f.zaplaceno)], ['IČO dodavatele', f.dodavatel.ico]]);
    var p = f.platba;
    $('platba').hidden = !p;
    if (p) {
      radky($('platbaUdaje'), [['Účet', p.ucet], ['IBAN', p.iban], ['Variabilní symbol', p.vs]]);
      $('qr').textContent = '';
      $('qr').hidden = !p.qr || typeof window.QRCode !== 'function';
      if (!$('qr').hidden) new window.QRCode($('qr'), { text: p.qr, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel.M });
    }
    var k = $('kontakt'); k.textContent = '';
    if (f.dodavatel.telefon || f.dodavatel.email) {
      k.appendChild(document.createTextNode('Dotaz k faktuře: '));
      [['tel:', f.dodavatel.telefon], ['mailto:', f.dodavatel.email]].forEach(function (x) {
        if (!x[1]) return;
        if (k.children.length) k.appendChild(document.createTextNode(', '));
        var a = document.createElement('a');
        a.href = x[0] + (x[0] === 'tel:' ? x[1].replace(/[^\d+]/g, '') : x[1]);
        a.textContent = x[1];
        k.appendChild(a);
      });
    }
    $('nacitani').hidden = true; $('chyba').hidden = true; $('obsah').hidden = false;
  }

  function nacti() {
    $('nacitani').hidden = false; $('chyba').hidden = true; $('obsah').hidden = true;
    if (!token()) { ukazChybu({ status: 404 }); return; }
    posli({ t: token() }).then(function (r) { return r.json(); }).then(function (d) { vykresli(d.faktura); }).catch(ukazChybu);
  }

  function hlaska(text, spatne) { $('hlaska').textContent = text; $('hlaska').className = spatne ? 'hlaska spatne' : 'hlaska'; }

  $('stahnout').addEventListener('click', function () {
    var b = $('stahnout');
    b.disabled = true; b.textContent = 'Připravuji PDF…'; hlaska('');
    posli({ t: token(), pdf: true }).then(function (r) { return r.blob(); }).then(function (blob) {
      var a = document.createElement('a');
      var adresa = URL.createObjectURL(blob);
      a.href = adresa; a.download = data.pdf;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(adresa); }, 60000);
      hlaska('PDF je stažené.');
    }).catch(function (e) {
      if (e.status === 404) { ukazChybu(e); return; }
      // Mezitím stornovaná faktura: stránka se načte znovu a storno ukáže.
      if (e.status === 409) { nacti(); return; }
      hlaska(e.text || 'PDF se nepodařilo stáhnout. Zkuste to prosím znovu.', true);
    }).then(function () { b.disabled = false; b.textContent = 'Stáhnout PDF'; });
  });
  $('znovu').addEventListener('click', nacti);
  window.addEventListener('hashchange', nacti);
  nacti();
})();
