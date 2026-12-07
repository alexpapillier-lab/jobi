import { test, expect, type Page } from "@playwright/test";
import { pripojBackend, posliZmenu, SERVIS, vytvorData, type Statistika } from "./mock/backend";

/**
 * Serverové stránkování (Orders/serverovySeznam.ts) nad falešným backendem:
 * realtime změna se v seznamu i v počtech projeví, zakázka změnou stavu
 * opustí záložku, a vypnutí přepínače v configu servisu vrátí seznam
 * z prohlížeče hned, bez obnovení stránky a bez ztráty dat.
 *
 *   npx playwright test -c playwright.vykon-mock.config.ts mock-strankovani
 */
const N = 1000;

const pocetVZalozce = (page: Page, nazev: string) =>
  page.evaluate((n) => {
    for (const el of document.querySelectorAll("button")) {
      const m = (el.textContent ?? "").trim().match(new RegExp(`^${n}\\s*(\\d+)$`));
      if (m) return Number(m[1]);
    }
    return -1;
  }, nazev);

const kodyNaStrance = (page: Page) =>
  page.locator('[data-tour="orders-list"]').locator("text=/^(ZK|RK)\\d{6}$/").allTextContents();

test("serverové stránkování: realtime, změna záložky, okamžité vypnutí", async ({ page }) => {
  const chyby: string[] = [];
  page.on("pageerror", (e) => chyby.push(String(e)));
  await page.addInitScript(() => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: "list", pageSize: 50, customerPhoneRequired: true } }));
  });
  const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
  const data = vytvorData(N);
  data.service_settings = [{ id: "5e771111-0000-4000-8000-000000000001", service_id: SERVIS, config: { serverove_strankovani: true } }];
  await pripojBackend(page, data, stat);
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se" }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });

  await page.getByRole("button", { name: /^Aktivní\s*\d+$/ }).first().click();
  await expect.poll(() => pocetVZalozce(page, "Aktivní")).toBeGreaterThan(0);
  const aktivnichPred = await pocetVZalozce(page, "Aktivní");

  // 1) Kolega založí zakázku → nahoře v seznamu a v počtu.
  const vzor = data.tickets.find((t) => t.status === "received")!;
  const nova = { ...vzor, id: "dddddddd-0000-4000-8000-0000000fffff", code: "ZK999999", created_at: new Date().toISOString(), updated_at: new Date().toISOString(), version: 1 };
  posliZmenu(data, "tickets", nova);
  await expect.poll(async () => (await kodyNaStrance(page))[0], { timeout: 10_000 }).toBe("ZK999999");
  await expect.poll(() => pocetVZalozce(page, "Aktivní")).toBe(aktivnichPred + 1);

  // 2) Vydáním zakázka z Aktivních zmizí a počet klesne.
  posliZmenu(data, "tickets", { ...nova, status: "issued", version: 2, updated_at: new Date().toISOString() });
  await expect.poll(async () => (await kodyNaStrance(page)).includes("ZK999999"), { timeout: 10_000 }).toBe(false);
  await expect.poll(() => pocetVZalozce(page, "Aktivní")).toBe(aktivnichPred);

  // 3) Vypnutí přepínače: seznam se načte celý v prohlížeči, data jsou stejná.
  const radkuPred = stat.podleCesty.get("GET /rest/v1/tickets")?.b ?? 0;
  posliZmenu(data, "service_settings", { ...data.service_settings[0], config: {} });
  await page.getByRole("button", { name: /^Vše\s*\d+$/ }).first().click();
  await expect.poll(() => pocetVZalozce(page, "Vše"), { timeout: 30_000 }).toBe(N + 1);
  expect((stat.podleCesty.get("GET /rest/v1/tickets")?.b ?? 0) - radkuPred, "celý seznam stažený po vypnutí").toBeGreaterThan(N * 150);
  expect((await kodyNaStrance(page))[0]).toBe("ZK999999");

  expect(chyby, "chyby stránky").toEqual([]);
});
