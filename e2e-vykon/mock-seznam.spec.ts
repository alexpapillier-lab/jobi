import { test, expect, type Browser, type Page, type CDPSession } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import { pripojBackend, posliZmenu, vytvorData, type Statistika } from "./mock/backend";
import { ROZPOCET } from "./rozpocty";

/**
 * Výkon seznamu zakázek, hledání a detailu nad falešným backendem.
 *
 * Stejná data (deterministický generátor) a stejný stroj před optimalizací
 * i po ní; síť je nulová, takže se měří čistě klient – což je u hledání
 * a detailu to podstatné. Objem dat a počet dotazů se počítá z odpovědí
 * falešného backendu.
 *
 *   npm run test:vykon:mock                      # 100, 1 000, 10 000, 50 000
 *   VYKON_VELIKOSTI=10000 VYKON_PROFIL=1 npm run test:vykon:mock
 *
 * VYKON_PROFIL=1 uloží CPU profil úhozu a otevření detailu do
 * test-results/vykon-profil-*.cpuprofile (otevřít v Chrome DevTools).
 */

const VELIKOSTI = (process.env.VYKON_VELIKOSTI ?? "100,1000,10000,50000").split(",").map(Number);
const PRUCHODU = Number(process.env.VYKON_PRUCHODU ?? 3);
const PROFIL = process.env.VYKON_PROFIL === "1";
/** Zpomalení CPU (Chrome DevTools), např. 4 = slabší notebook / runner GitHubu. */
const CPU = Number(process.env.VYKON_CPU ?? 1);
/** Změn zakázek za sekundu od kolegů (realtime) během hledání a detailu. */
const ZMEN_ZA_S = Number(process.env.VYKON_ZMENY ?? 0);
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

type Pruchod = {
  prvniRadek: number; celySeznam: number; uhoz: number; uhozy: number[]; vysledkuHledani: number;
  detail: number; dotazu: number; kB: number; dotazuDetail: number; pametMB: number; zakazek: number;
};

async function haldaMB(cdp: CDPSession) {
  await cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Math.round(((metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 1048576) * 10) / 10;
}

async function profiluj<T>(cdp: CDPSession, jmeno: string, akce: () => Promise<T>): Promise<T> {
  if (!PROFIL) return akce();
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  await cdp.send("Profiler.start");
  const v = await akce();
  const { profile } = await cdp.send("Profiler.stop");
  mkdirSync("test-results", { recursive: true });
  writeFileSync(`test-results/vykon-profil-${jmeno}.cpuprofile`, JSON.stringify(profile));
  return v;
}

/** Konec práce na hlavním vlákně: dva snímky po sobě. */
const poSnimku = (page: Page, t0: number) =>
  page.evaluate(async (t) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - t;
  }, t0);

