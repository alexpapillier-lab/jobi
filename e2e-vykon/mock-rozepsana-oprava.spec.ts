import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Přechod z otevřené zakázky šipkou rovnou na sousední: oprava
 * rozepsaná u první nesmí zůstat ve formuláři druhé – přidala by se cizí práce.
 */
test("Rozepsaná oprava nepřejde na jinou zakázku", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const data = vytvorData(20);
  const [a] = data.tickets as { id: string; code: string }[];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  const otevri = (id: string) =>
    page.evaluate((x) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: x } })), id);

  const popis = page.getByLabel("Popis práce");
  const hodinova = page.getByText("Hodinová práce", { exact: true });
  await otevri(a.id);
  // Obě zakázky napřed načíst: teprve pak se mezi nimi přechází bez načítání, tedy bez zavření detailu.
  const detail = page.locator(".zk-detail");
  await expect(hodinova).toBeVisible();
  await page.getByRole("button", { name: "Další zakázka" }).click();
  await expect(detail.getByText(a.code)).toHaveCount(0);
  await expect(hodinova).toBeVisible();
  await page.getByRole("button", { name: "Předchozí zakázka" }).click();
  await expect(detail.getByText(a.code).first()).toBeVisible();
  await hodinova.click();
  await popis.fill("Práce pro první zakázku");
  await page.getByRole("button", { name: "Další zakázka" }).click();
  await expect(detail.getByText(a.code)).toHaveCount(0);
  await expect(popis).toBeHidden();
  await hodinova.click();
  await expect(popis).not.toHaveValue("Práce pro první zakázku");
});
