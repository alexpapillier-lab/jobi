import { expect, test } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Díl doplněný k opravě na zakázce se musí zarezervovat, jinak se při dokončení neodečte ze skladu. */
test("změna dílů u opravy upraví rezervace skladu", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const [A, B] = ["12121212-0000-4000-8000-000000000001", "12121212-0000-4000-8000-000000000002"];
  const dil = (id: string, name: string) => ({ id, service_id: SERVIS, name, sku: null, price: 500, purchase_price: null, stock: 5, model_ids: [], repair_ids: [], category_id: null, created_at: "2026-01-01T00:00:00Z" });
  data.inventory_products = [dil(A, "Displej A"), dil(B, "Lepidlo B")];
  const t = data.tickets[0];
  Object.assign(t, { status: "in_progress", performed_repairs: [{ id: "o1", name: "Výměna displeje", type: "manual", price: 2000, productIds: [A] }] });
  data.inventory_reservations = [{ id: "r1", service_id: SERVIS, product_id: A, ticket_id: t.id, repair_entry_id: "o1", qty: 1, status: "reserved", created_at: "2026-12-01T00:00:00Z" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const volani: { rpc: string; dily?: string[] }[] = [];
  const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  await page.route(/rpc\/inventory_(reserve_for_repair|release_reservations)/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fallback();
    const rpc = r.request().url().includes("reserve_for_repair") ? "rezervuj" : "uvolni";
    volani.push(rpc === "rezervuj" ? { rpc, dily: r.request().postDataJSON().p_product_ids } : { rpc });
    return r.fulfill({ status: 200, headers: hlavicky, body: JSON.stringify({ reserved: 1, released: 1, shortages: [] }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: id } })), t.id);
  const opravy = page.locator('[data-tour="detail-opravy"]');
  const uloz = () => opravy.getByRole("button", { name: /^Uložit/ }).first().click();
  await opravy.getByRole("button", { name: "Upravit", exact: true }).first().click();
  await opravy.getByPlaceholder("Hledat produkt…").first().fill("Lepidlo");
  await opravy.getByText("Lepidlo B").first().click();
  await uloz();
  await expect.poll(() => volani, { timeout: 8_000 }).toEqual([{ rpc: "rezervuj", dily: [B] }]);
});
