/**
 * Proxy pro veřejné API Jobi na api.appjobi.com.
 *
 * Dělá dvě věci:
 *   1. Překládá hezké cesty (/v1/catalog) na adresy edge funkcí
 *      (/functions/v1/public-catalog), aby se adresa dala do budoucna
 *      změnit bez zásahu do webů zákazníků.
 *   2. Cachuje čtení na hraně. Cache Rule z ovládacího panelu se sem
 *      použít nedá – poddotaz míří na cizí doménu (supabase.co), na kterou
 *      se pravidla téhle zóny nevztahují. Proto Cache API přímo tady.
 *
 * Zápis (/v1/write) se nikdy necachuje a jde rovnou dál i s tokenem.
 * Objednávky (/v1/orders) taky ne – ani GET: odpověď patří tokenu
 * z hlavičky Authorization, kterou cache nerozlišuje. Uložená odpověď by
 * se pak vrátila komukoli, kdo zná external_id. Totéž faktury
 * (/v1/invoices…) – faktury, PDF i tisknutelné HTML patří tokenu.
 */

const PUVOD = "https://ijtvcgolsdsrquqbvjrz.supabase.co";

const MAPA = {
  "/v1/catalog": "/functions/v1/public-catalog",
  "/v1/inventory": "/functions/v1/public-inventory",
  "/v1/embed.js": "/functions/v1/public-embed",
  "/v1/booking": "/functions/v1/public-booking",
  "/v1/booking.js": "/functions/v1/public-booking/embed.js",
  "/v1/write": "/functions/v1/api-write",
  "/v1/orders": "/functions/v1/api-orders",
  "/v1/invoices": "/functions/v1/api-invoices",
  "/v1/invoices/status": "/functions/v1/api-invoices/status",
  "/v1/invoices/pdf": "/functions/v1/api-invoices/pdf",
  "/v1/invoices/html": "/functions/v1/api-invoices/html",
  "/v1/order-form": "/functions/v1/public-order-form",
  "/v1/order-form.js": "/functions/v1/public-order-form/embed.js",
  "/v1/openapi.json": "/functions/v1/public-docs",
};

/** CSP tisknutelné faktury: izolovaný původ, jen vložené styly, písma a obrázky (data:) a měřicí skript dokladu. */
const CSP_FAKTURY = "sandbox allow-scripts allow-modals; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

/** Cesty, které jdou na původ vždy přímo, i s GET a hlavičkou Authorization. */
const BEZ_CACHE = new Set(["/v1/orders", "/v1/invoices", "/v1/invoices/status", "/v1/invoices/pdf", "/v1/invoices/html"]);

/**
 * Vykreslená dokumentace. Servíruje ji Worker, ne edge funkce: Supabase
 * přepisuje edge funkcím Content-Type text/html na text/plain, aby na
 * *.supabase.co nešlo hostovat cizí stránky.
 *
 * Redoc, ne Swagger UI – Redoc nemá tlačítko „vyzkoušet“. U čtení by
 * nevadilo, je veřejné, ale u zápisu by lidi vkládali svůj token do
 * cizí stránky.
 */
const STRANKA_DOKUMENTACE = `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>API Jobi</title>
  <link rel="icon" href="data:,">
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    #cekam { padding: 40px; color: #667; font-size: 15px; }
  </style>
</head>
<body>
  <div id="cekam">Načítám dokumentaci…</div>
  <div id="redoc"></div>
  <script src="https://cdn.redoc.ly/redoc/v2.5.0/bundles/redoc.standalone.js"></script>
  <script>
    Redoc.init(
      "/v1/openapi.json",
      {
        expandResponses: "200",
        nativeScrollbars: true,
        theme: { colors: { primary: { main: "#0E7C6B" } } },
      },
      document.getElementById("redoc"),
      function () { var c = document.getElementById("cekam"); if (c) { c.remove(); } }
    );
  </script>
</body>
</html>`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, idempotency-key, if-none-match, cache-control, pragma",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Expose-Headers": "etag, retry-after, idempotency-replayed, x-jobi-cache",
};

