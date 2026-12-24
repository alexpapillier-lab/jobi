import { test, expect, type Page } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import { pripojBackend, vytvorData, type Statistika } from "./mock/backend";
import { ROZPOCET_PLYNULOSTI } from "./rozpocty";

/**
 * Plynulost: jak dlouho po kliknutí je na obrazovce to, kvůli čemu člověk klikl.
 *
 * `mock-seznam` hlídá velký seznam a `mock-obrazovky` objem dat; tady se měří
 * pocit – přepnutí stránky (poprvé i podruhé), otevření a zavření zakázky,
 * nová zakázka, kalendář, psaní do hledání a rolování. U každého kroku:
 *
 *   ms    od stisku myši do snímku, na kterém je cíl vidět (bez „Načítám“),
 *   inp   nejdelší odezva vstupu podle prohlížeče (Event Timing – to, z čeho
 *         se počítá INP),
 *   dlouhe součet úloh nad 50 ms, které po tu dobu blokovaly hlavní vlákno.
 *
 *   npm run test:vykon:mock -- mock-plynulost
 *   VYKON_VELIKOSTI=5000 VYKON_CPU=4 VYKON_LATENCE=60 npx playwright test -c playwright.vykon-mock.config.ts mock-plynulost
 */
const N = Number((process.env.VYKON_VELIKOSTI ?? "5000").split(",")[0]);
const CPU = Number(process.env.VYKON_CPU ?? 4);
const PRUCHODU = Number(process.env.VYKON_PRUCHODU ?? 3);
const STRANKY = ["customers", "inventory", "invoices", "calendar", "statistics", "devices", "settings"];
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

type Krok = { ms: number; inp: number; dlouhe: number };

/** Pozorovatelé ve stránce: odezvy vstupu a dlouhé úlohy. */
function pozorovatele() {
  const w = window as any;
  w.__mer = { ev: [] as Array<{ t: number; d: number }>, lt: [] as Array<{ t: number; d: number }>, t0: 0 };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__mer.ev.push({ t: e.startTime, d: e.duration }); })
      .observe({ type: "event", durationThreshold: 16, buffered: true } as PerformanceObserverInit);
    new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__mer.lt.push({ t: e.startTime, d: e.duration }); })
      .observe({ type: "longtask", buffered: true });
  } catch { /* prohlížeč bez Event Timing */ }
  // Začátek kroku = první stisk (myš nebo klávesa) po `__mer.t0 = -1`.
  const zacatek = () => { if (w.__mer.t0 === -1) w.__mer.t0 = performance.now(); };
  addEventListener("pointerdown", zacatek, true);
  addEventListener("keydown", zacatek, true);
}

/**
 * Jeden krok: `akce` (kliknutí, klávesa) a čekání, až `hotovo` ve stránce
 * vrátí true; čas se bere ve stránce (rAF), ne z Playwrightu – ten se při
 * zpomaleném procesoru opožďuje o stovky milisekund.
 */
async function krok(page: Page, akce: () => Promise<unknown>, hotovo: string): Promise<Krok> {
  await page.evaluate((podminka) => {
    const konec = performance.now() + 30_000;
    const w = window as any;
    w.__mer.t0 = -1;
    const test = new Function(`return (${podminka})`) as () => boolean;
    w.__mer.cekani = new Promise<number>((res) => {
      const tik = () => {
        if (performance.now() > konec) res(-1);
        else if (w.__mer.t0 > 0 && test()) requestAnimationFrame(() => res(performance.now() - w.__mer.t0));
        else requestAnimationFrame(tik);
      };
      tik();
    });
  }, hotovo);
  await akce();
  const ms = await page.evaluate(() => (window as any).__mer.cekani as Promise<number>);
  if (ms < 0) throw new Error(`krok nedoběhl do 30 s: ${hotovo}`);
  // Záznamy Event Timing přicházejí až po dalším snímku.
  await page.waitForTimeout(250);
  return page.evaluate((trvani) => {
    const m = (window as any).__mer;
    const od = m.t0 - 1;
    const inp = Math.max(0, ...m.ev.filter((e: any) => e.t >= od).map((e: any) => e.d));
    const dlouhe = m.lt.filter((e: any) => e.t >= od).reduce((s: number, e: any) => s + e.d, 0);
    return { ms: Math.round(trvani), inp: Math.round(inp), dlouhe: Math.round(dlouhe) };
  }, ms);
}

