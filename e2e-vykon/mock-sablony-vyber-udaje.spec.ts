import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nabídka údajů ve vlastnostech šablony se vejde do pravého panelu – u hodnoty řádku ji okraj vlevo uřízl. */
for (const sirka of [1440, 1100]) {
  test(`nabídka údajů není uříznutá, okno ${sirka}`, async ({ page }) => {
    await page.setViewportSize({ width: sirka, height: 900 });
    const data = vytvorData(3) as Record<string, unknown[]>;
    const servis = (data.services[0] as { id: string }).id;
    data.service_document_settings = [{ id: "sablony", service_id: servis, config: {}, version: 3, updated_at: "2026-12-01T09:00:00Z" }];
    await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "documents_sablony" } })));
    await page.locator("[data-tour=settings-sablony-otevrit]").click();
    await page.frameLocator(".cv-frame").locator("[data-block]").first().waitFor();
    // V užším okně je osnova zavřená.
    if (!(await page.locator(".ol-add").isVisible())) await page.locator(".ed-toolbar button").first().click();
    await page.locator(".ol-add").click();
    await page.locator(".ab-item").first().click();

    const vejdeSe = async () => {
      const nabidka = (await page.locator(".vp-menu").boundingBox())!;
      const panel = (await page.locator(".ed-pane-body").filter({ has: page.locator(".vp-menu") }).boundingBox())!;
      expect(nabidka.x).toBeGreaterThanOrEqual(panel.x);
      expect(nabidka.x + nabidka.width).toBeLessThanOrEqual(panel.x + panel.width);
      expect(nabidka.width).toBeGreaterThan(200);
    };
    await page.locator(".fr-value .vp-root button").first().click();
    await vejdeSe();
    await page.screenshot({ path: test.info().outputPath("nabidka.png") });
    await page.locator(".in-title").click();
    await page.locator(".in-actions .vp-root button").first().click();
    await vejdeSe();
  });
}
