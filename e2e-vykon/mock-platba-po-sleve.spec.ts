import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

async function prihlas(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}

/** Sleva se ukládá se zpožděním; okno platby otevřené hned po změně nesmí chtít starou cenu. */
test("po změně slevy chce okno platby hned novou částku", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const servis = data.services[0].id;
  data.service_settings = [{ service_id: servis, config: { pokladna: true } }];
  data.pokladny = [{ id: "99999999-0000-4000-8000-000000000001", service_id: servis, branch_id: null, nazev: "Hlavní", pocatecni_stav: 0, poradi: 0, archivovana_at: null }];
  data.invoices = [];
  for (const t of data.tickets) {
    Object.assign(t, { status: "received", ukazka: false, deleted_at: null, discount_type: "percentage", discount_value: 10, performed_repairs: [{ id: "r1", name: "Výměna displeje", type: "manual", price: 1000 }] });
  }
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/tickets*", async (route) => {
    const req = route.request();
    if (req.method() !== "PATCH") return route.fallback();
    const id = /^eq\.(.+)$/.exec(new URL(req.url()).searchParams.get("id") ?? "")?.[1];
    await new Promise((r) => setTimeout(r, 300));
    const radek = data.tickets.find((t) => t.id === id);
    if (radek) Object.assign(radek, req.postDataJSON());
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify(radek ? [radek] : []) });
  });
  await prihlas(page);
  await page.locator('[data-tour="orders-list"]').getByText(String(data.tickets[0].code)).first().click();
  await expect(page.getByRole("button", { name: /^Zaplatit 900/ })).toBeVisible();
  await page.getByPlaceholder("%", { exact: true }).fill("20");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await expect(okno).toBeVisible();
  // Hned, ne až po opravě na pozadí.
  expect((await okno.innerText()).replace(/\s/g, " ")).toMatch(/K zaplacení\s*800/);
});

/** Moduly se po obnovení teprve načítají; dočasné „nemáte“ nesmí uživatele odhodit na Zakázky. */
test("obnovení na novou verzi vrátí uživatele na Faktury", async ({ page }) => {
  await pripojBackend(page, vytvorData(3), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await prihlas(page);
  await page.route("**/rest/v1/service_entitlements*", async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.fallback(); });
  await page.evaluate(() => sessionStorage.setItem("jobi:po-obnove", JSON.stringify({ stranka: "invoices", at: Date.now() })));
  await page.reload();
  await expect(page.getByRole("button", { name: /Nová faktura/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByRole("button", { name: /Nová faktura/ }).first()).toBeVisible();
});