/** Stránka je vidět, nečeká na kód (kostra líně načítané stránky) ani na data („Načítám…“). */
const strankaVidet = (klic: string) =>
  `(() => { const e = document.querySelector('[data-tour="page-${klic}"]'); return !!e && e.style.display !== "none" && !e.querySelector("[data-stranka-nacita]") && e.childElementCount > 0 && (e.textContent || "").length > 20 && !/Načít/.test(e.textContent || ""); })()`;
// Zavřený detail zůstává v DOM (jen se zprůhlední), proto checkVisibility.
const VIDITELNY = `e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })`;
const videt = (sel: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => ${VIDITELNY})`;
const neniVidet = (sel: string) => `![...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => ${VIDITELNY})`;

async function pruchod(page: Page): Promise<Record<string, Krok>> {
  const v: Record<string, Krok> = {};
  const nav = (k: string) => page.locator(`[data-tour="sidebar-nav-${k}"]`).first();
  const klid = () => page.waitForTimeout(700);

  // Stránky: první otevření (montuje se, případně se stahuje kód) a návrat.
  for (const s of STRANKY) {
    if (!(await nav(s).count())) continue;
    v[`${s} poprvé`] = await krok(page, () => nav(s).click(), strankaVidet(s));
    await klid();
    v[`zakázky ← ${s}`] = await krok(page, () => nav("orders").click(), strankaVidet("orders"));
    await klid();
    v[`${s} podruhé`] = await krok(page, () => nav(s).click(), strankaVidet(s));
    await klid();
    await nav("orders").click();
    await klid();
  }

  // Kalendář: přepnutí pohledu.
  await nav("calendar").click();
  await klid();
  v["kalendář → časová osa"] = await krok(page, () => page.locator('[data-tour="calendar-pohled-osa"]').click(), `document.querySelector('[data-tour="calendar-pohled-osa"]')?.getAttribute("aria-pressed") === "true"`);
  await klid();
  v["kalendář → agenda"] = await krok(page, () => page.locator('[data-tour="calendar-pohled-agenda"]').click(), `document.querySelector('[data-tour="calendar-pohled-agenda"]')?.getAttribute("aria-pressed") === "true"`);
  await nav("orders").click();
  await klid();

  // Zakázka: otevřít, zavřít, otevřít znovu (podruhé už je kód i data po ruce).
  const radek = page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first();
  // Obsah detailu = zmizelo „Načítám zakázku…“ (zbylé sloupce se dotahují dotazem podle id).
  const OBSAH = `${videt('[data-tour="detail-upravit"]')} && !document.querySelector("[data-detail-nacita]")`;
  // Jako člověk: najet na řádek, chvíli (250 ms) mířit, kliknout. Druhý řádek, ať první zůstane na „bez najetí“.
  const druhy = page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").nth(1);
  await druhy.hover();
  await page.waitForTimeout(250);
  v["detail – obsah po najetí"] = await krok(page, () => druhy.click(), OBSAH);
  await klid();
  await page.keyboard.press("Escape");
  await klid();
  await page.mouse.move(700, 5);
  v["detail zakázky – otevření"] = await krok(page, () => radek.click(), videt('[data-tour="detail-upravit"]'));
  await klid();
  v["detail zakázky – zavření"] = await krok(page, () => page.keyboard.press("Escape"), neniVidet('[data-tour="detail-upravit"]'));
  await klid();
  v["detail zakázky – znovu"] = await krok(page, () => radek.click(), videt('[data-tour="detail-upravit"]'));
  await klid();
  await page.keyboard.press("Escape");
  await klid();

  // Nová zakázka.
  v["nová zakázka – otevření"] = await krok(page, () => page.locator('[data-tour="orders-new-btn"]:visible').first().click(), videt('[data-tour="nova-zakaznik"]'));
  await klid();
  v["nová zakázka – zavření"] = await krok(page, () => page.keyboard.press("Escape"), neniVidet('[data-tour="nova-zakaznik"]'));
  await klid();

  // Hledání: nejhorší úhoz z pěti.
  const hledani = page.getByPlaceholder(/^(Vyhledávání…|Hledat číslo, zákazníka, zařízení…)$/).first();
  await hledani.click();
  await klid();
  const uhozy: Krok[] = [];
  // Bez diakritiky: „á“ by Playwright vložil bez stisku klávesy.
  for (const zn of "Marek") {
    uhozy.push(await krok(page, () => page.keyboard.type(zn), `document.activeElement?.value?.endsWith(${JSON.stringify(zn)})`));
  }
  v["hledání – nejhorší úhoz"] = { ms: Math.max(...uhozy.map((u) => u.ms)), inp: Math.max(...uhozy.map((u) => u.inp)), dlouhe: Math.max(...uhozy.map((u) => u.dlouhe)) };
  await hledani.fill("");
  await klid();

  // Rolování seznamu: nejdelší snímek a součet dlouhých úloh během 20 otočení kolečka.
  await page.mouse.move(720, 600);
  const pred = await page.evaluate(() => {
    const w = window as any;
    w.__mer.snimky = [];
    let minule = performance.now();
    const tik = (t: number) => { w.__mer.snimky.push(t - minule); minule = t; if (w.__mer.snimky.length < 600) requestAnimationFrame(tik); };
    requestAnimationFrame(tik);
    return performance.now();
  });
  for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(40); }
  await page.waitForTimeout(300);
  v["rolování seznamu"] = await page.evaluate((od) => {
    const m = (window as any).__mer;
    const snimky: number[] = m.snimky.slice(2);
    m.snimky.length = 600;
    return { ms: Math.round(Math.max(0, ...snimky)), inp: 0, dlouhe: Math.round(m.lt.filter((e: any) => e.t >= od).reduce((s: number, e: any) => s + e.d, 0)) };
  }, pred);
  return v;
}

test(`plynulost – ${N} zakázek, CPU ${CPU}×`, async ({ browser }, info) => {
  const behy: Array<Record<string, Krok>> = [];
  for (let i = 0; i < PRUCHODU; i++) {
    const ctx = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    try {
      await page.addInitScript(pozorovatele);
      await pripojBackend(page, vytvorData(N), stat);
      await page.goto("/");
      if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
      await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
      await page.locator('input[type="password"]').first().fill("x");
      await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
      await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 120_000 });
      await expect.poll(() => page.evaluate(() => {
        for (const el of document.querySelectorAll("button")) {
          const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
          if (m) return Number(m[1]);
        }
        return 0;
      }), { timeout: 300_000, intervals: [500] }).toBe(N);
      // Chvíle klidu jako u člověka, který se po přihlášení rozhlíží –
      // stihne se i přednačtení kódu dalších stránek.
      await page.waitForTimeout(4_000);
      behy.push(await pruchod(page));
      expect(chyby, "stránka nesmí hodit chybu").toEqual([]);
    } finally {
      await ctx.close();
    }
  }
  const souhrn: Record<string, Krok> = {};
  for (const k of Object.keys(behy[0])) {
    souhrn[k] = { ms: median(behy.map((b) => b[k]?.ms ?? 0)), inp: median(behy.map((b) => b[k]?.inp ?? 0)), dlouhe: median(behy.map((b) => b[k]?.dlouhe ?? 0)) };
  }
  const radky = Object.entries(souhrn).map(([k, x]) => `${k.padEnd(28)} ${String(x.ms).padStart(6)} ms  inp ${String(x.inp).padStart(5)}  dlouhé ${String(x.dlouhe).padStart(5)}`);
  console.log(`PLYNULOST n=${N} cpu=${CPU} latence=${process.env.VYKON_LATENCE ?? 0}\n${radky.join("\n")}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync(`test-results/plynulost-${N}-cpu${CPU}.json`, JSON.stringify({ souhrn, behy }, null, 2));
  await info.attach("plynulost.json", { body: JSON.stringify({ souhrn, behy }, null, 2), contentType: "application/json" });

  // Rozpočty platí pro zpomalený procesor 4× (slabší notebook, telefon).
  if (CPU === 4) {
    for (const [k, strop] of Object.entries(ROZPOCET_PLYNULOSTI)) {
      // Sdílený runner GitHubu je zhruba dvakrát pomalejší než vývojový stroj.
      if (souhrn[k]) expect.soft(souhrn[k].ms, `${k} (ms)`).toBeLessThanOrEqual(strop * (process.env.CI ? 2 : 1));
    }
  }
});
