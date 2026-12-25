import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Statistiky otevřené přes půlnoc: po návratu na stránku nová čísla a nový měsíc, bez probliknutí. */
test("návrat na Statistiky načte čísla znovu a posune měsíc", async ({ page }) => {
  const dotazy: Array<{ p_od?: string; p_drill?: unknown }> = [];
  await pripojBackend(page, vytvorData(5) as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  page.on("request", (r) => { if (r.url().includes("/rpc/statistiky_prehled") && r.method() === "POST") dotazy.push(r.postDataJSON()); });
  const prejdi = (kam: string) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: d } })), kam);
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.clock.setFixedTime(new Date(2026, 11, 31, 23, 55));
  await prejdi("statistics");
  const stranka = page.locator('[data-tour="page-statistics"]');
  await expect.poll(() => dotazy.length).toBeGreaterThan(0);
  await expect(stranka.locator(".stats-skeleton")).toHaveCount(0);
  const mesice = () => dotazy.map((d) => (d.p_od ? new Date(d.p_od).getMonth() + 1 : null));
  expect(mesice()).toContain(12);
  expect(dotazy.some((d) => d.p_od && new Date(d.p_od).getFullYear() === 2027)).toBe(false);

  // Rychlé přepnutí tam a zpět nic netahá.
  const pred = dotazy.length;
  await prejdi("orders");
  await prejdi("statistics");
  await page.waitForTimeout(400);
  expect(dotazy.length).toBe(pred);

  await prejdi("orders");
  await page.clock.setFixedTime(new Date(2027, 0, 1, 0, 5));
  await page.evaluate(() => {
    const w = window as unknown as { kostra: number };
    w.kostra = 0;
    new MutationObserver(() => { if (document.querySelector(".stats-skeleton")) w.kostra += 1; }).observe(document.body, { childList: true, subtree: true });
  });
  await prejdi("statistics");
  await expect.poll(() => dotazy.some((d) => d.p_od && new Date(d.p_od).getFullYear() === 2027)).toBe(true);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as unknown as { kostra: number }).kostra)).toBe(0);
});
