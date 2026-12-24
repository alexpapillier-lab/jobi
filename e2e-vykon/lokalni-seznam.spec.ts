import { test, type Browser, type Page } from "@playwright/test";

/**
 * Měření rychlosti seznamu a detailu zakázek proti LOKÁLNÍMU Supabase se
 * syntetickými daty (e2e-vykon/data-lokalni.sql: 6 500 zakázek, historie,
 * komentáře, 3 pobočky). Nic neověřuje proti rozpočtu – vypíše mediány
 * a jeden řádek „PRUCHOD {…}“ na průchod (pro střídané měření před/po).
 *
 * Postup (místně):
 *   1. supabase start, e2e/seed-lokalni.sql, e2e-vykon/data-lokalni.sql,
 *      supabase functions serve (seznam servisů jde přes services-list),
 *   2. web sestavit proti lokálnímu Supabase (VITE_SUPABASE_URL, …):
 *      npx vite build --config vite.config.web.ts
 *      a pustit dist-web na portu VYKON_PORT (python3 -m http.server …),
 *   3. VYKON_LOKALNI=1 E2E_PASSWORD=… VYKON_PORT=… \
 *      npx playwright test -c playwright.vykon.config.ts lokalni-seznam
 *
 * Měří (časy z performance.now() ve stránce; první řádek a konec načítání
 * z MutationObserveru – Playwright si prvku při vytíženém vlákně všimne
 * o stovky ms později):
 *   – první řádek po přihlášení a celé načtení (klid sítě, zmizí „Načítají
 *     se starší zakázky“),
 *   – přepnutí záložky Dokončené, hledání (od posledního úhozu po vykreslení
 *     výsledku) a nejdelší úhoz,
 *   – otevření detailu (tlačítko Upravit, pak klid sítě),
 *   – u každé fáze počet a objem požadavků na Supabase a které adresy se opakují.
 * Volitelně: VYKON_CPU (zpomalení CPU, výchozí 4×), VYKON_LATENCE (ms přidané
 * ke každému požadavku – lokálně síť latenci nemá), VYKON_PRUBEH=1 (časová osa
 * požadavků při načtení), VYKON_PROFIL=<soubor> (CPU profil načtení),
 * VYKON_ZASOBNIK=<část adresy> (odkud se dotaz volá; sestavení bez minifikace).
 */

const UCET = process.env.VYKON_UCET ?? "e2e@jobi.test";
const HESLO = process.env.E2E_PASSWORD ?? "";
const SERVIS = "882beee7-4564-4d10-8ac6-16dc19240b57";
const PRUCHODU = Number(process.env.VYKON_PRUCHODU ?? 5);
const CPU = Number(process.env.VYKON_CPU ?? 4);
const LATENCE = Number(process.env.VYKON_LATENCE ?? 0);