function json(telo, status) {
  return new Response(JSON.stringify(telo), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * Adresář zákazníků pro telefon (CardDAV). Brána Supabase metody PROPFIND
 * a REPORT nepustí, proto se požadavek přepošle edge funkci `kontakty` jako
 * POST a metoda, cesta, Depth a přihlášení jdou v hlavičkách X-Dav-*.
 * Odpověď (207 Multi-Status, vizitky) se vrací beze změny a nikdy necachuje.
 */
async function kartyDav(request, url) {
  const hlavicky = new Headers({
    "X-Dav-Method": request.method,
    "X-Dav-Path": url.pathname,
    "X-Dav-Depth": request.headers.get("Depth") ?? "0",
    "Content-Type": request.headers.get("Content-Type") || "application/xml",
  });
  const prihlaseni = request.headers.get("Authorization");
  if (prihlaseni) hlavicky.set("X-Dav-Authorization", prihlaseni);
  const telo = ["PROPFIND", "REPORT"].includes(request.method) ? await request.text() : undefined;
  const odpoved = await fetch(`${PUVOD}/functions/v1/kontakty`, { method: "POST", headers: hlavicky, body: telo });
  const ven = new Headers();
  for (const k of ["Content-Type", "DAV", "Allow", "ETag", "WWW-Authenticate"]) {
    const v = odpoved.headers.get(k);
    if (v) ven.set(k, v);
  }
  ven.set("Cache-Control", "no-store");
  return new Response(request.method === "HEAD" ? null : odpoved.body, { status: odpoved.status, headers: ven });
}

/**
 * Plánované spouštění hlídačů (Cron Triggers tohoto Workeru).
 *
 * GitHub plánované běhy (`on: schedule`) škrtí: hlídač s cronem každých
 * 15 minut proběhl za dva dny 7× místo ~190 (blue team audit 8. 12. 2026).
 * Ruční spuštění (workflow_dispatch) GitHub neškrtí, takže ho sem posílá
 * Cloudflare Cron Trigger, který chodí spolehlivě a zdarma.
 *
 * Nastavení (Cloudflare → Workers → jobi-api → Settings):
 *   Triggers → Cron Triggers: oba výrazy z PLAN_HLIDACU níže (každých 15 a 10 minut).
 *   Variables and Secrets → GITHUB_DISPATCH_TOKEN (Secret): fine-grained token
 *     jen pro repozitář alexpapillier-lab/jobi, oprávnění „Actions: Read and write“.
 * Bez tokenu se nic nespouští a do logu Workeru jde chyba. Že hlídač opravdu
 * běží, hlídá zvlášť alerts-check (heartbeat v hlidac_behy).
 */
const REPO_GITHUB = "alexpapillier-lab/jobi";
const PLAN_HLIDACU = {
  "*/15 * * * *": ["hlidac.yml"],
  "*/10 * * * *": ["uptime.yml"],
};

async function spustWorkflow(env, soubor, f = fetch) {
  const token = env && env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    console.error(`[cron] Chybí secret GITHUB_DISPATCH_TOKEN – ${soubor} se nespustil.`);
    return false;
  }
  try {
    const res = await f(`https://api.github.com/repos/${REPO_GITHUB}/actions/workflows/${soubor}/dispatches`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "jobi-api-worker",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    if (res.status !== 204) {
      const text = await res.text().catch(() => "");
      console.error(`[cron] ${soubor}: GitHub HTTP ${res.status} ${text.slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[cron] ${soubor}: ${e && e.message ? e.message : e}`);
    return false;
  }
}

/* ---------- Weby servisů: <adresa servisu>.appjobi.com ---------- */

/** Subdomény, které web servisu být nemůžou (úplný seznam hlídá public-site). */
/**
 * Subdomény, které NEJSOU weby servisů. Route *.appjobi.com/* chytá všechny
 * subdomény; co tady chybí, vezme Worker jako adresu servisu a vrátí 404
 * „Web není k dispozici“ (takhle 22. 12. 2026 přestalo fungovat
 * capture.appjobi.com). PŘED přidáním nové subdomény ji sem doplňte.
 * Seznam je stejný jako REZERVOVANE_ADRESY v _shared/webServisu/nastaveni.ts,
 * shodu hlídá test.
 */
const NE_WEB = new Set([
  "www", "api", "capture", "app", "admin", "administrace", "servis", "servisadmin", "status", "mail", "email",
  "smtp", "imap", "mx", "ftp", "cdn", "static", "assets", "img", "media", "files", "upload", "download", "docs",
  "jobidocs", "napoveda", "help", "podpora", "support", "blog", "web", "weby", "test", "staging", "stage", "dev",
  "demo", "beta", "preview", "sandbox", "login", "prihlaseni", "auth", "sso", "ucet", "account", "jobi", "appjobi",
  "portal", "rezervace", "objednavka", "objednavky", "overeni", "foto", "fotky", "platby", "pay", "billing",
  "fakturace", "webhook", "webhooks", "ws", "db", "supabase", "git", "vpn", "internal", "interni", "root", "z", "ns",
  "ns1", "ns2", "autodiscover", "autoconfig",
]);
const DOMENA_WEBU = ".appjobi.com";

/** Adresa servisu z hostitele, nebo null (api.appjobi.com, cizí hostitel, víc úrovní). */
function slugWebu(hostname) {
  const h = hostname.toLowerCase();
  if (!h.endsWith(DOMENA_WEBU)) return null;
  const slug = h.slice(0, -DOMENA_WEBU.length);
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) || NE_WEB.has(slug)) return null;
  return slug;
}

const HLAVICKY_WEBU = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

function stranka404() {
  return new Response(
    '<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Web není k dispozici</title><body style="font:16px/1.5 system-ui,sans-serif;margin:15vh auto;max-width:30em;padding:0 24px;color:#15171b"><h1 style="font-size:22px">Tenhle web teď není k dispozici</h1><p style="color:#62666e">Adresa neexistuje, nebo servis svůj web ještě nezveřejnil.</p></body></html>',
    { status: 404, headers: { ...HLAVICKY_WEBU, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } },
  );
}

/**
 * Web servisu. HTML skládá edge funkce public-site; Supabase ho posílá jako
 * text/plain, takže typ a CSP (z hlavičky X-Jobi-Csp) nastavuje až Worker.
 *
 * Cesty: úvod, /sitemap.xml a /oprava/<model>. Do cache jde jedna odpověď na
 * cestu (klíč bez dotazu, ať se nedá tříštit parametry); 404 se neukládá. Cache obejít nejde – tvrdé obnovení v prohlížeči návštěvníka
 * k původu nechodí, změna nastavení se projeví do pěti minut.
 */
async function webServisu(request, url, slug, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Podporováno je jen GET", { status: 405, headers: HLAVICKY_WEBU });
  }
  const cesta = url.pathname;

  // Písma z marketingového webu pod stejným původem (CSP webu: font-src 'self').
  const font = /^\/_jobi\/fonts\/([a-z0-9-]+\.woff2)$/.exec(cesta);
  if (font) {
    const r = await fetch(`https://appjobi.com/fonts/${font[1]}`, { cf: { cacheEverything: true, cacheTtl: 86400 } });
    if (!r.ok) return new Response(null, { status: 404 });
    return new Response(r.body, { headers: { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
  }
  if (cesta === "/robots.txt") {
    return new Response(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
  }
  const sitemap = cesta === "/sitemap.xml";
  if (cesta !== "/" && !sitemap && !/^\/oprava\/[a-z0-9-]{1,80}$/.test(cesta)) return stranka404();

  const cache = caches.default;
  const klic = new Request(`${url.origin}${cesta}`, { method: "GET" });
  let odpoved = await cache.match(klic);
  const zCache = Boolean(odpoved);

  if (!odpoved) {
    const puvodni = await fetch(`${PUVOD}/functions/v1/public-site?service=${encodeURIComponent(slug)}&path=${encodeURIComponent(cesta)}`, { method: "GET" });
    if (puvodni.status === 404) return stranka404();
    if (!puvodni.ok || puvodni.headers.get(sitemap ? "X-Jobi-Xml" : "X-Jobi-Html") !== "1") {
      return new Response("Web se teď nepodařilo načíst. Zkuste to za chvíli.", {
        status: puvodni.status === 429 ? 429 : 503,
        headers: { ...HLAVICKY_WEBU, "Content-Type": "text/plain; charset=utf-8", "Retry-After": "30", "Cache-Control": "no-store" },
      });
    }
    odpoved = new Response(puvodni.body, {
      status: 200,
      headers: sitemap
        ? { ...HLAVICKY_WEBU, "Content-Type": "application/xml; charset=utf-8", "Content-Security-Policy": "default-src 'none'", "Cache-Control": "public, max-age=300" }
        : {
          ...HLAVICKY_WEBU,
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": puvodni.headers.get("X-Jobi-Csp") || "default-src 'none'; style-src 'unsafe-inline'",
          "Cache-Control": "public, max-age=300",
        },
    });
    ctx.waitUntil(cache.put(klic, odpoved.clone()).catch(() => {}));
  }

  const hlavicky = new Headers(odpoved.headers);
  hlavicky.set("X-Jobi-Cache", zCache ? "HIT" : "MISS");
  return new Response(request.method === "HEAD" ? null : odpoved.body, { status: 200, headers: hlavicky });
}

export default {
  async scheduled(event, env, ctx) {
    const soubory = PLAN_HLIDACU[event.cron] ?? [];
    if (soubory.length === 0) console.error(`[cron] Neznámý plán ${event.cron}`);
    ctx.waitUntil(Promise.all(soubory.map((s) => spustWorkflow(env, s))));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cesta = url.pathname.replace(/\/+$/, "") || "/";

    // Weby servisů běží na <adresa>.appjobi.com (route *.appjobi.com/*).
    // Všechno ostatní níže patří api.appjobi.com.
    const web = slugWebu(url.hostname);
    if (web) return webServisu(request, url, web, ctx);
    // Route *.appjobi.com/* chytí i www a další vlastní subdomény jobi. Ty
    // Worker neobsluhuje – pustí je dál na jejich původ beze změny, i kdyby
    // jim v panelu chyběla výjimka z route.
    const hostitel = url.hostname.toLowerCase();
    if (hostitel.endsWith(DOMENA_WEBU) && hostitel !== "api.appjobi.com") return fetch(request);

    // CardDAV: iPhone hledá /.well-known/carddav, pak mluví s /carddav/…
    if (cesta === "/.well-known/carddav") {
      return new Response(null, { status: 301, headers: { Location: "/carddav/" } });
    }
    if (cesta === "/carddav" || cesta.startsWith("/carddav/")) {
      return kartyDav(request, url);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (cesta === "/v1/docs") {
      return new Response(STRANKA_DOKUMENTACE, {
        headers: {
          ...CORS,
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    const cil = MAPA[cesta];
    if (!cil) {
      return json({ error: "Neznámá cesta", known: Object.keys(MAPA) }, 404);
    }

    const adresa = new URL(PUVOD + cil);
    adresa.search = url.search;

    // Objednávky: vždy na původ (i GET), i s hlavičkou Authorization.
    if (BEZ_CACHE.has(cesta)) {
      const odpoved = await fetch(new Request(adresa.toString(), request));
      const hlavicky = new Headers(odpoved.headers);
      for (const [k, v] of Object.entries(CORS)) hlavicky.set(k, v);
      hlavicky.set("Cache-Control", "no-store");
      hlavicky.set("X-Jobi-Cache", "BYPASS");
      // Tisknutelná faktura: Supabase HTML z edge funkcí přepisuje na
      // text/plain. Funkce ho označí hlavičkou a pošle CSP sandbox, takže
      // dokument běží v izolovaném původu a k api.appjobi.com se nedostane.
      if (cesta === "/v1/invoices/html" && odpoved.ok && odpoved.headers.get("X-Jobi-Html") === "1") {
        hlavicky.set("Content-Type", "text/html; charset=utf-8");
        hlavicky.set("Content-Security-Policy", CSP_FAKTURY);
        hlavicky.set("X-Content-Type-Options", "nosniff");
      }
      return new Response(odpoved.body, { status: odpoved.status, headers: hlavicky });
    }

    // Zápis: proxy beze změny, i s hlavičkami Authorization a Idempotency-Key.
    if (request.method === "POST") {
      return fetch(new Request(adresa.toString(), request));
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "Podporováno je jen GET, HEAD a POST" }, 405);
    }

    const cache = caches.default;
    // Klíč MUSÍ být adresa z vlastní zóny (api.appjobi.com), ne ta na
    // supabase.co. Cache API klíčuje jen v rámci zóny a cizí doménu tiše
    // neuloží – projevilo se to tak, že X-Jobi-Cache hlásilo pořád MISS.
    // Hlavičky klienta se do klíče neberou, jinak by se cache tříštila.
    const klic = new Request(url.toString(), { method: "GET" });

    // „Cache-Control: no-cache“ v požadavku (posílá ho prohlížeč při tvrdém
    // obnovení, tlačítko Vyzkoušet v aplikaci a public-webhook-ping po
    // uložení ceníku) znamená: nečíst z paměti, dojít k původu a uloženou
    // odpověď nahradit. Bez toho se skrytý model držel v cache až pět minut
    // a vypadalo to, že vypnutí nefunguje. Obnovení prochází stejným
    // limitem jako každé jiné čtení, takže se s ním nedá cache shazovat.
    const rezimKlienta = `${request.headers.get("Cache-Control") ?? ""} ${request.headers.get("Pragma") ?? ""}`;
    const obnovit = /no-cache|no-store/i.test(rezimKlienta);

    let potiz = "";
    let odpoved = obnovit ? undefined : await cache.match(klic);
    // cf-cache-status na to nestačí – ten mluví o edge cache Cloudflare,
    // ne o téhle. Vlastní hlavička je jediný způsob, jak zvenku poznat,
    // jestli Worker odpověděl z paměti, nebo si došel k původu.
    let zCache = Boolean(odpoved);

    if (!odpoved) {
      // If-None-Match se dál schválně NEposílá: původ by vrátil 304 bez těla
      // a do cache by se uložila prázdná odpověď.
      const puvodni = await fetch(adresa.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
      });

      // Supabase sám sedí za Cloudflare, takže jeho odpovědi nesou cookie
      // __cf_bm. Cache API odpověď se Set-Cookie tiše neuloží – put projde
      // bez chyby, ale match ji pak nikdy nenajde. Do ceníku ta cookie
      // stejně nepatří: platí pro doménu supabase.co, takže by ji prohlížeč
      // návštěvníka cizího webu zahodil, a sledovací cookie posílat lidem
      // na cizí web není v pořádku ani tak.
      const hlavickyPuvodu = new Headers(puvodni.headers);
      hlavickyPuvodu.delete("Set-Cookie");
      // Tělo z fetch je už rozbalené, ale hlavička Content-Encoding: gzip
      // z původu zůstává. Kdyby šla dál, runtime by tělo znovu zabalil
      // a hrana Cloudflare by ho pro klienta bez komprese (curl bez
      // --compressed, jiní integrátoři) zase rozbalovala – po dávkách
      // s pauzami, 358 kB ceníku pak teklo 10–55 s místo 1 s. Bez hlavičky
      // Worker posílá holé tělo a kompresi pro gzip/br klienty si udělá
      // hrana sama. Content-Length patří k zabalenému tělu, takže taky pryč.
      hlavickyPuvodu.delete("Content-Encoding");
      hlavickyPuvodu.delete("Content-Length");
      odpoved = new Response(puvodni.body, {
        status: puvodni.status,
        statusText: puvodni.statusText,
        headers: hlavickyPuvodu,
      });
      // Chyby (404, 429, 503) se necachují – jinak by 429 z jednoho útoku
      // odstavilo ceník všem na pět minut.
      if (odpoved.ok) {
        // Zápis se čeká schválně a jeho výsledek jde do hlavičky – jinak
        // se nepozná, jestli cache tiše nezahazuje. Selhání nesmí shodit
        // odpověď, nanejvýš přijdeme o zrychlení.
        try {
          await cache.put(klic, odpoved.clone());
        } catch (e) {
          potiz = String(e && e.message ? e.message : e).slice(0, 120);
        }
      }
    }

    // Podmíněný dotaz vyřídíme z uložené odpovědi.
    const etag = odpoved.headers.get("ETag");
    const klientMa = request.headers.get("If-None-Match");
    if (etag && klientMa === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ...CORS,
          ETag: etag,
          "Cache-Control": odpoved.headers.get("Cache-Control") ?? "",
          "X-Jobi-Cache": zCache ? "HIT" : obnovit ? "REFRESH" : "MISS",
        },
      });
    }

    const hlavicky = new Headers(odpoved.headers);
    // Odpovědi uložené verzí 8 a starší ještě nesou Content-Encoding
    // z původu – viz výše. Mazat i tady, ať je rychlé i to, co v cache už je.
    hlavicky.delete("Content-Encoding");
    hlavicky.delete("Content-Length");
    for (const [k, v] of Object.entries(CORS)) hlavicky.set(k, v);
    hlavicky.set("X-Jobi-Cache", zCache ? "HIT" : obnovit ? "REFRESH" : "MISS");
    hlavicky.set("X-Jobi-Verze", "10");
    hlavicky.set("X-Jobi-Zapis", potiz || (zCache ? "-" : "ok"));

    return new Response(request.method === "HEAD" ? null : odpoved.body, {
      status: odpoved.status,
      headers: hlavicky,
    });
  },
};
