/**
 * Odhlášení z marketingových e-mailů – připomínky servisu (E5).
 * appjobi.com/odhlaseni/?t=<token>. Otevření stránky nic neodhlásí (skenery
 * odkazů v poštovních schránkách GET otevírají samy); odhlásí až tlačítko.
 * Data i zápis: edge funkce email-odhlaseni (vrací JSON).
 */
(function () {
  'use strict';
  var CONFIG = window.PORTAL_CONFIG || { supabaseUrl: '' };
  var token = (new URLSearchParams(window.location.search).get('t') || '').trim();
  var url = (CONFIG.supabaseUrl || '').replace(/\/$/, '') + '/functions/v1/email-odhlaseni?t=' + encodeURIComponent(token);
  var nadpis = document.getElementById('nadpis');
  var text = document.getElementById('text');
  var tlacitko = document.getElementById('tlacitko');

  function chyba(zprava) {
    nadpis.textContent = 'Odhlášení se nepodařilo';
    text.textContent = zprava || 'Zkuste to prosím za chvíli znovu.';
    tlacitko.hidden = true;
  }

  function nacti(metoda) {
    return fetch(url, { method: metoda, cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error(d && d.error ? d.error : '');
        return d;
      });
    }, function () { throw new Error('Nepodařilo se spojit se serverem – zkontrolujte připojení k internetu a zkuste to znovu.'); });
  }

  if (!/^[0-9a-f-]{36}$/i.test(token)) { chyba('Odkaz pro odhlášení je neplatný nebo neúplný.'); return; }

  nacti('GET').then(function (d) {
    text.textContent = '';
    text.append('Opravdu už nechcete od ' + d.servis + ' dostávat připomínky servisu a další obchodní sdělení e-mailem na adresu ');
    var b = document.createElement('b');
    b.textContent = d.email;
    text.append(b, '?');
    tlacitko.hidden = false;
  }).catch(function (e) { chyba(e.message); });

  tlacitko.addEventListener('click', function () {
    tlacitko.disabled = true;
    nacti('POST').then(function (d) {
      nadpis.textContent = 'Odhlášeno';
      text.textContent = 'Hotovo. Od ' + d.servis + ' vám e-mailem už nepřijdou připomínky servisu ani jiná obchodní sdělení.';
      tlacitko.hidden = true;
    }).catch(function (e) {
      // Tlačítko zůstává: po výpadku jde odhlášení zkusit znovu.
      chyba(e.message);
      tlacitko.disabled = false;
      tlacitko.hidden = false;
    });
  });
})();