async function jedenPruchod(browser: Browser, n: number, i: number): Promise<Pruchod> {
  const ctx = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable");
  if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
  try {
    if (process.env.VYKON_DOTAZY === "1") page.on("console", (m) => { if (m.type() === "error") console.log("  konzole:", m.text().slice(0, 300)); });
    const data = vytvorData(n);
    // VYKON_REZIM=status-grouped … – režim zobrazení zakázek (výchozí list).
    if (process.env.VYKON_REZIM) {
      await page.addInitScript((r) => {
        localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: r, pageSize: 50, customerPhoneRequired: true } }));
      }, process.env.VYKON_REZIM);
    }
    await pripojBackend(page, data, stat);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");

    const t0 = await page.evaluate(() => performance.now());
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    const seznam = page.locator('[data-tour="orders-list"]');
    const prvniRadek = seznam.locator("text=/^ZK\\d{6}$/").first();
    await prvniRadek.waitFor({ state: "visible", timeout: 120_000 });
    const tPrvni = (await page.evaluate(() => performance.now())) - t0;

    // Celý seznam: záložka Vše ukazuje počet ze všech zakázek.
    const vseText = async () => page.evaluate(() => {
      for (const el of document.querySelectorAll("button")) {
        const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
        if (m) return Number(m[1]);
      }
      return 0;
    });
    await expect.poll(vseText, { timeout: 120_000, intervals: [50] }).toBe(n);
    const tCely = await poSnimku(page, t0);
    const dotazu = stat.dotazu;
    const kB = Math.round(stat.bajtu / 1024);
    const pametMB = await haldaMB(cdp);

    // Kolegové mezitím mění zakázky (stav, cena) – realtime.
    let zmen = 0;
    const casovac = ZMEN_ZA_S > 0 ? setInterval(() => {
      const t = data.tickets[(zmen * 7919) % Math.min(data.tickets.length, 500)];
      posliZmenu(data, "tickets", { ...t, status: zmen % 2 ? "in_progress" : "done", version: (t.version ?? 1) + 1, updated_at: new Date().toISOString() });
      zmen++;
    }, 1000 / ZMEN_ZA_S) : null;
    await page.waitForTimeout(ZMEN_ZA_S > 0 ? 1500 : 0);

    // Hledání: každý úhoz zvlášť, od stisku do dokresleného snímku.
    const hledani = page.getByPlaceholder(/^(Vyhledávání…|Hledat číslo, zákazníka, zařízení…)$/).first();
    await hledani.click();
    await page.waitForTimeout(300);
    const uhozy = await profiluj(cdp, `uhoz-${n}`, async () => {
      const casy: number[] = [];
      for (const zn of "Novák") {
        const t = await page.evaluate(() => performance.now());
        await page.keyboard.type(zn);
        casy.push(Math.round(await poSnimku(page, t)));
      }
      return casy;
    });
    // Hledání nesmí přestat najít: všechny zobrazené řádky obsahují „Novák“.
    await page.waitForTimeout(500);
    const vysledkuHledani = await page.evaluate(() => {
      for (const el of document.querySelectorAll("button")) {
        const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
        if (m) return Number(m[1]);
      }
      return -1;
    });
    await hledani.fill("");
    await page.waitForTimeout(500);

    // Detail první zakázky.
    const dotazuPred = stat.dotazu;
    const osaPred = stat.osa!.length;
    const detail = await profiluj(cdp, `detail-${n}`, async () => {
      const t = await page.evaluate(() => performance.now());
      await prvniRadek.click();
      await page.locator('[data-tour="detail-upravit"]').first().waitFor({ state: "visible", timeout: 60_000 });
      return poSnimku(page, t);
    });
    await page.waitForTimeout(800);
    if (casovac) clearInterval(casovac);
    const dotazuDetail = stat.dotazu - dotazuPred;
    if (i === 0 && process.env.VYKON_DOTAZY === "1") {
      const osa = stat.osa!.slice(osaPred);
      const t0 = osa[0]?.od ?? 0;
      console.log("Dotazy detailu (ms od kliknutí: začátek–konec):\n" + osa.map((d) => `  ${d.od - t0}–${d.do - t0} ${d.co}`).join("\n"));
    }

    if (i === 0 && process.env.VYKON_DOTAZY === "1") {
      console.log([...stat.podleCesty.entries()].sort((a, b) => b[1].b - a[1].b).slice(0, 15).map(([k, v]) => `  ${v.n}× ${(v.b / 1024).toFixed(0)} kB ${k}`).join("\n"));
    }
    return { prvniRadek: Math.round(tPrvni), celySeznam: Math.round(tCely), uhoz: Math.max(...uhozy), uhozy, vysledkuHledani, detail: Math.round(detail), dotazu, kB, dotazuDetail, pametMB, zakazek: await vseText() };
  } finally {
    await ctx.close();
  }
}

for (const n of VELIKOSTI) {
  test(`seznam, hledání a detail – ${n} zakázek`, async ({ browser }, info) => {
    const pruchody: Pruchod[] = [];
    for (let i = 0; i < PRUCHODU; i++) pruchody.push(await jedenPruchod(browser, n, i));
    const m = (k: keyof Pruchod) => median(pruchody.map((p) => p[k] as number));
    const vysledek = {
      zakazek: n,
      median: {
        prvniRadekMs: m("prvniRadek"), celySeznamMs: m("celySeznam"), uhozHledaniMs: m("uhoz"),
        detailMs: m("detail"), dotazu: m("dotazu"), kB: m("kB"), dotazuDetail: m("dotazuDetail"), pametMB: m("pametMB"),
      },
      pruchody,
    };
    console.log(`VYKON ${JSON.stringify(vysledek.median)} n=${n} rezim=${process.env.VYKON_REZIM ?? "list"} cpu=${CPU} latence=${process.env.VYKON_LATENCE ?? 0} zmeny/s=${ZMEN_ZA_S}`);
    await info.attach(`vykon-mock-${n}.json`, { body: JSON.stringify(vysledek, null, 2), contentType: "application/json" });

    // Správnost: seznam je celý a hledání něco našlo.
    expect(pruchody.every((p) => p.zakazek === n), "seznam má mít všechny zakázky").toBe(true);
    expect(pruchody[0].vysledkuHledani, "hledání „Novák“ má něco najít").toBeGreaterThan(0);

    // Rozpočty jen pro 10 000+ (stejné jako proti skutečnému Supabase).
    if (n >= 10_000) {
      expect.soft(vysledek.median.prvniRadekMs, "první řádek").toBeLessThanOrEqual(ROZPOCET.prvniRadekMs);
      expect.soft(vysledek.median.uhozHledaniMs, "úhoz do hledání").toBeLessThanOrEqual(ROZPOCET.uhozHledaniMs);
      expect.soft(vysledek.median.detailMs, "otevření detailu").toBeLessThanOrEqual(ROZPOCET.detailMs);
    }
  });
}
