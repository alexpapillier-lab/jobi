import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Zpráva rozepsaná jednomu kolegovi nesmí po přepnutí konverzace zůstat
 * v poli – Enter by ji poslal celému servisu. U kolegy naopak počká.
 */
test("Rozepsaná zpráva patří jen své konverzaci", async ({ page }) => {
  const KOLEGA = "00000000-0000-4000-8000-00000000c01e";
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(20);
  const servis = String((data.service_memberships as { service_id: string }[])[0].service_id);
  data.service_entitlements.push({ service_id: servis, module: "tym", active: true, valid_until: null, quota: null });
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/chat_kanaly*", (r) =>
    r.request().method() === "OPTIONS"
      ? r.fallback()
      : r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify([{ kanal: "servis", nazev: "Servis" }, { kanal: `dm:${KOLEGA}`, nazev: "Kolega Test" }]) }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

  await page.locator("[data-chat-bublina]").click();
  const pole = page.getByLabel("Text zprávy");
  const kanaly = page.getByRole("listbox", { name: "Kanály" });
  const otevri = async (nazev: RegExp) => {
    if (!(await kanaly.isVisible())) await page.getByRole("button", { name: /konverzac/i }).first().click();
    await kanaly.getByRole("option", { name: nazev }).click();
  };

  await otevri(/^Kolega Test/);
  await pole.fill("Jen pro tebe");
  await otevri(/^Servis/);
  await expect(pole).toHaveValue("");
  await pole.fill("Ahoj všem");
  await otevri(/^Kolega Test/);
  await expect(pole).toHaveValue("Jen pro tebe");

  // Zavření panelu koncept nezahodí, odeslání vyprázdní jen svou konverzaci.
  await page.locator("[data-chat-bublina]").click();
  await expect(pole).toBeHidden();
  await page.locator("[data-chat-bublina]").click();
  if (!(await pole.isVisible())) await otevri(/^Kolega Test/);
  await expect(pole).toHaveValue("Jen pro tebe");
  await pole.press("Enter");
  await expect(pole).toHaveValue("");
  await otevri(/^Servis/);
  await expect(pole).toHaveValue("Ahoj všem");
});
