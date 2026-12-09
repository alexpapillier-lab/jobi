/**
 * Cloudflare Turnstile v rámu pro rezervační formulář (D1).
 * appjobi.com/overeni/?k=<veřejný klíč widgetu>. Token pošle rodičovské
 * stránce (formuláři na webu servisu) přes postMessage; formulář ho přiloží
 * k rezervaci a edge funkce public-booking ho ověří u Cloudflare.
 * Token sám nic neprozradí ani neumožní – jen dokládá, že formulář
 * vyplňoval člověk. Proto smí jít libovolnému rodiči ("*").
 */
(function () {
  'use strict';
  var klic = new URLSearchParams(window.location.search).get('k') || '';

  function posli(token) {
    if (window.parent === window) return;
    window.parent.postMessage({ typ: 'jobi-overeni', token: token || '', vyska: document.body.scrollHeight }, '*');
  }

  window.jobiOvereniNacteno = function () {
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(klic) || !window.turnstile) return;
    window.turnstile.render('#widget', {
      sitekey: klic,
      language: 'cs',
      size: 'flexible',
      callback: posli,
      'expired-callback': function () { posli(''); },
      'error-callback': function () { posli(''); },
      'timeout-callback': function () { posli(''); },
    });
    posli('');
  };
})();
