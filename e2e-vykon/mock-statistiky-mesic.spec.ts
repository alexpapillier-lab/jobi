import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Klik na měsíc v grafu mimo zvolené období ukazoval samé nuly. */
test("měsíc vybraný v grafu přepne období a druhý klik ho vrátí", async ({ page }) => {
  await pripojBackend(page, vytvorData(60), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const dotazy: string[] = [];
  const ted = new Date();
  const mesic = (zpet: number) => new Date(ted.getFullYear(), ted.getMonth() - zpet, 1);
  const mesice = Array.from({ length: 12 }, (_, i) => mesic(i)).map((d, i) => ({ year: d.getFullYear(), monthIndex: d.getMonth(), revenue: 10_000 + i, margin: 5_000, count: 3 }));
  await page.route("**/rest/v1/rpc/statistiky_prehled", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    dotazy.push(JSON.stringify(r.request().postDataJSON()));
    await r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ kpi: {}, mesice }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "statistics" } })));
  const graf = page.locator('[data-tour="statistics-trend"]');
  await graf.waitFor({ timeout: 15_000 });
  const sloupce = graf.locator(".st-graf__sloupec");
  await expect(sloupce).toHaveCount(12);
  const popisky = await sloupce.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));

  // Čtvrtý sloupec od konce = tři měsíce zpátky, mimo výchozí „Tento měsíc“.
  const od = mesic(3).toISOString();
  dotazy.length = 0;
  await sloupce.nth(8).click();
  await expect(sloupce.nth(8)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => dotazy.some((d) => d.includes(od))).toBe(true);
  // Graf zůstane stát, takže jde hned vybrat i novější měsíc.
  expect(await sloupce.evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")))).toEqual(popisky);

  dotazy.length = 0;
  await sloupce.nth(8).click();
  await expect(sloupce.nth(8)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => dotazy.some((d) => d.includes(mesic(0).toISOString()))).toBe(true);
});
