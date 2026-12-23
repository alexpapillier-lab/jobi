import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { pripojBackend, SERVIS, vytvorData, type Statistika } from "./mock/backend";

/**
 * Zapomenuté zakázky nad falešným backendem: karta na Dnes s počty podle
 * stavů, proklik do Zakázek s filtrem „Dlouho ve stavu (N)“ a samotný
 * filtr v seznamu – se seznamem v prohlížeči i se serverovým stránkováním
 * (zakazky_seznam / zakazky_pocty s p_dlouho).
 *
 *   npx playwright test -c playwright.vykon-mock.config.ts mock-zapomenute
 *
 * SNIMKY=složka uloží screenshoty (do popisu PR).
 */
const N = 300;
const DEN = 86_400_000;
const NASTAVENI = { stavy: ["done", "waiting_parts"], dni: 3, dni_podle_stavu: { done: 3, waiting_parts: 7 } };

const kodyNaStrance = (page: Page) =>
  page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").allTextContents();

function pripravData() {
  const data = vytvorData(N);
  const ted = Date.now();
  // Čas změny stavu: každá zakázka 0–12 dní ve svém stavu (deterministicky podle pořadí).
  data.tickets.forEach((t, i) => {
    t.status_changed_at = new Date(ted - ((i * 7) % 13) * DEN - 3_600_000).toISOString();
  });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { dni_ve_stavu: NASTAVENI } }];
  const limit = NASTAVENI.dni_podle_stavu as Record<string, number>;
  const poLimitu = data.tickets.filter((t) => limit[t.status] != null && ted - Date.parse(t.status_changed_at) >= limit[t.status] * DEN);
  return { data, poLimitu };
}

async function prihlas(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });
}

for (const server of [false, true]) {
  test(`zapomenuté zakázky${server ? " – serverové stránkování" : ""}`, async ({ page }) => {
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    await page.addInitScript(() => {
      localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: "list", pageSize: 50, customerPhoneRequired: true } }));
    });
    const { data, poLimitu } = pripravData();
    if (server) data.serverove_strankovani = [{ id: SERVIS, service_id: SERVIS, rezim: "zapnuto" }];
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    await pripojBackend(page, data, stat);
    await prihlas(page);
    const snimky = process.env.SNIMKY;
    if (snimky) mkdirSync(snimky, { recursive: true });

    const hotovo = poLimitu.filter((t) => t.status === "done");
    expect(hotovo.length, "data mají hotové zakázky po limitu").toBeGreaterThan(0);

    // ── Filtr v seznamu (Aktivní) ─────────────────────────────────────
    const filtr = page.locator('[data-tour="orders-dlouho-ve-stavu"]');
    await expect(filtr).toHaveText(`Dlouho ve stavu (${poLimitu.length})`, { timeout: 30_000 });
    await expect(filtr).toHaveAttribute("aria-pressed", "false");
    await filtr.click();
    await expect(filtr).toHaveAttribute("aria-pressed", "true");
    const ocekavane = new Set(poLimitu.map((t) => String(t.code)));
    await expect.poll(async () => {
      const k = await kodyNaStrance(page);
      return k.length > 0 && k.every((x) => ocekavane.has(x));
    }, { timeout: 30_000 }).toBe(true);
    expect((await kodyNaStrance(page)).length).toBe(Math.min(50, poLimitu.length));
    if (snimky) await page.screenshot({ path: `${snimky}/seznam-filtr${server ? "-server" : ""}.png` });
    await filtr.click();
    await expect(filtr).toHaveAttribute("aria-pressed", "false");

    // ── Karta na Dnes a proklik ───────────────────────────────────────
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "dnes" } })));
    const karta = page.locator('[data-tour="dnes-zapomenute"]');
    await expect(karta).toBeVisible({ timeout: 30_000 });
    await expect(karta).toContainText("Zapomenuté zakázky");
    await expect(karta).toContainText(String(poLimitu.length));
    await expect(karta).toContainText("Hotovo");
    await expect(karta).toContainText("Čeká na díl");
    if (snimky) await karta.screenshot({ path: `${snimky}/dnes-karta${server ? "-server" : ""}.png` });

    await karta.getByRole("button", { name: /Hotovo/ }).click();
    await expect(filtr).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await expect(filtr).toHaveText(`Dlouho ve stavu (${hotovo.length})`);
    const jenHotove = new Set(hotovo.map((t) => String(t.code)));
    await expect.poll(async () => {
      const k = await kodyNaStrance(page);
      return k.length === Math.min(50, hotovo.length) && k.every((x) => jenHotove.has(x));
    }, { timeout: 30_000 }).toBe(true);
    if (snimky) await page.screenshot({ path: `${snimky}/proklik-hotovo${server ? "-server" : ""}.png` });

    expect(chyby).toEqual([]);
  });
}
