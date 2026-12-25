/**
 * Jobi – zákaznický portál (/z/?t=<token>).
 * Statická stránka bez přihlášení; data čte a akce posílá do edge funkce portal-ticket.
 * Konfigurace: window.PORTAL_CONFIG.supabaseUrl (v index.html).
 */
(function () {
  'use strict';

  const CONFIG = window.PORTAL_CONFIG || { supabaseUrl: '' };
  const BASE = (CONFIG.supabaseUrl || '').replace(/\/$/, '') + '/functions/v1/portal-ticket';
  const REFRESH_MS = 60 * 1000;
  const SIGNATURE_MAX_BYTES = 300 * 1024;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(window.location.search);
  const token = (params.get('t') || '').trim();

  const el = {
    topbar: $('topbar'), topbarName: $('topbarName'), topbarPhone: $('topbarPhone'),
    hdr: $('hdr'), svcName: $('svcName'), svcContacts: $('svcContacts'),
    viewLoading: $('viewLoading'), viewError: $('viewError'), viewContent: $('viewContent'),
    errorTitle: $('errorTitle'), errorText: $('errorText'), retryBtn: $('retryBtn'),
    offlineBanner: $('offlineBanner'),
    cardStatus: $('cardStatus'), cardQuote: $('cardQuote'), cardPrice: $('cardPrice'),
    cardPhotos: $('cardPhotos'), cardSign: $('cardSign'), cardContact: $('cardContact'),
    ftrText: $('ftrText'),
    lightbox: $('lightbox'), lbImg: $('lbImg'), lbClose: $('lbClose'), lbPrev: $('lbPrev'), lbNext: $('lbNext'), lbCounter: $('lbCounter'),
    toast: $('toast'),
  };

  const state = {
    data: null,          // poslední payload { ticket, service, payment }
    busy: false,         // běží POST
    quoteMode: 'idle',   // idle | approve | reject
    quoteError: '',
    signError: '',
    // Rozepsaná poznámka k zamítnutí žije ve state, ne jen v <textarea>.
    // Karta se překresluje (chyba sítě, tiché obnovení dat) a zákazník
    // v mobilním signálu by jinak přišel o to, co už napsal.
    rejectNote: '',
    fingerprints: {},    // per-card otisk dat – karta se překreslí jen při změně
    refreshTimer: null,
    lightbox: { skupina: 'after', index: 0, lastFocus: null },
    /* Nejčerstvější podepsané odkazy na fotky. Držíme je zvlášť, protože se
       při každém obnovení dat mění (odkaz platí hodinu a podepisuje se znovu),
       zatímco karta s fotkami se překresluje jen když fotek opravdu přibude
       nebo ubude – jinak by pod rukama mizely a znovu naskakovaly. */
    fotky: { before: [], after: [] },
    sig: null,           // instance podpisového pole
    signUi: null,        // prvky karty s podpisem – při chybě se jen odblokují, nepřekresluje se
  };

  /* ===================== Pomocné funkce ===================== */

  function h(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'html') node.innerHTML = v; // jen pro vlastní statické SVG
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'disabled' || k === 'hidden') node[k] = !!v;
        else node.setAttribute(k, v === true ? '' : String(v));
      });
    }
    if (children != null) {
      (Array.isArray(children) ? children : [children]).forEach((c) => {
        if (c == null || c === false) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  const ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    cross: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 7L2 7"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>',
    globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    device: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>',
    wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0 5 5L22 9a6 6 0 0 1-7.6 7.6l-6.6 6.6a2.1 2.1 0 0 1-3-3l6.6-6.6A6 6 0 0 1 19 6l-2.3 2.3a4 4 0 0 1-2-2z"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg>',
  };
  function icon(name) { return h('span', { class: 'ico', html: ICON[name] || '' }); }

  const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
  const dateTimeFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const moneyFmt = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', minimumFractionDigits: 0, maximumFractionDigits: 2 });

  function parseDate(v) {
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmtDate(v) { const d = parseDate(v); return d ? dateFmt.format(d) : ''; }
  function fmtDateTime(v) { const d = parseDate(v); return d ? dateTimeFmt.format(d) : ''; }
  function fmtMoney(v) {
    const n = Number(v);
    return isFinite(n) ? moneyFmt.format(n) : '';
  }
  function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
  function str(v) { return v == null ? '' : String(v); }

  function telHref(phone) { return 'tel:' + str(phone).replace(/[^\d+]/g, ''); }
  function mapsHref(service) {
    const q = [service.addressStreet, service.addressZip, service.addressCity].map(str).filter(Boolean).join(', ');
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
  }
  function webHref(w) {
    const s = str(w).trim();
    if (!s) return '';
    return /^https?:\/\//i.test(s) ? s : 'https://' + s;
  }

  const METHOD_LABELS = {
    personal: 'Osobně', in_person: 'Osobně', osobne: 'Osobně',
    courier: 'Kurýrem', kuryr: 'Kurýrem', post: 'Poštou', posta: 'Poštou',
    shipping: 'Zásilkou', delivery: 'Doručením', pickup: 'Vyzvednutí',
  };
  function methodLabel(v) {
    const s = str(v).trim();
    if (!s) return '';
    return METHOD_LABELS[s.toLowerCase()] || s;
  }

  let toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, 1800);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fallback níže */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  /* ===================== API ===================== */

  function ApiError(status, message, data) {
    this.status = status;
    this.message = message;
    this.data = data || null;
  }

  function messageForStatus(status, data) {
    if (status === 404) return 'Odkaz není platný nebo vypršel.';
    if (status === 410) return 'Platnost odkazu vypršela.';
    if (status === 429) return 'Příliš mnoho požadavků. Zkuste to prosím za chvíli.';
    if (status === 409) return (data && data.error) || 'Tuto akci už není možné provést.';
    // 503 posílá portál s vlastní větou (třeba že volba zákazníka je uložená).
    if (status === 503 && data && data.error) return data.error;
    if (status >= 500) return 'Server je dočasně nedostupný. Zkuste to prosím později.';
    if (status === 0) return 'Nepodařilo se připojit. Zkontrolujte připojení k internetu.';
    return (data && (data.error || data.message)) || ('Chyba ' + status + '.');
  }

  async function request(method, body) {
    let res;
    try {
      res = await fetch(method === 'GET' ? BASE + '?t=' + encodeURIComponent(token) : BASE, {
        method,
        headers: method === 'GET' ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify(Object.assign({ t: token }, body)),
        cache: 'no-store',
      });
    } catch (e) {
      throw new ApiError(0, messageForStatus(0));
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, messageForStatus(res.status, data), data);
    if (!data || data.ok === false || !data.ticket) {
      throw new ApiError(res.status, (data && data.error) || 'Neplatná odpověď serveru.');
    }
    return data;
  }

  /* ===================== Zobrazení stavů ===================== */

  function showView(name) {
    el.viewLoading.hidden = name !== 'loading';
    el.viewError.hidden = name !== 'error';
    el.viewContent.hidden = name !== 'content';
  }

  function showError(title, text, canRetry) {
    el.errorTitle.textContent = title;
    el.errorText.textContent = text;
    el.retryBtn.hidden = !canRetry;
    showView('error');
    if (!state.data) {
      clear(el.svcName);
      el.svcName.textContent = 'Servis';
      clear(el.svcContacts);
    }
  }

  /**
   * Odkaz vypršel (zakázka je dávno uzavřená). Server pošle jen kontakt na
   * servis – nic ze zakázky –, takže se ukáže hlášení, hlavička s tlačítky
   * Zavolat / Napsat / Navigovat a karta s kontaktem.
   */
  function showExpired(data) {
    stopTimer();
    showError('Platnost odkazu vypršela', 'Zakázka je uzavřená a odkaz už neplatí. Pokud potřebujete informace o opravě nebo doklad, ozvěte se prosím servisu.', false);
    const service = data && data.service && typeof data.service === 'object' ? data.service : null;
    if (!service) return;
    renderHeader(service);
    renderContact(service);
  }

  /* ===================== Hlavička a patička ===================== */

  /** Telefon, na který jde opravdu zavolat (aspoň 9 číslic). Jinak tlačítko „Zavolat“ nemá smysl. */
  function platnyTelefon(phone) {
    return str(phone).replace(/\D/g, '').length >= 9;
  }
  function adresa(service) {
    return [service.addressStreet, [service.addressZip, service.addressCity].map(str).filter(Boolean).join(' ')].map(str).filter(Boolean).join(', ');
  }

  function renderHeader(service) {
    clear(el.svcName);
    el.svcName.appendChild(document.createTextNode(service.name || 'Servis'));
    // Pobočka zakázky (když servis má víc míst) pod názvem servisu.
    if (service.branch) el.svcName.appendChild(h('span', { class: 'hdr-branch', text: service.branch }));
    const fullName = service.name ? (service.branch ? service.name + ' · ' + service.branch : service.name) : 'Servis';
    el.topbarName.textContent = fullName;
    document.title = (service.name ? service.name + ' – ' : '') + 'Stav zakázky';

    // Rychlé akce: zavolat, napsat, najít cestu. Celý kontakt je v kartě dole.
    clear(el.svcContacts);
    const tel = platnyTelefon(service.phone);
    if (tel) {
      el.svcContacts.appendChild(h('a', { class: 'act', href: telHref(service.phone) }, [icon('phone'), h('span', { text: 'Zavolat' })]));
      el.topbarPhone.href = telHref(service.phone);
      el.topbarPhone.hidden = false;
    } else {
      el.topbarPhone.hidden = true;
    }
    if (service.email) {
      el.svcContacts.appendChild(h('a', { class: 'act', href: 'mailto:' + service.email }, [icon('mail'), h('span', { text: 'Napsat' })]));
    }
    if (adresa(service)) {
      el.svcContacts.appendChild(h('a', { class: 'act', href: mapsHref(service), target: '_blank', rel: 'noopener' }, [icon('pin'), h('span', { text: 'Navigovat' })]));
    }
    // IČO firmy, která zakázku přijímá – jen u servisu s víc firmami (jinak ico chybí).
    el.ftrText.textContent = service.name ? 'Stránku provozuje: ' + service.name + (service.ico ? ', IČO ' + service.ico : '') : '';
  }

  /* ===================== Karta: kontakt ===================== */

  function renderContact(service) {
    const card = el.cardContact;
    clear(card);
    const radky = [];
    const radek = (ikona, k, v, href, externi) => {
      const obsah = [icon(ikona), h('div', {}, [h('span', { class: 'contact-k', text: k }), h('span', { class: 'contact-v', text: v })])];
      radky.push(h('li', {}, href
        ? h('a', { class: 'contact-row', href, target: externi ? '_blank' : null, rel: externi ? 'noopener' : null }, obsah)
        : h('div', { class: 'contact-row' }, obsah)));
    };
    const addr = adresa(service);
    if (addr) radek('pin', 'Adresa', addr, mapsHref(service), true);
    if (service.openingHours) radek('clock', 'Otevírací doba', service.openingHours);
    if (platnyTelefon(service.phone)) radek('phone', 'Telefon', service.phone, telHref(service.phone));
    else if (service.phone) radek('phone', 'Telefon', service.phone);
    if (service.email) radek('mail', 'E-mail', service.email, 'mailto:' + service.email);
    const web = webHref(service.website);
    if (web) radek('globe', 'Web', str(service.website).replace(/^https?:\/\//i, ''), web, true);
    if (!radky.length) { card.hidden = true; return; }
    card.hidden = false;
    card.appendChild(h('h2', { class: 'card-title', id: 'contactTitle', text: 'Kontakt na servis' }));
    card.appendChild(h('ul', { class: 'contact-list' }, radky));
  }

  /* ===================== Karta: zařízení a stav ===================== */

  /*
   * Kroky, které servis může zákazníkovi ukázat (Nastavení → Komunikace se
   * zákazníkem → Zákaznický portál). Server posílá jen klíč kroku a datum
   * posledního posunu, nikdy interní název stavu. Klíče musí sedět se
   * supabase/functions/_shared/portalStav.ts (hlídá src/lib/portalStav.test.ts).
   */
  const KROKY = {
    prijato: { kratce: 'Přijato', nadpis: 'Zařízení jsme přijali', popis: 'Brzy se na něj podíváme.' },
    diagnostika: { kratce: 'Diagnostika', nadpis: 'Zjišťujeme, co mu je', popis: 'Technik hledá příčinu závady.' },
    oprava: { kratce: 'Oprava', nadpis: 'Zařízení opravujeme', popis: 'Ozveme se, jakmile bude hotové.' },
    hotovo: { kratce: 'Hotovo', nadpis: 'Hotovo, můžete si ho vyzvednout', popis: 'Zařízení je připravené k vyzvednutí.', ok: true },
    predano: { kratce: 'Předáno', nadpis: 'Zařízení bylo předáno', popis: 'Děkujeme, že jste využili naše služby.', ok: true },
    ukonceno: { kratce: 'Ukončeno', nadpis: 'Zakázka je ukončená', popis: 'Bez opravy. Podrobnosti vám řekne servis.', konec: true },
  };
  const OSA = ['prijato', 'diagnostika', 'oprava', 'hotovo', 'predano'];
  /** Zakázka je z pohledu zákazníka hotová – podle uzavřeného stavu, nebo podle kroku, který servis zveřejnil. */
  function jeHotova(ticket) {
    const krok = ticket.progress && ticket.progress.step;
    return !!(ticket.status && ticket.status.isFinal) || krok === 'hotovo' || krok === 'predano' || krok === 'ukonceno';
  }

  function renderProgress(ticket, service) {
    const p = ticket.progress;
    const krok = p && KROKY[p.step];
    if (!krok) return null;
    const wrap = h('div', { class: 'progress' });
    const cekaNaSchvaleni = ticket.quote && ticket.quote.status === 'sent';
    let popis = krok.popis;
    if (cekaNaSchvaleni && (p.step === 'prijato' || p.step === 'diagnostika')) popis = 'Čekáme na vaše vyjádření k cenové nabídce níže.';
    else if (p.step === 'hotovo' && service.openingHours) popis = 'Otevřeno: ' + service.openingHours;
    const od = p.since ? 'od ' + fmtDateTime(p.since) : '';
    wrap.appendChild(h('div', { class: 'now' + (krok.ok ? ' ok' : '') + (krok.konec ? ' end' : ''), role: 'status' }, [
      icon(krok.ok ? 'check' : krok.konec ? 'cross' : 'wrench'),
      h('div', {}, [
        h('div', { class: 'now-title', text: krok.nadpis }),
        h('div', { class: 'now-sub', text: [popis, od].filter(Boolean).join(' · ') }),
      ]),
    ]));
    const i = OSA.indexOf(p.step);
    if (i >= 0) {
      const ol = h('ol', { class: 'steps' + (krok.ok ? ' ok' : ''), 'aria-label': 'Průběh opravy' });
      OSA.forEach((k, j) => {
        const stav = j < i ? 'done' : j === i ? 'current' : '';
        ol.appendChild(h('li', {
          class: 'step ' + stav,
          'aria-current': j === i ? 'step' : null,
          text: KROKY[k].kratce,
        }, j < i ? h('span', { class: 'sr-only', text: ' (hotovo)' }) : null));
      });
      wrap.appendChild(ol);
    }
    return wrap;
  }

  function renderStatus(ticket, service) {
    const card = el.cardStatus;
    clear(card);
    // Interní stav zakázky (Přijato, V opravě, …) se neukazuje. Zákazník vidí
    // jen krok, který mu servis výslovně zveřejnil (ticket.progress).
    const status = ticket.status || {};

    card.appendChild(h('h2', { class: 'sr-only', id: 'statusTitle', text: 'Zakázka' }));
    const zarizeni = str(ticket.deviceLabel);
    const kod = ticket.code ? 'Zakázka ' + ticket.code : 'Zakázka';
    card.appendChild(h('div', { class: 'dev-head' }, [
      h('div', {}, zarizeni
        ? [h('div', { class: 'dev-name', text: zarizeni }), h('span', { class: 'code', text: kod })]
        : [h('span', { class: 'code code-only', text: kod })]),
      h('div', { class: 'dev-icon', 'aria-hidden': 'true', html: ICON.device }),
    ]));

    if (str(ticket.requestedRepair)) {
      card.appendChild(h('p', { class: 'dev-repair' }, [h('span', { class: 'dev-repair-label', text: 'Požadovaná oprava' }), str(ticket.requestedRepair)]));
    }

    const facts = h('dl', { class: 'facts' });
    const fakt = (label, value, siroky) => {
      if (!value) return;
      facts.appendChild(h('div', { class: 'fact' + (siroky ? ' fact-wide' : '') }, [h('dt', { text: label }), h('dd', { text: value })]));
    };
    fakt('Přijato', fmtDate(ticket.createdAt));
    if (!jeHotova(ticket)) fakt('Předpokládané dokončení', fmtDateTime(ticket.expectedCompletionAt));
    // Vlastní pole zařízení, která servis zveřejnil v portálu (citlivá nikdy).
    if (Array.isArray(ticket.deviceFields)) {
      ticket.deviceFields.forEach((f) => { if (f) fakt(str(f.label), str(f.value)); });
    }
    const predani = methodLabel(ticket.handoffMethod);
    const vraceni = methodLabel(ticket.handbackMethod);
    if (predani && predani === vraceni) fakt('Předání a vrácení', predani);
    else { fakt('Předání do servisu', predani); fakt('Vrácení zákazníkovi', vraceni); }
    const hasPrice = (Array.isArray(ticket.performedRepairs) && ticket.performedRepairs.length) || num(ticket.totalPrice) > 0;
    // Odhad ceny je jen orientační číslo z příjmu. Jakmile servis pošle cenovou
    // nabídku, platí ta – dvě různé částky vedle sebe bez vysvětlení zákazníka
    // jen matou a při schvalování je to matení o penězích.
    const quoteStatus = str(ticket.quote && ticket.quote.status);
    const maNabidku = !!quoteStatus && quoteStatus !== 'none';
    if (!hasPrice && !maNabidku && num(ticket.estimatedPrice) > 0) fakt('Odhad ceny', fmtMoney(ticket.estimatedPrice));
    if (facts.childNodes.length) card.appendChild(facts);

    // Zásilky mezi pobočkami: jen „je v opravně“, bez názvu pobočky (viz _shared/portalPayload.ts).
    if (!status.isFinal && str(ticket.locationNote)) card.appendChild(h('p', { class: 'location-note', text: str(ticket.locationNote) }));

    const prubeh = renderProgress(ticket, service || {});
    if (prubeh) card.appendChild(prubeh);
  }

  /* ===================== Karta: cenová nabídka ===================== */

  function renderQuote(ticket) {
    const card = el.cardQuote;
    const quote = ticket.quote || {};
    if (!quote.status || quote.status === 'none') { card.hidden = true; clear(card); return; }
    clear(card);
    card.hidden = false;
    // Čekající nabídka je jediná věc, kterou zákazník musí udělat – karta se zvýrazní.
    card.classList.toggle('ask', quote.status === 'sent');

    if (quote.status === 'sent') card.appendChild(h('p', { class: 'ask-badge', text: 'Potřebujeme vaše vyjádření' }));
    card.appendChild(h('h2', { class: 'card-title', id: 'quoteTitle', text: 'Cenová nabídka' }));
    // Rozpis, když ho servis poslal. Starší nabídky mají jen částku.
    // U rozhodnuté nabídky stačí součet a výsledek – položky jsou v kartě ceny.
    var items = quote.status === 'sent' && Array.isArray(quote.items) ? quote.items : [];
    if (items.length) {
      var ul = h('ul', { class: 'price-list' });
      items.forEach(function (i) {
        ul.appendChild(h('li', {}, [h('span', { text: str(i && i.name) || 'Položka' }), h('span', { text: fmtMoney(i && i.price) })]));
      });
      card.appendChild(ul);
    }
    // Sleva zakázky: bez ní by součet položek neseděl s částkou ke schválení.
    const slevaNabidky = items.reduce(function (s, i) { return s + (Number(i.price) || 0); }, 0) - (Number(quote.amount) || 0);
    if (items.length && slevaNabidky >= 0.01) card.appendChild(h('div', { class: 'quote-discount' }, [h('span', { text: 'Sleva' }), h('span', { text: '−' + fmtMoney(slevaNabidky) })]));
    card.appendChild(h('div', { class: 'quote-total' }, [h('span', { text: 'Celkem' }), h('span', { class: 'quote-amount', text: fmtMoney(quote.amount) })]));
    if (quote.note && quote.status === 'sent') card.appendChild(h('p', { class: 'quote-note', text: str(quote.note) }));
    if (quote.sentAt && quote.status === 'sent') card.appendChild(h('p', { class: 'card-note mt', text: 'Odesláno ' + fmtDateTime(quote.sentAt) }));

    if (quote.status === 'approved') {
      card.appendChild(h('div', { class: 'result result-ok' }, [
        icon('check'),
        h('div', {}, ['Schváleno ' + fmtDateTime(quote.decidedAt)]),
      ]));
      return;
    }
    if (quote.status === 'rejected') {
      card.appendChild(h('div', { class: 'result result-no' }, [
        icon('cross'),
        h('div', {}, ['Zamítnuto ' + fmtDate(quote.decidedAt), h('small', { text: 'Ozveme se vám.' })]),
      ]));
      return;
    }
    if (quote.status !== 'sent') return;

    card.appendChild(h('p', { class: 'card-sub mt', text: 'Bez vašeho souhlasu opravu nezahájíme. Když nesouhlasíte, ozveme se vám s dalším postupem.' }));

    if (state.quoteMode === 'approve') {
      card.appendChild(h('div', { class: 'confirm', role: 'group', 'aria-label': 'Potvrzení schválení' }, [
        h('p', { text: 'Schválením souhlasíte s opravou za ' + fmtMoney(quote.amount) + '.' }),
        h('div', { class: 'btn-row' }, [
          h('button', { type: 'button', class: 'btn btn-primary', disabled: state.busy, text: state.busy ? 'Odesílám…' : 'Potvrdit', onclick: () => doAction('approve', videnaNabidka(quote)) }),
          h('button', { type: 'button', class: 'btn btn-secondary', disabled: state.busy, text: 'Zpět', onclick: () => setQuoteMode('idle') }),
        ]),
      ]));
    } else if (state.quoteMode === 'reject') {
      const ta = h('textarea', { class: 'input', id: 'rejectNote', maxlength: '500', placeholder: 'Např. „Oprava je pro mě příliš drahá, zařízení si vyzvednu.“' });
      // Předvyplnit tím, co už zákazník napsal – po chybě sítě se karta
      // překresluje a prázdné pole by znamenalo psát to znovu.
      ta.value = state.rejectNote;
      ta.addEventListener('input', () => { state.rejectNote = ta.value; });
      card.appendChild(h('div', { class: 'confirm', role: 'group', 'aria-label': 'Zamítnutí nabídky' }, [
        h('p', { text: 'Nabídku zamítnete a servis se vám ozve s dalším postupem.' }),
        h('label', { class: 'lbl', for: 'rejectNote', text: 'Poznámka pro servis (nepovinné)' }),
        ta,
        h('div', { class: 'btn-row' }, [
          h('button', { type: 'button', class: 'btn btn-danger', disabled: state.busy, text: state.busy ? 'Odesílám…' : 'Potvrdit zamítnutí', onclick: () => doAction('reject', Object.assign({ note: state.rejectNote.trim() }, videnaNabidka(quote))) }),
          h('button', { type: 'button', class: 'btn btn-secondary', disabled: state.busy, text: 'Zpět', onclick: () => setQuoteMode('idle') }),
        ]),
      ]));
    } else {
      card.appendChild(h('div', { class: 'btn-row' }, [
        h('button', { type: 'button', class: 'btn btn-primary', disabled: state.busy, text: 'Schválit opravu', onclick: () => setQuoteMode('approve') }),
        h('button', { type: 'button', class: 'btn btn-secondary', disabled: state.busy, text: 'Nesouhlasím', onclick: () => setQuoteMode('reject') }),
      ]));
    }
    if (state.quoteError) card.appendChild(h('div', { class: 'inline-error', role: 'alert', text: state.quoteError }));
  }

  /**
   * Která nabídka byla zákazníkovi na očích, když klikl. Server rozhodnutí
   * odmítne (409), pokud servis mezitím poslal jinou – jinak by „Potvrdit“
   * u textu „opravou za 3 000 Kč“ schválilo nabídku, která už stojí víc.
   */
  function videnaNabidka(quote) {
    return { quoteAmount: quote.amount, quoteSentAt: quote.sentAt };
  }

  function setQuoteMode(mode) {
    state.quoteMode = mode;
    state.quoteError = '';
    if (state.data) renderQuote(state.data.ticket);
    if (mode === 'reject') {
      const ta = $('rejectNote');
      if (ta) {
        ta.focus();
        // Kurzor na konec rozepsaného textu, ať se dá rovnou psát dál.
        try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* nepodstatné */ }
      }
    } else if (mode === 'approve') {
      const b = el.cardQuote.querySelector('.btn-primary');
      if (b) b.focus();
    }
  }

  /* ===================== Karta: cena a platba ===================== */

  function renderPrice(ticket, payment, service) {
    const card = el.cardPrice;
    let repairs = Array.isArray(ticket.performedRepairs) ? ticket.performedRepairs : [];
    let total = num(ticket.totalPrice);
    /* Schválená nabídka, kterou servis ještě nepřenesl do provedených oprav:
       cena je ta schválená. Bez toho karta ukazovala jinou částku než QR
       platba pod ní (ta se řídí stejným pravidlem na serveru). */
    const q = ticket.quote || {};
    const podleNabidky = !repairs.length && total <= 0 && q.status === 'approved' && num(q.amount) > 0;
    if (podleNabidky) {
      repairs = Array.isArray(q.items) ? q.items : [];
      total = num(q.amount);
    }
    if (!repairs.length && total <= 0) { card.hidden = true; clear(card); return; }
    clear(card);
    card.hidden = false;

    card.appendChild(h('h2', { class: 'card-title', id: 'priceTitle', text: 'Cena opravy' }));
    if (podleNabidky) card.appendChild(h('p', { class: 'card-sub', text: 'Podle schválené cenové nabídky.' }));
    if (repairs.length) {
      const ul = h('ul', { class: 'price-list' });
      repairs.forEach((r) => {
        ul.appendChild(h('li', {}, [h('span', { text: str(r && r.name) || 'Položka' }), h('span', { text: fmtMoney(r && r.price) })]));
      });
      /* `ticket.discount` je objekt { type, value }, ne částka – dřív se
         předával do num() a řádek se slevou se nikdy neukázal. Zákazník pak
         viděl položky za 3 000 Kč a pod nimi „Celkem 2 700 Kč“ bez vysvětlení.
         Částka slevy je rozdíl součtu položek a konečné ceny, kterou počítá
         server stejným vzorcem jako aplikace (_shared/penize.ts). */
      const soucet = repairs.reduce((s, r) => s + num(r && r.price), 0);
      const sleva = Math.round((soucet - total) * 100) / 100;
      if (sleva > 0) {
        // U schválené nabídky je sleva už v její částce; dnešní sleva zakázky může být jiná.
        const d = podleNabidky ? {} : ticket.discount || {};
        const popis = d.type === 'percentage' && num(d.value) > 0 ? 'Sleva ' + String(num(d.value)).replace('.', ',') + ' %' : 'Sleva';
        ul.appendChild(h('li', { class: 'discount' }, [h('span', { text: popis }), h('span', { text: '−' + fmtMoney(sleva) })]));
      }
      card.appendChild(ul);
    }
    card.appendChild(h('div', { class: 'price-total' }, [h('span', { text: 'Celkem' }), h('span', { text: fmtMoney(total) })]));

    if (payment && payment.spayd) {
      const pay = h('div', { class: 'pay' });
      pay.appendChild(h('h3', { text: 'Zaplatit předem' }));
      pay.appendChild(h('p', { class: 'card-note', text: 'Naskenujte QR kód v aplikaci banky. Zaplatit můžete i při vyzvednutí.' }));
      const qrWrap = h('div', { class: 'qr-wrap' });
      pay.appendChild(qrWrap);
      renderQr(qrWrap, payment.spayd);

      const rows = h('div');
      const addCopy = (label, value, copyValue) => {
        if (!value) return;
        const btn = h('button', { type: 'button', class: 'btn btn-secondary btn-small', text: 'Kopírovat', 'aria-label': 'Kopírovat: ' + label });
        btn.addEventListener('click', async () => {
          const ok = await copyText(String(copyValue != null ? copyValue : value));
          toast(ok ? 'Zkopírováno' : 'Kopírování se nezdařilo');
        });
        rows.appendChild(h('div', { class: 'copy-row' }, [
          h('div', {}, [h('div', { class: 'k', text: label }), h('div', { class: 'v', text: String(value) })]),
          btn,
        ]));
      };
      addCopy('Částka', fmtMoney(payment.amount), num(payment.amount));
      addCopy('Číslo účtu', service.bankAccount);
      addCopy('IBAN', service.iban);
      addCopy('Variabilní symbol', payment.vs);
      pay.appendChild(rows);
      card.appendChild(pay);
    }
  }

  function renderQr(wrap, spayd) {
    clear(wrap);
    if (typeof window.QRCode !== 'function') {
      wrap.appendChild(h('p', { class: 'qr-fallback', text: 'QR kód se nepodařilo načíst. Použijte prosím údaje níže.' }));
      return;
    }
    try {
      const box = h('div', { role: 'img', 'aria-label': 'QR kód pro platbu' });
      wrap.appendChild(box);
      new window.QRCode(box, { text: spayd, width: 200, height: 200, correctLevel: window.QRCode.CorrectLevel.M });
      const img = box.querySelector('img');
      if (img) img.alt = 'QR kód pro platbu';
    } catch (e) {
      clear(wrap);
      wrap.appendChild(h('p', { class: 'qr-fallback', text: 'QR kód se nepodařilo vytvořit. Použijte prosím údaje níže.' }));
    }
  }

  /* ===================== Karta: fotky ===================== */

  function renderPhotos() {
    const card = el.cardPhotos;
    const before = state.fotky.before;
    const after = state.fotky.after;
    if (!before.length && !after.length) { card.hidden = true; clear(card); return; }
    clear(card);
    card.hidden = false;
    card.appendChild(h('h2', { class: 'card-title', id: 'photosTitle', text: 'Fotografie' }));

    const groups = [['Fotky z příjmu', 'before'], ['Fotky z diagnostiky', 'after']];
    groups.forEach(([title, skupina]) => {
      const list = state.fotky[skupina];
      if (!list.length) return;
      const grid = h('div', { class: 'photo-grid' });
      list.forEach((url, i) => {
        const btn = h('button', { type: 'button', class: 'photo-thumb', 'aria-label': title + ' – fotka ' + (i + 1) + ' z ' + list.length });
        btn.appendChild(h('img', { src: url, alt: title + ' ' + (i + 1), loading: 'lazy', decoding: 'async' }));
        /* Do lightboxu jde jen název skupiny a pořadí, ne odkaz. Odkaz se bere
           až při otevření z toho, co přišlo naposledy – ten, se kterým se
           náhled vykreslil, mohl mezitím vypršet. */
        btn.addEventListener('click', () => openLightbox(skupina, i, btn));
        grid.appendChild(btn);
      });
      card.appendChild(h('div', { class: 'photo-group' }, [h('h3', { text: title }), grid]));
    });
  }

  function openLightbox(skupina, index, opener) {
    state.lightbox.skupina = skupina;
    state.lightbox.index = index;
    state.lightbox.lastFocus = opener || document.activeElement;
    el.lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
    updateLightbox();
    el.lbClose.focus();
  }
  function updateLightbox() {
    const photos = state.fotky[state.lightbox.skupina] || [];
    const index = state.lightbox.index;
    if (!photos[index]) { closeLightbox(); return; }
    el.lbImg.src = photos[index];
    el.lbImg.alt = 'Fotka ' + (index + 1) + ' z ' + photos.length;
    el.lbCounter.textContent = (index + 1) + ' / ' + photos.length;
    el.lbPrev.hidden = photos.length < 2;
    el.lbNext.hidden = photos.length < 2;
  }
  function stepLightbox(delta) {
    const n = (state.fotky[state.lightbox.skupina] || []).length;
    if (n < 2) return;
    state.lightbox.index = (state.lightbox.index + delta + n) % n;
    updateLightbox();
  }
  function closeLightbox() {
    el.lightbox.hidden = true;
    el.lbImg.removeAttribute('src');
    document.body.style.overflow = '';
    const f = state.lightbox.lastFocus;
    if (f && typeof f.focus === 'function' && document.contains(f)) f.focus();
  }
  el.lbClose.addEventListener('click', closeLightbox);
  el.lbPrev.addEventListener('click', () => stepLightbox(-1));
  el.lbNext.addEventListener('click', () => stepLightbox(1));
  el.lightbox.addEventListener('click', (e) => { if (e.target === el.lightbox || e.target.classList.contains('lb-stage')) closeLightbox(); });
  document.addEventListener('keydown', (e) => {
    if (el.lightbox.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); return; }
    if (e.key === 'Tab') {
      // Past fokusu uvnitř dialogu
      const focusables = [el.lbClose, el.lbPrev, el.lbNext].filter((b) => !b.hidden);
      const i = focusables.indexOf(document.activeElement);
      let next;
      if (e.shiftKey) next = i <= 0 ? focusables[focusables.length - 1] : focusables[i - 1];
      else next = i === -1 || i >= focusables.length - 1 ? focusables[0] : focusables[i + 1];
      e.preventDefault();
      next.focus();
    }
  });
  // Swipe mezi fotkami
  (function () {
    let startX = null;
    el.lightbox.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    el.lightbox.addEventListener('touchend', (e) => {
      if (startX == null) return;
      const dx = e.changedTouches[0].clientX - startX;
      startX = null;
      if (Math.abs(dx) > 50) stepLightbox(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

  /* ===================== Karta: podpis ===================== */

  function createSignaturePad(canvas) {
    const ctx = canvas.getContext('2d');
    const strokes = []; // pole tahů; tah = pole bodů {x,y} v CSS px
    let current = null;
    let cssW = 0, cssH = 0;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      cssW = rect.width; cssH = rect.height;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    }
    function styleCtx(c) {
      c.lineWidth = 2.2;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      c.strokeStyle = '#111827';
    }
    function drawStroke(c, pts) {
      if (!pts.length) return;
      c.beginPath();
      c.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 1) c.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
      c.stroke();
    }
    function redraw() {
      ctx.clearRect(0, 0, cssW, cssH);
      styleCtx(ctx);
      strokes.forEach((s) => drawStroke(ctx, s));
    }
    function pos(e) {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    function onDown(e) {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
      current = [pos(e)];
      strokes.push(current);
      canvas.classList.add('active');
      styleCtx(ctx);
      drawStroke(ctx, current);
      if (typeof pad.onchange === 'function') pad.onchange();
    }
    function onMove(e) {
      if (!current) return;
      e.preventDefault();
      const p = pos(e);
      const last = current[current.length - 1];
      current.push(p);
      styleCtx(ctx);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    function onUp(e) {
      if (!current) return;
      e.preventDefault();
      current = null;
    }
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onUp);
    window.addEventListener('resize', resize);

    const pad = {
      onchange: null,
      hasInk: () => strokes.length > 0,
      clear() { strokes.length = 0; current = null; canvas.classList.remove('active'); redraw(); if (typeof pad.onchange === 'function') pad.onchange(); },
      destroy() { window.removeEventListener('resize', resize); },
      /** PNG data URL, šířka ≤ maxW px, bílé pozadí. */
      toDataUrl(maxW) {
        // Ořez na obsah s okrajem
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        strokes.forEach((s) => s.forEach((p) => {
          if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
        }));
        if (!isFinite(minX)) return '';
        const margin = 12;
        minX = Math.max(0, minX - margin); minY = Math.max(0, minY - margin);
        maxX = Math.min(cssW, maxX + margin); maxY = Math.min(cssH, maxY + margin);
        const w = Math.max(1, maxX - minX), hgt = Math.max(1, maxY - minY);
        const scale = Math.min(2, maxW / w); // až 2× pro ostrost, výsledná šířka ≤ maxW
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(w * scale));
        out.height = Math.max(1, Math.round(hgt * scale));
        const c = out.getContext('2d');
        c.fillStyle = '#ffffff';
        c.fillRect(0, 0, out.width, out.height);
        c.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
        styleCtx(c);
        strokes.forEach((s) => drawStroke(c, s));
        return out.toDataURL('image/png');
      },
    };
    requestAnimationFrame(resize);
    return pad;
  }

  function renderSign(ticket) {
    const card = el.cardSign;
    if (state.sig) { state.sig.destroy(); state.sig = null; }
    state.signUi = null;
    clear(card);

    // Uzavřenou zakázku už není co brát do opravy. Nepodepsané převzetí
    // u zakázky, která je dávno hotová, jen mate – kartu vůbec neukazujeme.
    const jeUzavrena = jeHotova(ticket);
    if (!ticket.intakeSignedAt && jeUzavrena) { card.hidden = true; return; }

    card.hidden = false;
    card.appendChild(h('h2', { class: 'card-title', id: 'signTitle', text: 'Převzetí do opravy' }));

    if (ticket.intakeSignedAt) {
      const done = h('div', { class: 'sig-done' });
      done.appendChild(h('div', { class: 'result result-ok' }, [icon('check'), h('div', {}, ['Podepsáno ' + fmtDateTime(ticket.intakeSignedAt)])]));
      if (ticket.intakeSignatureUrl) {
        done.appendChild(h('img', { class: 'sig-img', src: ticket.intakeSignatureUrl, alt: 'Váš podpis', loading: 'lazy' }));
      }
      card.appendChild(done);
      return;
    }

    card.appendChild(h('p', { class: 'card-sub', text: 'Podpisem potvrzujete převzetí zařízení do opravy dle příjmového protokolu.' }));
    // Kdo zakázku přijímá (servis s víc firmami): název, IČO a sídlo jako na zakázkovém listu.
    const svc = (state.data && state.data.service) || {};
    if (svc.ico || svc.sidlo) {
      const kdo = [str(svc.name), svc.ico ? 'IČO ' + str(svc.ico) : '', svc.sidlo ? 'sídlo ' + str(svc.sidlo) : ''].filter(Boolean).join(', ');
      card.appendChild(h('p', { class: 'card-sub', 'data-testid': 'portal-prijima', text: 'Zakázku přijímá: ' + kdo + '.' }));
    }

    // Souhlasy se SMS – dobrovolné, nic není předvyplněné. Znění musí
    // odpovídat zneniSouhlasu() v supabase/functions/_shared/smsSouhlas.ts
    // (server jiné nepřijme; hlídá test src/lib/smsSouhlas.test.ts).
    const nazev = ((state.data && state.data.service && state.data.service.name) || '').trim() || 'servisu';
    const zneni = {
      servisni: 'Souhlasím se zasíláním servisních SMS k mým zakázkám (stav opravy, vyzvednutí) od ' + nazev + '.',
      recenze: 'Souhlasím se zasláním SMS se žádostí o hodnocení služeb ' + nazev + '.',
      marketing: 'Souhlasím se zasíláním obchodních sdělení (nabídky, akce) formou SMS od ' + nazev + '.',
    };
    const souhlasy = {};
    const souhlasBox = h('fieldset', { class: 'souhlasy' }, h('legend', { class: 'souhlasy-title', text: 'Zprávy od servisu' }));
    Object.keys(zneni).forEach((druh) => {
      const vstup = h('input', { type: 'checkbox' });
      souhlasy[druh] = vstup;
      souhlasBox.appendChild(h('label', { class: 'sms-souhlas' }, [vstup, h('span', { text: zneni[druh] })]));
    });
    souhlasBox.appendChild(h('p', { class: 'sig-hint', text: 'Nepovinné. Souhlas můžete kdykoli odvolat odpovědí STOP nebo u servisu.' }));
    card.appendChild(souhlasBox);
    const canvas = h('canvas', { class: 'sig-pad', 'aria-label': 'Pole pro podpis – podepište se prstem nebo myší', role: 'img' });
    card.appendChild(h('div', { class: 'sig-pad-wrap' }, [canvas, h('p', { class: 'sig-hint', text: 'Podepište se prstem do rámečku.' })]));

    const clearBtn = h('button', { type: 'button', class: 'btn btn-secondary', text: 'Vymazat', disabled: true });
    const submitBtn = h('button', { type: 'button', class: 'btn btn-primary', text: 'Podepsat', disabled: true });
    card.appendChild(h('div', { class: 'btn-row' }, [submitBtn, clearBtn]));
    // Místo na chybu je v kartě vždy – při neúspěchu se jen naplní textem,
    // aby se kvůli hlášce nemusel překreslovat (a smazat) nakreslený podpis.
    const errBox = h('div', { class: 'inline-error', role: 'alert', hidden: !state.signError, text: state.signError || '' });
    card.appendChild(errBox);

    const pad = createSignaturePad(canvas);
    state.sig = pad;
    state.signUi = { canvas, pad, clearBtn, submitBtn, errBox };
    pad.onchange = () => {
      const ink = pad.hasInk();
      clearBtn.disabled = !ink || state.busy;
      submitBtn.disabled = !ink || state.busy;
      // Nová čára po chybě znamená nový pokus – stará hláška už neplatí.
      if (ink && state.signError) setSignError('');
    };
    clearBtn.addEventListener('click', () => pad.clear());
    submitBtn.addEventListener('click', async () => {
      if (!pad.hasInk() || state.busy) return;
      let dataUrl = '';
      let width = 600;
      // Zmenšuj, dokud PNG nevejde do limitu
      while (width >= 200) {
        dataUrl = pad.toDataUrl(width);
        if (dataUrl.length * 0.75 <= SIGNATURE_MAX_BYTES) break;
        width -= 100;
      }
      if (!dataUrl) return;
      setSignError('');
      submitBtn.textContent = 'Odesílám…';
      submitBtn.disabled = true;
      clearBtn.disabled = true;
      canvas.style.pointerEvents = 'none';
      const smsSouhlasy = {};
      Object.keys(souhlasy).forEach((druh) => { if (souhlasy[druh].checked) smsSouhlasy[druh] = zneni[druh]; });
      await doAction('sign', { signature: dataUrl, sms_souhlasy: smsSouhlasy });
    });
  }

  /**
   * Zobrazí (nebo schová) chybu u podpisu a vrátí kartu do ovladatelného stavu.
   * Záměrně NEpřekresluje kartu – nakreslený podpis by se ztratil a zákazník
   * by se po chybě sítě musel podepisovat znovu.
   */
  function setSignError(msg) {
    state.signError = msg || '';
    const ui = state.signUi;
    if (!ui) return;
    ui.errBox.textContent = state.signError;
    ui.errBox.hidden = !state.signError;
    ui.submitBtn.textContent = 'Podepsat';
    ui.canvas.style.pointerEvents = '';
    const ink = ui.pad.hasInk();
    ui.submitBtn.disabled = !ink || state.busy;
    ui.clearBtn.disabled = !ink || state.busy;
  }

  /* ===================== Akce (POST) ===================== */

  async function doAction(action, extra) {
    if (state.busy) return;
    state.busy = true;
    if (action === 'approve' || action === 'reject') { state.quoteError = ''; renderQuote(state.data.ticket); }
    try {
      const data = await request('POST', Object.assign({ action }, extra || {}));
      state.busy = false;
      state.quoteMode = 'idle';
      state.quoteError = '';
      state.signError = '';
      // Poznámku držíme jen do chvíle, než se opravdu odešle.
      if (action === 'reject') state.rejectNote = '';
      applyData(data, true);
      if (action === 'approve') toast('Nabídka schválena');
      else if (action === 'reject') toast('Nabídka zamítnuta');
      else if (action === 'sign') toast('Podpis uložen');
    } catch (e) {
      state.busy = false;
      const msg = e && e.message ? e.message : 'Akce se nezdařila.';
      if (action === 'sign') {
        if (e && e.status === 409) {
          // Podepsáno jinde. Načteme čerstvá data, která kartu překreslí na
          // „Podepsáno“; hlášku i tak ukážeme, aby karta neuvízla na „Odesílám…“,
          // kdyby obnovení dat neprošlo.
          setSignError('Zakázka už byla podepsána.');
          refresh(true);
        } else {
          // Chyba sítě nebo serveru: podpis zůstane nakreslený, jen odblokujeme tlačítka.
          setSignError(msg);
        }
      } else {
        state.quoteError = msg;
        if (e && e.status === 409) state.quoteMode = 'idle';
        renderQuote(state.data.ticket);
        if (e && e.status === 409) refresh(true);
      }
    }
  }

  /* ===================== Načtení a překreslení ===================== */

  /**
   * Odkaz bez podpisu – jen cesta k souboru.
   *
   * Fotky a podpis přicházejí jako podepsané odkazy, které se při každém
   * obnovení liší v query stringu, i když jde pořád o tentýž soubor. Pro
   * porovnávání, jestli se něco změnilo, je podstatná jen cesta.
   */
  function bezPodpisu(url) {
    if (typeof url !== 'string') return url;
    const q = url.indexOf('?');
    return q === -1 ? url : url.slice(0, q);
  }
  function bezPodpisuSeznam(list) {
    return Array.isArray(list) ? list.map(bezPodpisu) : list;
  }

  function fp(obj) { try { return JSON.stringify(obj); } catch (e) { return String(Math.random()); } }

  /** Překreslí karty; při tichém obnovení jen ty, jejichž data se změnila. */
  function applyData(data, force) {
    const first = !state.data;
    state.data = data;
    const ticket = data.ticket || {};
    const service = data.service || {};
    const payment = data.payment || null;

    const fps = {
      header: fp(service),
      // Stav nese i stav nabídky – odeslaná nabídka schová odhad ceny.
      status: fp([ticket.code, ticket.createdAt, ticket.expectedCompletionAt, ticket.deviceLabel, ticket.deviceFields, ticket.requestedRepair, ticket.status, ticket.progress, ticket.handoffMethod, ticket.handbackMethod, ticket.estimatedPrice, ticket.totalPrice, ticket.performedRepairs, ticket.quote && ticket.quote.status, ticket.locationNote, service.openingHours]),
      quote: fp(ticket.quote),
      price: fp([ticket.performedRepairs, ticket.discount, ticket.totalPrice, ticket.quote, payment, service.bankAccount, service.iban]),
      /* Otisk se počítá z cesty k souboru, ne z celého odkazu. Odkazy jsou
         podepsané a při každém obnovení dat (jednou za minutu) přijdou jiné –
         podle celého odkazu by se karta s fotkami překreslovala pořád dokola
         a zákazníkovi by mizel otevřený náhled. */
      photos: fp([ticket.photosBefore, ticket.photos].map(bezPodpisuSeznam)),
      // Uzavření zakázky kartu s podpisem schová. Jiná změna stavu ji překreslit
      // nesmí: zákazníkovi by zmizel rozkreslený podpis i zaškrtnuté souhlasy.
      sign: fp([ticket.intakeSignedAt, bezPodpisu(ticket.intakeSignatureUrl), jeHotova(ticket)]),
    };
    /* Nejčerstvější odkazy si schováme vždycky, i když se karta nepřekresluje –
       lightbox z nich bere obrázek až v okamžiku otevření. */
    state.fotky = {
      before: Array.isArray(ticket.photosBefore) ? ticket.photosBefore.filter(Boolean) : [],
      after: Array.isArray(ticket.photos) ? ticket.photos.filter(Boolean) : [],
    };

    const changed = (k) => first || force || state.fingerprints[k] !== fps[k];

    if (changed('header')) { renderHeader(service); renderContact(service); }
    if (changed('status')) renderStatus(ticket, service);
    // Nabídku nepřekreslujeme, když v ní zákazník právě něco potvrzuje – jen když se změnila data
    if (changed('quote')) {
      if (state.fingerprints.quote !== fps.quote) state.quoteMode = 'idle';
      renderQuote(ticket);
    }
    if (changed('price')) renderPrice(ticket, payment, service);
    if (changed('photos')) renderPhotos();
    // Podpis se překreslí jen při změně podpisu nebo uzavření zakázky. Schválení
    // nabídky (force) ho nechá být, jinak by zmizel rozkreslený podpis i souhlasy.
    if (first || state.fingerprints.sign !== fps.sign) {
      // Změnila se data → stará hláška o chybě už neplatí.
      if (state.fingerprints.sign !== fps.sign) state.signError = '';
      renderSign(ticket);
    }

    state.fingerprints = fps;
    el.offlineBanner.hidden = true;
    showView('content');
  }

  async function load() {
    if (!token) {
      showError('Odkaz není platný', 'V odkazu chybí kód zakázky. Použijte prosím odkaz ze zprávy od servisu.', false);
      return;
    }
    if (!CONFIG.supabaseUrl) {
      showError('Stránka není nastavená', 'Kontaktujte prosím servis.', false);
      return;
    }
    showView('loading');
    try {
      const data = await request('GET');
      applyData(data, true);
    } catch (e) {
      const status = e && e.status;
      if (status === 410) showExpired(e.data);
      else if (status === 404) showError('Odkaz není platný', 'Odkaz není platný nebo vypršel. Pokud potřebujete informace o zakázce, zavolejte prosím do servisu.', false);
      else if (status === 429) showError('Zkuste to za chvíli', e.message, true);
      else if (status === 0) showError('Jste offline', e.message, true);
      else showError('Něco se nepovedlo', e.message, true);
    }
  }

  /** Tiché obnovení dat na pozadí. */
  async function refresh(force) {
    if (!state.data || state.busy || !token) return;
    if (document.visibilityState !== 'visible' && !force) return;
    try {
      const data = await request('GET');
      if (state.busy) return;
      applyData(data, !!force);
    } catch (e) {
      if (e && e.status === 410) {
        showExpired(e.data);
        return;
      }
      if (e && e.status === 404) {
        showError('Odkaz není platný', 'Odkaz už není platný nebo vypršel. Pokud potřebujete informace o zakázce, zavolejte prosím do servisu.', false);
        return;
      }
      el.offlineBanner.hidden = false;
    }
  }

  function startTimer() {
    stopTimer();
    state.refreshTimer = setInterval(() => refresh(false), REFRESH_MS);
  }
  function stopTimer() {
    if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { refresh(false); startTimer(); }
    else stopTimer();
  });
  window.addEventListener('online', () => refresh(false));

  el.retryBtn.addEventListener('click', () => load());

  /* Kompaktní lišta po odscrollování hlavičky */
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      const visible = entries[0].isIntersecting;
      const show = !visible && !el.viewContent.hidden;
      el.topbar.classList.toggle('show', show);
      el.topbar.setAttribute('aria-hidden', show ? 'false' : 'true');
    }, { threshold: 0 });
    io.observe(el.hdr);
  }

  load();
  startTimer();
})();
