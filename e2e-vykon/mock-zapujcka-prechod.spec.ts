import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Rozepsaná půjčka se po přechodu rovnou na jinou zakázku nesmí nabídnout k uložení u ní. */
test("rozepsané náhradní zařízení se nepřenese na další zakázku", async ({ page }) => {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const [a, b] = data.tickets;
  Object.assign(a, { status: "in_progress", code: "ZKA0001" });
  Object.assign(b, { status: "in_progress", code: "ZKB0002" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const otevri = (id: unknown) => page.evaluate((i) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: i } })), id);
  const detail = page.locator(".zk-detail").first();
  // Obě zakázky už jednou otevřené: teprve pak se detail přepne bez nového vykreslení.
  await otevri(b.id);
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await otevri(a.id);
  await expect(detail.getByText("ZKA0001").first()).toBeVisible();
  await detail.getByRole("button", { name: "Půjčit náhradní zařízení" }).click();
  await detail.getByPlaceholder("např. iPhone SE 2020, černý").fill("iPhone SE pro zákazníka A");
  await otevri(b.id);
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await expect(detail.getByRole("button", { name: "Půjčit náhradní zařízení" })).toBeVisible();
  await expect(detail.getByRole("button", { name: "Uložit půjčení" })).toHaveCount(0);
});
