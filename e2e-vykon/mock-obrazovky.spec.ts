import { test, expect } from "@playwright/test";
import { pripojBackend, vytvorData, type Statistika } from "./mock/backend";

/**
 * Stručné měření ostatních obrazovek nad falešným backendem: přepnutí
 * z Zakázek na obrazovku – od kliknutí v menu, dokud backend nedostane
 * 400 ms žádný dotaz a stránka nedokreslí snímek. Plus dotazy a data.
 *
 *   VYKON_VELIKOSTI=10000 VYKON_CPU=4 npx playwright test -c playwright.vykon-mock.config.ts mock-obrazovky
 */
const VELIKOSTI = (process.env.VYKON_VELIKOSTI ?? "10000").split(",").map(Number);
const CPU = Number(process.env.VYKON_CPU ?? 1);
const OBRAZOVKY = (process.env.VYKON_OBRAZOVKY ?? "customers,inventory,invoices,calendar,statistics,dnes,orders").split(",");

for (const n of VELIKOSTI) {
  test(`obrazovky – ${n} zakázek`, async ({ page, context }) => {
    const cdp = await context.newCDPSession(page);
    if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    // Stránka Dnes je v navigaci jen se zapnutou předvolbou.
    await page.addInitScript(() => {
      localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { dnesVNavigaci: true } }));
    });
    await pripojBackend(page, vytvorData(n), stat);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 120_000 });
    // Klid = 400 ms bez dotazu; nejdéle 15 s (periodické dotazy by čekání nikdy neukončily).
    const klid = async () => {
      const konec = Date.now() + 15_000;
      while (Date.now() < konec) {
        const pred = stat.osa!.length;
        await page.waitForTimeout(400);
        if (stat.osa!.length === pred) return;
      }
      console.log("  bez klidu po 15 s, poslední dotazy:", stat.osa!.slice(-3).map((d) => d.co).join(" | "));
    };
    // Než se měří obrazovky, musí být seznam zakázek celý (u 100k trvá déle než klid).
    await expect.poll(() => page.evaluate(() => {
      for (const el of document.querySelectorAll("button")) {
        const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
        if (m) return Number(m[1]);
      }
      return 0;
    }), { timeout: 300_000, intervals: [500] }).toBe(n);
    await klid();
    const vysledky: Record<string, { ms: number; dotazu: number; kB: number }> = {};
    for (const o of OBRAZOVKY) {
      const odkaz = page.locator(`[data-tour="sidebar-nav-${o}"]`).first();
      if (!(await odkaz.count())) { vysledky[o] = { ms: -1, dotazu: 0, kB: 0 }; continue; }
      const d0 = stat.dotazu, b0 = stat.bajtu, os0 = stat.osa!.length;
      const t0 = Date.now();
      await odkaz.click();
      await klid();
      // Konec = poslední odpověď backendu (nebo kliknutí, když se nic nenačítalo) + dokreslení.
      const posledni = stat.osa!.slice(os0).reduce((m, d) => Math.max(m, d.do), 0);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const konecDat = posledni ? posledni - (stat.osa![os0]?.od ?? 0) : 0;
      vysledky[o] = { ms: Math.max(konecDat, 0), dotazu: stat.dotazu - d0, kB: Math.round((stat.bajtu - b0) / 1024) };
      vysledky[o + "_kliknuti_az_klid"] = { ms: Date.now() - t0 - 400, dotazu: 0, kB: 0 };
      if (process.env.VYKON_DOTAZY === "1") {
        const skup = new Map<string, number>();
        for (const d of stat.osa!.slice(os0)) { const k = d.co.replace(/[?&](offset|limit)=\d+/g, "").slice(0, 110); skup.set(k, (skup.get(k) ?? 0) + 1); }
        console.log([...skup].map(([k, v]) => `    ${v}× ${k}`).join("\n"));
      }
      console.log(`  ${o}: ${JSON.stringify(vysledky[o])} klid po ${Date.now() - t0 - 400} ms`);
    }
    console.log(`OBRAZOVKY n=${n} cpu=${CPU} ${JSON.stringify(vysledky)}`);
  });
}
