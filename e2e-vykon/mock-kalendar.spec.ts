import { test, expect, type Page } from "@playwright/test";
import { pripojBackend, posliSmazani, posliZmenu, vytvorData, type Statistika } from "./mock/backend";

/**
 * Kalendář nad falešným backendem: otevření, jedna změna od kolegy
 * (nová / přesunutý termín / smazaná zakázka) a přepnutí na časovou osu.
 * U každého kroku počet dotazů a objem dat – po změně od kolegy se nemá
 * stahovat nic (dřív celý kalendář).
 *
 *   VYKON_VELIKOSTI=1000,10000,50000,100000 VYKON_CPU=4 npx playwright test -c playwright.vykon-mock.config.ts mock-kalendar
 */
const VELIKOSTI = (process.env.VYKON_VELIKOSTI ?? "10000").split(",").map(Number);
const CPU = Number(process.env.VYKON_CPU ?? 1);

async function klid(page: Page, stat: Statistika) {
  const konec = Date.now() + 30_000;
  while (Date.now() < konec) {
    const pred = stat.osa!.length;
    await page.waitForTimeout(500);
    if (stat.osa!.length === pred) return;
  }
}

for (const n of VELIKOSTI) {
  test(`kalendář – ${n} zakázek`, async ({ page, context }) => {
    test.setTimeout(900_000);
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    const cdp = await context.newCDPSession(page);
    if (CPU > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    const data = vytvorData(n);
    await pripojBackend(page, data, stat);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 300_000 });
    await expect.poll(() => page.evaluate(() => {
      for (const el of document.querySelectorAll("button")) {
        const m = (el.textContent ?? "").trim().match(/^Vše\s*(\d+)$/);
        if (m) return Number(m[1]);
      }
      return 0;
    }), { timeout: 300_000, intervals: [500] }).toBe(n);
    await klid(page, stat);

    const vysledek: Record<string, { ms: number; dotazu: number; kB: number }> = {};
    const krok = async (jmeno: string, akce: () => Promise<void>) => {
      const d0 = stat.dotazu, b0 = stat.bajtu, t0 = Date.now();
      await akce();
      await klid(page, stat);
      vysledek[jmeno] = { ms: Date.now() - t0 - 500, dotazu: stat.dotazu - d0, kB: Math.round((stat.bajtu - b0) / 1024) };
      console.log(`  ${jmeno}: ${JSON.stringify(vysledek[jmeno])}`);
    };

    await krok("otevreni", async () => {
      await page.locator('[data-tour="sidebar-nav-calendar"]').first().click();
      await page.getByText("Načítání kalendáře").waitFor({ state: "detached", timeout: 300_000 }).catch(() => {});
    });

    // Kolega založí zakázku s termínem zítra.
    const vzor = data.tickets.find((t) => t.status === "received")!;
    const zitra = new Date(Date.now() + 86_400_000).toISOString();
    const nova = { ...vzor, id: "99999999-0000-4000-8000-000000000001", code: "ZK999999", customer_name: "Kolega Nový", expected_completion_at: zitra, created_at: new Date().toISOString(), version: 1 };
    await krok("zmena_nova", async () => {
      posliZmenu(data, "tickets", nova);
      await expect(page.locator(":text(\"ZK999999\"):visible").first()).toBeVisible({ timeout: 20_000 });
    });
    await krok("zmena_termin", async () => {
      posliZmenu(data, "tickets", { ...nova, expected_completion_at: new Date(Date.now() - 3_600_000).toISOString(), version: 2 });
      await expect(page.locator(":text(\"Po termínu\"):visible").first()).toBeVisible({ timeout: 20_000 });
      await expect(page.locator(":text(\"ZK999999\"):visible").first()).toBeVisible();
    });
    await krok("zmena_smazani", async () => {
      posliSmazani(data, "tickets", nova.id);
      await expect(page.locator(":text(\"ZK999999\"):visible")).toHaveCount(0, { timeout: 20_000 });
    });

    await krok("casova_osa", async () => {
      await page.locator('[data-tour="calendar-pohled-osa"]').first().click();
    });
    await krok("osa_mesic", async () => {
      await page.getByRole("button", { name: "Měsíc", exact: true }).first().click();
    });

    // Filtr „Všechny“ pustí i dokončené: načtou se jen pro okno časové osy.
    const zacatekMesice = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const dokoncena = data.tickets.find((t) => t.status === "issued" && new Date(t.created_at).getTime() >= zacatekMesice && new Date(t.created_at).getTime() < Date.now() - 86_400_000);
    await krok("osa_dokoncene", async () => {
      await page.locator('[data-tour="calendar-filtr"]').first().click();
      await page.getByRole("button", { name: "Všechny", exact: true }).first().click();
      await page.keyboard.press("Escape");
    });
    if (dokoncena) await expect(page.locator(`:text("${dokoncena.code}"):visible`).first()).toBeVisible({ timeout: 20_000 });
    const mimoOkno = data.tickets.find((t) => t.status === "issued" && new Date(t.created_at).getTime() < zacatekMesice - 70 * 86_400_000);
    if (mimoOkno) await expect(page.locator(`:text("${mimoOkno.code}"):visible`)).toHaveCount(0);

    console.log(`KALENDAR n=${n} cpu=${CPU} ${JSON.stringify(vysledek)}`);
    expect(chyby, "chyby stránky").toEqual([]);
  });
}
