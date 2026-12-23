import { test, expect, type Page } from "@playwright/test";
import { pripojBackend, posliZmenu, SERVIS, vytvorData, type Statistika } from "./mock/backend";

/**
 * Serverové stránkování (Orders/serverovySeznam.ts) nad falešným backendem:
 * realtime změna se v seznamu i v počtech projeví, zakázka změnou stavu
 * opustí záložku, a vypnutí přepínače (Owner panel) vrátí seznam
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
  data.serverove_strankovani = [{ id: SERVIS, service_id: SERVIS, rezim: "zapnuto" }];
  await pripojBackend(page, data, stat);
  // Než se načte režim servisu, smí odejít jen první stránka seznamu z prohlížeče.
  const dalsiStranky: string[] = [];
  page.on("request", (pozadavek) => {
    const u = new URL(pozadavek.url());
    if (u.pathname === "/rest/v1/tickets" && Number(u.searchParams.get("offset") ?? 0) > 0) dalsiStranky.push(u.search);
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });

  // Serverový režim je aktivní (režim servisu se čte se zpožděním).
  await expect.poll(() => stat.podleCesty.get("POST /rest/v1/rpc/zakazky_seznam")?.n ?? 0, { timeout: 10_000 }).toBeGreaterThan(0);
  // Dřív tu byl strop v bajtech (N × 150), který přerostly samotné řádky první
  // stránky (přibyly sloupce). Hlídá se přímo to podstatné: žádná další stránka.
  expect(dalsiStranky, "celý seznam se nestáhl – jen první stránka").toEqual([]);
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
  posliZmenu(data, "serverove_strankovani", { ...data.serverove_strankovani[0], rezim: "vypnuto" });
  await page.getByRole("button", { name: /^Vše\s*\d+$/ }).first().click();
  await expect
    .poll(() => (stat.podleCesty.get("GET /rest/v1/tickets")?.b ?? 0) - radkuPred, { message: "celý seznam stažený po vypnutí", timeout: 30_000 })
    .toBeGreaterThan(N * 150);
  await expect.poll(() => pocetVZalozce(page, "Vše"), { timeout: 30_000 }).toBe(N + 1);
  expect((await kodyNaStrance(page))[0]).toBe("ZK999999");

  expect(chyby, "chyby stránky").toEqual([]);
});

/**
 * Odkaz na zakázku z jiné obrazovky (Zákazníci, Faktury, Kalendář, Dnes, SMS,
 * chat – všechny vedou přes `jobsheet:navigate` s `openTicketId`). V režimu
 * „zapnuto“ je v paměti jen stránka, takže zakázka hluboko v seznamu se musí
 * dotáhnout ze serveru; neexistující zakázka dál hlásí „nebyla nalezena“.
 */
for (const rezim of ["vypnuto", "zapnuto"] as const) {
  test(`odkaz z jiné obrazovky otevře zakázku mimo stránku (${rezim})`, async ({ page }) => {
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(String(e)));
    await page.addInitScript(() => {
      localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: "list", pageSize: 50, customerPhoneRequired: true } }));
    });
    const stat: Statistika = { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] };
    const data = vytvorData(N);
    data.serverove_strankovani = [{ id: SERVIS, service_id: SERVIS, rezim }];
    await pripojBackend(page, data, stat);
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor({ timeout: 60_000 });
    if (rezim === "zapnuto") {
      await expect.poll(() => stat.podleCesty.get("POST /rest/v1/rpc/zakazky_seznam")?.n ?? 0, { timeout: 10_000 }).toBeGreaterThan(0);
    } else {
      await expect.poll(() => stat.podleCesty.get("GET /rest/v1/tickets")?.b ?? 0, { timeout: 30_000 }).toBeGreaterThan(N * 150);
    }

    // Nejstarší zakázka – daleko za první stránkou.
    const cil = [...data.tickets].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
    expect(await kodyNaStrance(page)).not.toContain(cil.code);

    const naviguj = (detail: Record<string, unknown>) =>
      page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);
    await naviguj({ page: "customers" });
    await naviguj({ page: "orders", openTicketId: cil.id });
    const detail = page.locator("[data-jobi-rozdelano]").filter({ hasText: cil.code });
    await expect(detail.first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Zakázka nebyla nalezena")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0, { timeout: 10_000 });

    // Zakázka, která neexistuje: hláška, žádný detail.
    await naviguj({ page: "customers" });
    await naviguj({ page: "orders", openTicketId: "dddddddd-0000-4000-8000-00000000dead" });
    await expect(page.getByText("Zakázka nebyla nalezena – nejspíš byla smazána.")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("[data-jobi-rozdelano]")).toHaveCount(0);

    expect(chyby, "chyby stránky").toEqual([]);
  });
}
