import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Na telefonu je řada tlačítek v hlavičce posuvná; „…“ (historie, reklamace, smazání) musí být vidět bez posouvání. */
test("detail zakázky na telefonu ukáže nabídku dalších akcí", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  for (const t of data.tickets) Object.assign(t, { status: "received", ukazka: false, deleted_at: null, customer_name: "Jana Nováková" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').getByText(String(data.tickets[0].code)).first().click();
  await expect(page.locator('[data-tour="detail-vystavit-fakturu"]')).toBeAttached();
  const dalsi = page.getByRole("button", { name: "Další akce" }).last();
  const box = await dalsi.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await dalsi.click();
  await expect(page.getByText("Smazat zakázku")).toBeVisible();
});
