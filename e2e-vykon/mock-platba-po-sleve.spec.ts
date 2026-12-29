import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

async function prihlas(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}

/** Tři zakázky po 1 000 Kč se slevou 10 %, pokladna zapnutá, první zakázka otevřená. */
async function otevriZakazku(page: Page) {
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
  return data;
}

/** Sleva se ukládá se zpožděním; okno platby otevřené hned po změně nesmí chtít starou cenu. */
test("po změně slevy chce okno platby hned novou částku", async ({ page }) => {
  await otevriZakazku(page);
  await page.getByPlaceholder("%", { exact: true }).fill("20");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await expect(okno).toBeVisible();
  // Hned, ne až po opravě na pozadí.
  expect((await okno.innerText()).replace(/\s/g, " ")).toMatch(/K zaplacení\s*800/);
});

/**
 * Okno je otevřené a zakázka se na pozadí načte znovu (třeba po uložení slevy).
 * Platba musí nést „zaplaceno dosud“ z otevření okna: jen tak server pozná,
 * že mezitím zaplatilo jiné zařízení, a nezapíše platbu podruhé.
 */
test("načtení na pozadí nezmění, s čím se okno platby otevřelo", async ({ page }) => {
  const data = await otevriZakazku(page);
  let nacteniPlateb = 0;
  page.on("request", (r) => { if (r.method() === "GET" && r.url().includes("/rest/v1/pokladna_pohyby")) nacteniPlateb++; });
  const zapisy: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/pokladna_zaplatit", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    zapisy.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ code: "PT409", message: "Zakázku mezitím zaplatil někdo jiný (zaplaceno je teď 50,00 Kč). Zkontrolujte částku a zaplaťte znovu.", details: null, hint: null }) });
  });
  await page.getByPlaceholder("%", { exact: true }).fill("20");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  await expect(okno).toBeVisible();
  const predtim = nacteniPlateb;
  // Jiné zařízení mezitím zapíše 50 Kč.
  data.pokladna_pohyby = [{ id: "99999999-0000-4000-8000-000000000002", service_id: data.services[0].id, pokladna_id: data.pokladny[0].id, ticket_id: data.tickets[0].id, invoice_id: null, smer: "prijem", druh: "zakazka", puvodni_druh: null, castka: 50, zpusob: "cash", storno_id: null, created_at: new Date().toISOString() }];
  await expect.poll(() => nacteniPlateb, { message: "zakázka se na pozadí načetla znovu" }).toBeGreaterThan(predtim);
  await page.waitForTimeout(500);
  await okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zakázku mezitím zaplatil někdo jiný/).first()).toBeVisible();
  await expect(okno).toBeHidden();
  expect(zapisy.map((z) => z.p_zaplaceno_dosud)).toEqual([0]);
});

/** Servis s více firmami: obsluha musí vidět, čí terminál vzít, a u firmy bez EET se zeptat. */
test("okno platby ukáže firmu a její terminál", async ({ page }) => {
  let firma: Record<string, unknown> | null = { nazev: "Druhá opravna s.r.o.", kod: "DO", eet: true };
  const dotazy: Record<string, unknown>[] = [];
  await otevriZakazku(page);
  await page.route("**/rest/v1/rpc/platba_firma", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    dotazy.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify(firma) });
  });
  await page.route("**/rest/v1/eet_nastaveni*", (route) => route.request().method() === "GET"
    ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify([{ id: "e1", firma_id: null, branch_id: null, rezim: "jobi", prostredi: "produkce" }]) })
    : route.fallback());
  const okno = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
  const stitek = okno.locator("[data-firma-platby]");
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await expect(stitek).toContainText("Platba jde pod firmu");
  await expect(stitek).toContainText("Druhá opravna s.r.o. (DO)");
  await okno.getByRole("button", { name: "Kartou" }).click();
  await expect(stitek).toContainText("Použijte terminál firmy");
  if (process.env.SNIMEK) await page.screenshot({ path: process.env.SNIMEK });
  expect(dotazy[0].p_ticket_id).toBeTruthy();
  await okno.getByRole("button", { name: "Zrušit" }).click();
  // Jediná firma: nic navíc.
  firma = null;
  await page.getByRole("button", { name: /^Zaplatit/ }).click();
  await expect(okno).toBeVisible();
  await page.waitForTimeout(300);
  await expect(stitek).toHaveCount(0);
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