const SLEDOVAC = () => {
  const w = ((window as any).__vykon = { rozdelano: 0, posledni: performance.now(), log: [] as { u: string; b: number; ms: number; s: number }[] });
  // Kdy se na stránce objeví / zmizí jednotlivé stavy (jen pro VYKON_PRUBEH).
  const udalosti: Record<string, number> = ((window as any).__udalosti = {});
  const sleduj = () => {
    const txt = document.body?.innerText ?? "";
    const zn: Record<string, boolean> = {
      prihlaseni: !!document.querySelector('input[type="password"]'),
      nacitaniStatusu: txt.includes("Načítání statusů"),
      nacitaniZakazek: txt.includes("Načítání zakázek"),
      seznam: !!document.querySelector('[data-tour="orders-list"]'),
      prvniKod: /VY\d{6}/.test(document.querySelector('[data-tour="orders-list"]')?.textContent ?? ""),
      castecne: txt.includes("Načítají se starší zakázky"),
    };
    for (const [k, v] of Object.entries(zn)) {
      const klic = k + (v ? "+" : "-");
      if (!(klic in udalosti) && (v || (k + "+") in udalosti)) udalosti[klic] = performance.now();
    }
  };
  new MutationObserver(sleduj).observe(document, { subtree: true, childList: true, characterData: true });
  const puvodni = window.fetch;
  window.fetch = async (...a: Parameters<typeof fetch>) => {
    const url = String(typeof a[0] === "string" ? a[0] : (a[0] as Request)?.url ?? "");
    const nas = url.includes("/rest/v1/") || url.includes("/functions/v1/");
    const t0 = performance.now();
    if (nas) w.rozdelano += 1;
    // Odkud dotaz přišel (jen pro hledání zdvojených dotazů, sestavení bez minifikace).
    if (nas && (window as any).__zasobnik && url.includes((window as any).__zasobnik))
      ((window as any).__zasobniky ??= []).push((new Error().stack ?? "").split("\n").slice(2, 9).map((r) => r.trim().replace(/\(?http:\/\/[^)]*\/assets\//, "").replace(/\)$/, "")).join(" < "));
    try {
      const o = await puvodni(...a);
      if (nas) {
        const u = new URL(url);
        const klic = u.pathname.replace(/^\/(rest|functions)\/v1\//, "") + (u.searchParams.get("select") ? "?select=" + (u.searchParams.get("select") ?? "").slice(0, 40) : "");
        o.clone().arrayBuffer().then((b) => w.log.push({ u: klic, b: b.byteLength, ms: performance.now() - t0, s: t0 })).catch(() => {});
      }
      return o;
    } finally {
      if (nas) { w.rozdelano -= 1; w.posledni = performance.now(); }
    }
  };
};

const ted = (page: Page) => page.evaluate(() => performance.now());
const klidSite = (page: Page) =>
  page.evaluate(async () => {
    const w = (window as any).__vykon;
    const start = performance.now();
    for (;;) {
      if (w.rozdelano === 0 && performance.now() - w.posledni > 600) return w.posledni as number;
      if (performance.now() - start > 120_000) return performance.now();
      await new Promise((r) => setTimeout(r, 30));
    }
  });
const vezmiLog = (page: Page) =>
  page.evaluate(() => { const w = (window as any).__vykon; const l = w.log; w.log = []; return l as { u: string; b: number; ms: number }[]; });
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

type Faze = { ms: number; dotazu: number; kB: number; adresy: Record<string, number> };
const shrn = (ms: number, log: { u: string; b: number }[]): Faze => {
  const adresy: Record<string, number> = {};
  for (const l of log) adresy[l.u] = (adresy[l.u] ?? 0) + 1;
  return { ms: Math.round(ms), dotazu: log.length, kB: Math.round(log.reduce((s, l) => s + l.b, 0) / 1024), adresy };
};

async function pruchod(browser: Browser) {
  const ctx = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  // Lokální Supabase odpovídá bez latence sítě; VYKON_LATENCE (ms) ji přidá ke každému požadavku.
  if (LATENCE > 0) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: LATENCE, downloadThroughput: -1, uploadThroughput: -1 });
  }
  try {
    await page.addInitScript(SLEDOVAC);
    if (process.env.VYKON_ZASOBNIK) await page.addInitScript((z) => { (window as any).__zasobnik = z; }, process.env.VYKON_ZASOBNIK);
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), ["jobsheet_active_service_id_v1", SERVIS]);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill(UCET);
    await page.locator('input[type="password"]').first().fill(HESLO);
    await vezmiLog(page);

    const seznam = page.locator('[data-tour="orders-list"]');
    const radek = seznam.locator("text=/^VY\\d{6}$/");

    // 1) Přihlášení → první řádek → klid sítě
    const profil = process.env.VYKON_PROFIL;
    if (profil) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    let t0 = await ted(page);
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await radek.first().waitFor({ state: "visible", timeout: 120_000 });
    // Čas z MutationObserveru ve stránce: Playwright si prvku při vytíženém
    // vlákně všimne o stovky ms později.
    const prvniPw = (await ted(page)) - t0;
    const prvni = (await page.evaluate(() => (window as any).__udalosti["prvniKod+"] as number | undefined) ?? t0 + prvniPw) - t0;
    if (profil) {
      await klidSite(page);
      const { profile } = await cdp.send("Profiler.stop");
      (await import("node:fs")).writeFileSync(profil, JSON.stringify(profile));
    }
    const konec = Math.max(await klidSite(page), await page.evaluate(() => ((window as any).__udalosti["castecne-"] as number | undefined) ?? 0));
    const logNacteni = await vezmiLog(page);
    if (process.env.VYKON_PRUBEH) {
      console.log(`PRUBEH prvni=${Math.round(prvni)}`);
      const u = await page.evaluate(() => (window as any).__udalosti as Record<string, number>);
      for (const [k, v] of Object.entries(u).sort((a, b) => a[1] - b[1])) console.log(`PRUBEH ${Math.round(v - t0)}\tUDALOST ${k}`);
      for (const l of [...logNacteni].sort((a, b) => a.s - b.s))
        console.log(`PRUBEH ${Math.round(l.s - t0)}\t+${Math.round(l.ms)}\t${Math.round(l.b / 1024)}kB\t${l.u}`);
    }
    const nacteni = shrn(konec - t0, logNacteni);

    // 2) Přepnutí záložky Dokončené
    const prvniKod = await radek.first().textContent();
    t0 = await ted(page);
    await page.locator('[data-tour="orders-groups"]').getByText(/^Dokončené/).first().click();
    await page.waitForFunction((k) => {
      const el = document.querySelector('[data-tour="orders-list"]');
      const m = el?.textContent?.match(/VY\d{6}/);
      return !!m && m[0] !== k;
    }, prvniKod, { timeout: 60_000 });
    const filtrVidet = (await ted(page)) - t0;
    const filtrKonec = await klidSite(page);
    const filtr = shrn(Math.max(filtrVidet, filtrKonec - t0), await vezmiLog(page));
    await page.locator('[data-tour="orders-groups"]').getByText(/^Vše/).first().click();
    await klidSite(page);
    await vezmiLog(page);

    // 3) Hledání „Dvořák 1“ – od posledního úhozu po vykreslení výsledku a klid sítě
    const hledani = page.getByPlaceholder(/^(Vyhledávání…|Hledat číslo, zákazníka, zařízení…)$/).first();
    await hledani.click();
    let uhoz = 0;
    for (const zn of "Dvořák 1") {
      const a = await ted(page);
      await page.keyboard.type(zn);
      uhoz = Math.max(uhoz, await page.evaluate(async (t) => {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return performance.now() - t;
      }, a));
    }
    t0 = await ted(page);
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-tour="orders-list"]');
      return !!el && /Dvořák 1/.test(el.textContent ?? "") && !/Novák/.test(el.textContent ?? "");
    }, null, { timeout: 60_000 });
    const hledVidet = (await ted(page)) - t0;
    const hledKonec = await klidSite(page);
    const hled = { ...shrn(Math.max(hledVidet, hledKonec - t0), await vezmiLog(page)), uhoz: Math.round(uhoz) };
    await hledani.fill("");
    await klidSite(page);
    await vezmiLog(page);

    // 4) Detail první zakázky
    t0 = await ted(page);
    await radek.first().click();
    await page.locator('[data-tour="detail-upravit"]').first().waitFor({ state: "visible", timeout: 60_000 });
    const detailVidet = (await ted(page)) - t0;
    const detailKonec = await klidSite(page);
    const detail = { ...shrn(detailKonec - t0, await vezmiLog(page)), viditelny: Math.round(detailVidet) };
    if (process.env.VYKON_ZASOBNIK) console.log("ZASOBNIKY\n" + (await page.evaluate(() => ((window as any).__zasobniky ?? []).join("\n"))));

    return { prvni: Math.round(prvni), nacteni, filtr, hled, detail };
  } finally {
    await ctx.close();
  }
}

