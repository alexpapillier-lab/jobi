import { test, expect } from "@playwright/test";
import { pripojBackend, vytvorData, type Statistika } from "./mock/backend";

/**
 * První načtení a návrat přihlášeného: kolik se stahuje a za jak dlouho je
 * co vidět. Síť a procesor se zpomalují přes Chrome DevTools:
 *
 *   VYKON_SIT=pomale4g VYKON_CPU=4 npx playwright test -c playwright.vykon-mock.config.ts mock-nacteni
 *
 * Pozor na server: `python3 -m http.server` z configu soubory nekomprimuje,
 * takže přenesené kB odpovídají rozbalené velikosti. Proti serveru
 * s kompresí (VYKON_MOCK_PORT=…) vyjdou časy jako v provozu.
 */
const SITE: Record<string, { down: number; up: number; rtt: number }> = {
  // kb/s dolů, kb/s nahoru, ms odezva – profily „Fast 4G“ a „Slow 4G“ z DevTools
  rychle4g: { down: 9_000, up: 1_500, rtt: 60 },
  pomale4g: { down: 1_600, up: 750, rtt: 150 },
};
const SIT = SITE[process.env.VYKON_SIT ?? ""] ?? null;
const CPU = Number(process.env.VYKON_CPU ?? 1);
const N = Number((process.env.VYKON_VELIKOSTI ?? "5000").split(",")[0]);
const PRUCHODU = Number(process.env.VYKON_PRUCHODU ?? 3);
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

type Beh = { fcp: number; prihlaseni: number; jsKB: number; cssKB: number; souboru: number; navratPrvniRadek: number; navratKostra: number };

test(`načtení – síť ${process.env.VYKON_SIT ?? "bez omezení"}, CPU ${CPU}×`, async ({ browser }) => {
  const behy: Beh[] = [];
  for (let i = 0; i < PRUCHODU; i++) {
    const ctx = await browser.newContext({ locale: "cs-CZ", viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    try {
      await pripojBackend(page, vytvorData(N), stat);
      await cdp.send("Network.enable");
      if (SIT) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: SIT.rtt, downloadThroughput: (SIT.down * 1024) / 8, uploadThroughput: (SIT.up * 1024) / 8 });
      if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });

      // 1) Studený start → přihlašovací obrazovka.
      // Aplikace se montuje už pod obrazovkou „Kontrola připojení“ – hotovo
      // je až ve chvíli, kdy ta zmizí a přihlášení je opravdu vidět.
      await page.goto("/");
      const prihlaseni = await page.evaluate(() => new Promise<number>((res) => {
        const tik = () => {
          if (document.querySelector('input[type="email"]') && !/Kontrola připojení/.test(document.body.textContent ?? "")) res(Math.round(performance.now()));
          else requestAnimationFrame(tik);
        };
        tik();
      }));
      const start = await page.evaluate((prihlaseni) => {
        const zdroje = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
        const soucet = (re: RegExp) => Math.round(zdroje.filter((z) => re.test(z.name)).reduce((s, z) => s + (z.transferSize || z.encodedBodySize), 0) / 1024);
        return {
          fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
          prihlaseni,
          jsKB: soucet(/\.js(\?|$)/), cssKB: soucet(/\.css(\?|$)/), souboru: zdroje.filter((z) => /\/static\//.test(z.name)).length,
        };
      }, prihlaseni);

      // 2) Přihlášení a návrat (obnovení stránky s uloženým přihlášením, soubory z mezipaměti).
      await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
      await page.locator('input[type="password"]').first().fill("x");
      await page.getByRole("button", { name: "Přihlásit se" }).click();
      const prvni = page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first();
      await prvni.waitFor({ timeout: 120_000 });
      await page.waitForTimeout(3_000);
      await page.reload();
      const navrat = await page.evaluate(() => new Promise<{ kostra: number; radek: number }>((res) => {
        let kostra = 0;
        const tik = () => {
          const zakryto = /Kontrola připojení/.test(document.body.textContent ?? "");
          if (!kostra && !zakryto && document.querySelector('[data-tour^="sidebar-nav-"]')) kostra = performance.now();
          const seznam = document.querySelector('[data-tour="orders-list"]');
          if (!zakryto && seznam && /ZK\d{6}/.test(seznam.textContent ?? "")) res({ kostra: Math.round(kostra), radek: Math.round(performance.now()) });
          else requestAnimationFrame(tik);
        };
        tik();
      }));
      behy.push({ ...start, navratKostra: navrat.kostra, navratPrvniRadek: navrat.radek });
    } finally {
      await ctx.close();
    }
  }
  const m = (k: keyof Beh) => median(behy.map((b) => b[k]));
  const souhrn = { fcp: m("fcp"), prihlaseni: m("prihlaseni"), jsKB: m("jsKB"), cssKB: m("cssKB"), souboru: m("souboru"), navratKostra: m("navratKostra"), navratPrvniRadek: m("navratPrvniRadek") };
  console.log(`NACTENI sit=${process.env.VYKON_SIT ?? "-"} cpu=${CPU} n=${N} ${JSON.stringify(souhrn)}`);
  expect(souhrn.prihlaseni).toBeGreaterThan(0);
});
