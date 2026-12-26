import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Údaje firmy se ukládají jako jeden celek. Když se ze serveru nenačtou,
 * formulář je prázdný a uložení by přepsalo IČO, účet i kontakty.
 */
test("nenačtené údaje firmy nejde uložit; po obnovení se doplní a rozepsaná změna zůstane", async ({ page }) => {
  const data = vytvorData(20) as Record<string, unknown[]>;
  const servis = (data.services[0] as { id: string }).id;
  data.service_settings = [{ service_id: servis, config: { abbreviation: "VS", companyData: { name: "Servis Vzor", abbreviation: "VS", ico: "12345678", addressStreet: "Dlouhá 1", addressCity: "Brno", addressZip: "60200", bankAccount: "123/0100" } } }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });

  let vypadek = true;
  const ulozeno: unknown[] = [];
  await page.route("**/rest/v1/service_settings*", (r) => (vypadek && r.request().method() === "GET"
    ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: '{"message":"vypadek"}' })
    : r.fallback()));
  await page.route("**/rest/v1/rpc/update_service_settings", (r) => { if (r.request().method() === "POST") ulozeno.push(r.request().postDataJSON()); return r.fallback(); });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_basic" } })));

  await expect(page.getByText("Nastavení servisu se nepodařilo načíst")).toBeVisible();
  const pole = (klic: string) => page.locator(`[data-tour="settings-firma-${klic}"] input`).first();
  await pole("nazev").fill("Servis Nový");
  await pole("zkratka").fill("VS");
  await page.getByRole("button", { name: /Uložit/ }).first().click();
  await expect(page.getByText("Údaje firmy se zatím nenačetly ze serveru").first()).toBeVisible();
  expect(ulozeno).toHaveLength(0);

  vypadek = false;
  // Po neúspěšném uložení si aplikace údaje načítá sama; tlačítko může zmizet dřív, než na něj test klikne.
  const znovu = page.getByRole("button", { name: "Načíst znovu" });
  await expect(async () => {
    if (await znovu.isVisible()) await znovu.click({ timeout: 1000 });
    await expect(page.locator('[data-tour="settings-firma-ico"] input').first()).toHaveValue("12345678", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(pole("nazev")).toHaveValue("Servis Nový");
  await page.getByRole("button", { name: /Uložit/ }).first().click();
  await expect.poll(() => ulozeno.length).toBe(1);
  expect(JSON.stringify(ulozeno[0])).toContain("123/0100");
});

test("nenačtená hodinová sazba se kliknutím do pole nesmaže", async ({ page }) => {
  const data = vytvorData(20) as Record<string, unknown[]>;
  const servis = (data.services[0] as { id: string }).id;
  data.service_settings = [{ service_id: servis, config: { hodinova_sazba: 900 } }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let vypadek = true;
  let zapisu = 0;
  await page.route("**/rest/v1/service_settings*", (r) => (vypadek && r.request().method() === "GET"
    ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: '{"message":"vypadek"}' })
    : r.fallback()));
  await page.route("**/rest/v1/rpc/update_service_settings", (r) => { if (r.request().method() === "POST") zapisu++; return r.fallback(); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "orders_prace" } })));
  const sazba = page.getByLabel("Výchozí hodinová sazba v Kč za hodinu");
  await expect(page.getByText("Nastavení servisu se nepodařilo načíst")).toBeVisible();
  await expect(sazba).toBeDisabled();
  expect(zapisu).toBe(0);
  vypadek = false;
  await page.getByRole("button", { name: "Načíst znovu" }).click();
  await expect(sazba).toHaveValue("900");
  await expect(sazba).toBeEnabled();
});

test("nenačtené propojení s fakturační aplikací se netváří jako nepřipojené", async ({ page }) => {
  const data = vytvorData(3) as Record<string, unknown[]>;
  const servis = (data.services[0] as { id: string }).id;
  data.service_entitlements.push({ ...(data.service_entitlements[0] as object), module: "accounting" });
  data.service_integrations = [{ service_id: servis, provider: "idoklad", config: { client_id: "zkouska" }, active: true, last_ok_at: null, last_error: null }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let vypadek = true;
  await page.route(/\/rest\/v1\/service_integrations\?/, (r) => (vypadek && r.request().method() === "GET"
    ? r.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: '{"message":"vypadek"}' })
    : r.fallback()));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_billing" } })));
  await expect(page.getByText("Propojení s fakturační aplikací")).toBeVisible();
  const hlaska = page.getByRole("alert").filter({ hasText: "Propojení se nepodařilo načíst" });
  await expect(hlaska).toBeVisible();
  await expect(page.getByRole("button", { name: "Připojit", exact: true })).toHaveCount(0);
  vypadek = false;
  await hlaska.getByRole("button", { name: "Zkusit znovu" }).click();
  await expect(page.getByText("Připojeno", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Připojit", exact: true })).toHaveCount(1);
});

test("telefon: název fakturační služby se vedle tlačítek neláme po písmenech", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = vytvorData(3) as Record<string, unknown[]>;
  const servis = (data.services[0] as { id: string }).id;
  data.service_entitlements.push({ ...(data.service_entitlements[0] as object), module: "accounting" });
  data.service_integrations = ["idoklad", "fakturoid"].map((provider) => ({ service_id: servis, provider, config: { client_id: "zkouska" }, active: true, last_ok_at: null, last_error: null }));
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  // Falešný server filtr podle služby u jednoho řádku nerozliší spolehlivě, odpovíme sami.
  await page.route(/\/rest\/v1\/service_integrations\?/, (r) => (r.request().method() === "GET"
    ? r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: (data.service_integrations as { provider: string }[]).find((x) => r.request().url().includes(`eq.${x.provider}`)) })
    : r.fallback()));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_billing" } })));
  await expect(page.getByText("Připojeno", { exact: true })).toHaveCount(2);
  for (const nazev of ["iDoklad", "Fakturoid"]) {
    expect((await page.getByText(nazev, { exact: true }).first().boundingBox())!.height).toBeLessThan(30);
  }
});
