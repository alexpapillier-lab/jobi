import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Chybová hláška sama nezmizí – nesmí ležet přes tlačítka v hlavičce příjmu. */
test("hláška nezakryje křížek a dlouhý popis zařízení neroztáhne formulář", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/functions/v1/capture-create-token", (route) => route.fulfill({
    status: route.request().method() === "OPTIONS" ? 200 : 500,
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" },
    body: JSON.stringify({ error: "výpadek" }),
  }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Nová zakázka" }).first().click();
  const prijem = page.locator(".zk-prijem");
  await prijem.getByPlaceholder("Název nebo typ zařízení…").last().fill("Velmi dlouhý název zařízení, který se do jednoho řádku nevejde ".repeat(4));
  await prijem.getByRole("button", { name: /Přidat (další )?zařízení/ }).first().click();
  expect(await prijem.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);

  await prijem.getByRole("button", { name: "Vyfotit z telefonu (QR)" }).dispatchEvent("click");
  const hlasky = page.locator("[data-hlasky]");
  await expect(hlasky.locator("> *").first()).toBeVisible();
  await page.waitForTimeout(400);
  const hlavicka = await prijem.locator("> div").first().boundingBox();
  const hlaska = await hlasky.locator("> *").first().boundingBox();
  expect(hlaska!.y).toBeGreaterThanOrEqual(hlavicka!.y + hlavicka!.height - 1);
});

test("hledání bez výsledku v záložce nabídne hledat ve všech; Esc zavře nápovědu", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByPlaceholder(/Hledat/).first().fill("zzz-neexistuje");
  const vsude = page.getByRole("button", { name: "Hledat ve všech zakázkách" });
  await vsude.click();
  await expect(vsude).toHaveCount(0);

  await page.getByRole("button", { name: "Průvodce a novinky" }).click();
  const panel = page.getByRole("dialog", { name: "Průvodce a nápověda" });
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
