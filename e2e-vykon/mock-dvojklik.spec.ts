import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/**
 * Kdo je zvyklý klikat dvakrát: druhý klik nesmí okno, které otevřel první,
 * hned zavřít. „+ Nová zakázka“ pak vypadala, že nefunguje.
 */
test.describe.configure({ mode: "parallel" });

async function start(page: Page, stranka: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(20);
  data.branches.push({ ...data.branches[0], id: "bbbbbbbb-0000-4000-8000-000000000099", name: "Pobočka Západ", is_default: false });
  data.service_settings = [{ service_id: SERVIS, config: { zasilky: true, abbreviation: "VS" } }];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate((p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })), stranka);
}

const OKNA = [
  { nazev: "Nová zakázka", stranka: "orders", tlacitko: '[data-tour="orders-new-btn"]', okno: "#new-order-name" },
  { nazev: "Nová reklamace", stranka: "orders", tlacitko: 'button:has-text("Nová reklamace")', okno: '[data-tour="nova-reklamace"]' },
  { nazev: "Nový zákazník", stranka: "customers", tlacitko: "[data-novy-zakaznik]", okno: 'button:has-text("Založit zákazníka")' },
  { nazev: "Nová zásilka", stranka: "zasilky", tlacitko: '[data-tour="zasilky-nova"]', okno: "#zs-nova-nadpis" },
  { nazev: "Hledání", stranka: "orders", tlacitko: 'button:has-text("Hledat")', okno: ".app-paleta-pozadi" },
];
for (const { nazev, stranka, tlacitko, okno } of OKNA) {
  test(`Dvojklik okno nezavře: ${nazev}`, async ({ page }) => {
    await start(page, stranka);
    await page.locator(tlacitko).filter({ visible: true }).first().dblclick({ delay: 20 });
    await page.waitForTimeout(600);
    const o = page.locator(okno).first();
    await expect(o).toBeVisible();
    expect(await o.evaluate((e) => !!e.closest("[inert]"))).toBe(false);
  });
}

test("Dvojklik na Přidat díl nezruší dotaz a Zrušit se vrátí do formuláře", async ({ page }) => {
  await start(page, "inventory");
  await page.getByRole("button", { name: "Nový díl" }).first().dblclick({ delay: 20 });
  const pridat = page.locator('[data-tour="inventory-pridat-produkt"]');
  const formular = page.locator("form").filter({ has: pridat });
  const nazev = formular.locator('input[type="text"], input:not([type])').first();
  await nazev.fill("Díl dvojklik");
  await pridat.dblclick({ delay: 20 });
  const dotaz = page.getByRole("dialog", { name: "Upozornění na sklad" });
  await expect(dotaz).toBeVisible();
  await dotaz.getByRole("button", { name: "Zrušit" }).click();
  await expect(dotaz).toHaveCount(0);
  await expect(nazev).toHaveValue("Díl dvojklik");
  await pridat.click();
  await dotaz.getByRole("button", { name: "Pokračovat" }).click();
  await expect(pridat).toBeHidden();
  await expect(page.locator('[data-tour="page-inventory"]').getByText("Díl dvojklik").first()).toBeVisible();
});

test("Zaškrtávátko i opakované kliky na jedno tlačítko fungují dál", async ({ page }) => {
  await start(page, "inventory");
  await page.getByRole("button", { name: "Nový díl" }).first().click();
  const pole = page.getByLabel("Nepřiřazovat k zařízení");
  const pred = await pole.isChecked();
  await page.getByText("Nepřiřazovat k zařízení").click();
  expect(await pole.isChecked()).toBe(!pred);
  await page.waitForTimeout(700);
  await page.getByText("Nepřiřazovat k zařízení").dblclick({ delay: 20 });
  expect(await pole.isChecked()).toBe(!pred);
});
