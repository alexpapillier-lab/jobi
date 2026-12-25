import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Čtečka je rychlejší než síť: tři pípnutí dílu, který v inventuře ještě není, jsou tři kusy. */
const id = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("rychlá čtečka nepřijde o kus u dílu, který se teprve přidává", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = String(data.services[0].id);
  data.inventory_warehouses = [{ id: id(1), service_id, name: "Hlavní", is_default: true, order_index: 0, branch_id: null, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_product_categories = [];
  data.inventory_products = [{ id: id(2), service_id, name: "Kabel USB-C", sku: "KAB-1", model_ids: [], price: 90, stock: 3, order_index: 0, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_stocktakes = [{
    id: id(3), service_id, warehouse_id: id(1), branch_id: null, cislo: "INV-1", sklad_nazev: "Hlavní", status: "open", poznamka: null, zahajil: null, zahajeno_at: "2026-12-01T09:00:00Z",
    uzavrel: null, uzavreno_at: null, nespocitane_beze_zmeny: false, souhrn: null, created_at: "2026-12-01T09:00:00Z",
  }];
  data.inventory_stocktake_items = [];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/*", async (r) => {
    if (r.request().method() !== "POST" || !/stocktake|inventur/i.test(r.request().url())) return r.fallback();
    await new Promise((ok) => setTimeout(ok, 700));
    if (data.inventory_stocktake_items.length === 0) {
      data.inventory_stocktake_items.push({
        id: id(4), service_id, stocktake_id: id(3), product_id: id(2), nazev: "Kabel USB-C", sku: "KAB-1", nakupni_cena: 50, ocekavano: 3, rezervovano: 0, napocitano: null,
        stav_pri_pocitani: null, napocital: null, napocitano_at: null, stav_pred_uzavrenim: null, zapsany_rozdil: null, pridano_rucne: true,
      });
    }
    return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify(id(4)) });
  });

  await page.route("**/rest/v1/inventory_stocktake_items*", async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const radek = data.inventory_stocktake_items[0];
    Object.assign(radek, r.request().postDataJSON());
    return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify([{ ...radek }]) });
  });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.locator('[data-tour="inventory-inventura"]').click();
  await page.locator('[data-tour="inventura-prvni-rozdelana"]').click();
  const ctecka = page.locator('[data-tour="inventura-ctecka"]').locator("xpath=descendant-or-self::input");
  // Rovnou ve stránce: klávesy z Playwrightu by na rozdělaný požadavek počkaly, skutečná čtečka nečeká.
  await ctecka.evaluate(async (el: HTMLInputElement) => {
    const nastav = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (let i = 0; i < 3; i++) {
      nastav.call(el, "KAB-1");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((ok) => setTimeout(ok, 60));
      el.form!.requestSubmit();
      await new Promise((ok) => setTimeout(ok, 60));
    }
  });
  // Přidání dílu trvá 0,7 s; počká se, až všechno doběhne, a teprve pak se počítá.
  await page.waitForTimeout(4_000);
  expect(data.inventory_stocktake_items[0]?.napocitano).toBe(3);
});
