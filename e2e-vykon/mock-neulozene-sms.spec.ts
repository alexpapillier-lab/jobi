import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Rozepsaný podpis SMS se při přechodu do jiné sekce tiše zahodil. */
test("odchod od rozepsaného podpisu SMS se nejdřív zeptá", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  const karta = page.getByTestId("sms-doplnky");
  const prepinac = karta.getByRole("switch").first();
  await prepinac.waitFor({ state: "attached", timeout: 15_000 });
  await prepinac.click({ force: true });
  await page.getByRole("button", { name: "Kontakty", exact: true }).first().click();
  await expect(page.getByRole("button", { name: /Zahodit/ }).last()).toBeVisible();
  await expect(karta).toBeVisible();

  // Neúspěšné uložení nesmí odejít ze sekce – změny by zmizely.
  await page.route("**/rest/v1/rpc/update_service_settings", (r) =>
    r.request().method() === "POST" ? r.fulfill({ status: 400, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"message":"výpadek"}' }) : r.fallback());
  await page.getByRole("button", { name: /^Uložit/ }).last().click();
  await expect(page.getByRole("dialog").getByText("Změny se neuložily.")).toBeVisible();
  await expect(karta).toBeVisible();
});
