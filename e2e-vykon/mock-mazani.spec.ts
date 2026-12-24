import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

async function prihlas(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}
const jdi = (page: Page, detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);

/** Odstraněná oprava jde vzít zpět i s ručně upravenou cenou, na původní místo. */
test("Odstraněnou opravu jde vzít zpět", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const data = vytvorData(20);
  const a = data.tickets[0] as { id: string; performed_repairs: unknown };
  a.performed_repairs = [
    { id: "r1", name: "Výměna displeje", type: "manual", price: 1234 },
    { id: "r2", name: "Čištění konektoru", type: "manual", price: 300 },
  ];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapsano: { id: string; price: number }[][] = [];
  page.on("request", (r) => {
    if (r.method() !== "PATCH" || !r.url().includes("/rest/v1/tickets")) return;
    const o = (r.postDataJSON() as { performed_repairs?: { id: string; price: number }[] } | null)?.performed_repairs;
    if (o) zapsano.push(o);
  });
  await prihlas(page);
  await jdi(page, { page: "orders", openTicketId: a.id });
  const detail = page.locator(".zk-detail");
  await expect(detail.getByText("Výměna displeje").first()).toBeVisible();
  await detail.getByRole("button", { name: "Odstranit", exact: true }).first().click();
  await expect.poll(() => zapsano.at(-1)?.map((o) => o.id)).toEqual(["r2"]);
  await page.getByRole("button", { name: "Vzít zpět" }).click();
  await expect.poll(() => zapsano.at(-1)?.map((o) => `${o.id}:${o.price}`)).toEqual(["r1:1234", "r2:300"]);
  await expect(detail.getByText("Výměna displeje").first()).toBeVisible();
});

/** Smazání kategorie sebere zařazení všem dílům, proto se napřed zeptá. */
test("Kategorie dílů se smaže až po potvrzení", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(5);
  const id = (n: number) => `77777777-0000-4000-8000-00000000000${n}`;
  data.inventory_warehouses = [{ id: id(1), service_id: SERVIS, name: "Sklad", is_default: true, branch_id: null, order_index: 1, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_product_categories = [{ id: id(2), service_id: SERVIS, name: "Displeje", model_ids: [], order_index: 1, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_products = [{ id: id(3), service_id: SERVIS, name: "Displej A", category_id: id(2), model_ids: [], repair_ids: [], stock: 1, price: 100, created_at: "2026-01-01T00:00:00Z" }];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.addInitScript(() => localStorage.setItem("jobsheet_inventory_admin_open", "1"));
  await prihlas(page);
  await jdi(page, { page: "inventory" });
  const kos = page.getByRole("button", { name: "Smazat kategorii" });
  await page.locator('[data-tour="page-inventory"]').getByText("Displej A").first().waitFor();
  await kos.first().click();
  await expect(page.getByText("Smazat kategorii „Displeje“?")).toBeVisible();
  await expect(page.getByText(/počet dílů: 1/)).toBeVisible();
  await page.getByRole("button", { name: "Zrušit", exact: true }).last().click();
  await expect(page.getByText("Smazat kategorii „Displeje“?")).toHaveCount(0);
  await expect(kos).toHaveCount(1);
});
