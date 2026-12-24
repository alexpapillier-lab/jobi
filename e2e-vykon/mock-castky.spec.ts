import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Cena s čárkou a mezerou se musí přečíst stejně v českém i anglickém prohlížeči (dřív se uložila jako 0 Kč). */
test.describe.configure({ mode: "parallel" });

async function start(page: Page, stranka: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await pripojBackend(page, vytvorData(10), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate((p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })), stranka);
}

for (const locale of ["cs-CZ", "en-US"]) {
  test.describe(locale, () => {
    test.use({ locale });

    test("Nový díl s haléři", async ({ page }) => {
      await start(page, "inventory");
      await page.getByRole("button", { name: "Nový díl" }).first().click();
      const pridat = page.locator('[data-tour="inventory-pridat-produkt"]');
      const formular = page.locator("form").filter({ has: pridat });
      await formular.locator('input[type="text"], input:not([type])').first().fill("Díl haléře");
      await formular.locator('input[type="number"]').first().fill("3");
      const cena = formular.getByLabel("Prodejní cena");
      await cena.pressSequentially("1 199,50");
      await expect(cena).toHaveValue("1 199,50");
      const zapis = page.waitForRequest((r) => r.method() !== "GET" && r.url().includes("/inventory_products") && (r.postData() ?? "").includes("Díl haléře"));
      await pridat.click();
      const telo = JSON.parse((await zapis).postData()!);
      const dil = (Array.isArray(telo) ? telo : [telo]).find((d: { name?: string }) => d.name === "Díl haléře");
      expect(Number(dil.price)).toBe(1199.5);
    });

    test("Předpokládaná cena v nové zakázce", async ({ page }) => {
      await start(page, "orders");
      await page.locator('[data-tour="orders-new-btn"]').click();
      const cena = page.locator(".zk-prijem, body").last().getByPlaceholder("2 500");
      await cena.pressSequentially("2 490,90abc-");
      await expect(cena).toHaveValue("2 490,90");
      await cena.blur();
      await expect(cena).toHaveValue(/^2490,9/);
    });
  });
}