test("lokální měření seznamu a detailu zakázek", async ({ browser }, info) => {
  test.skip(!process.env.VYKON_LOKALNI || !HESLO, "Jen ručně proti lokálnímu Supabase (VYKON_LOKALNI=1).");
  test.setTimeout(20 * 60_000);
  const p = [];
  for (let i = 0; i < PRUCHODU; i++) {
    const x = await pruchod(browser);
    p.push(x);
    // Jeden řádek na průchod – pro skládání střídaných běhů (A/B).
    console.log("PRUCHOD " + JSON.stringify({ prvni: x.prvni, cele: x.nacteni.ms, dotazu: x.nacteni.dotazu, kB: x.nacteni.kB, filtr: x.filtr.ms, hledani: x.hled.ms, uhoz: x.hled.uhoz, detail: x.detail.viditelny, detailKlid: x.detail.ms, detailDotazu: x.detail.dotazu }));
  }
  const m = (f: (x: (typeof p)[number]) => number) => Math.round(median(p.map(f)));
  const vysledek = {
    pruchodu: PRUCHODU,
    cpu: CPU,
    median: {
      prvniRadekMs: m((x) => x.prvni),
      celeNacteniMs: m((x) => x.nacteni.ms),
      nacteniDotazu: m((x) => x.nacteni.dotazu),
      nacteniKB: m((x) => x.nacteni.kB),
      filtrMs: m((x) => x.filtr.ms),
      filtrDotazu: m((x) => x.filtr.dotazu),
      hledaniMs: m((x) => x.hled.ms),
      hledaniUhozMs: m((x) => x.hled.uhoz),
      hledaniDotazu: m((x) => x.hled.dotazu),
      detailViditelnyMs: m((x) => x.detail.viditelny),
      detailKlidMs: m((x) => x.detail.ms),
      detailDotazu: m((x) => x.detail.dotazu),
      detailKB: m((x) => x.detail.kB),
    },
    adresy: { nacteni: p[0].nacteni.adresy, filtr: p[0].filtr.adresy, hledani: p[0].hled.adresy, detail: p[0].detail.adresy },
  };
  console.log(JSON.stringify(vysledek, null, 2));
  await info.attach("lokalni-seznam.json", { body: JSON.stringify({ ...vysledek, pruchody: p }, null, 2), contentType: "application/json" });
});
