import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

async function otevriStatistiky(page: Page) {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "statistics" } })));
  await page.locator(".st-export").waitFor({ timeout: 15_000 });
}

/** Když server statistiky nespočítá, změna období nechávala stránku navždy načítat. */
test("po výpadku statistik se stránka po změně období donačte", async ({ page }) => {
  await pripojBackend(page, vytvorData(60), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let dotazu = 0;
  await page.route("**/rest/v1/rpc/statistiky_prehled", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    dotazu++;
    await r.fulfill({ status: 400, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ message: "vypadek", code: "XX000" }) });
  });
  await otevriStatistiky(page);
  const nacitani = page.getByText("Načítání statistik…");
  const trzby = page.locator(".st-hero").getByText("Tržby", { exact: true });
  await expect(trzby).toBeVisible({ timeout: 15_000 });
  const pred = dotazu;
  await page.locator(".st-sipka").first().click();
  await expect.poll(() => dotazu).toBeGreaterThan(pred);
  await expect(nacitani).toHaveCount(0, { timeout: 10_000 });
  await expect(trzby).toBeVisible();
});

/** Zalomené tlačítko Export stálo vlevo a nabídka se otevřela pod levým menu. */
test("nabídka Export je celá vidět při každé šířce okna", async ({ page }) => {
  await pripojBackend(page, vytvorData(60), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await otevriStatistiky(page);
  // Jednorázová zpráva o novém vzhledu by na telefonu nabídku překryla.
  await page.getByText("Jobi má nový vzhled").waitFor();
  await page.locator(".hl--info").getByRole("button", { name: "Zavřít" }).click();
  await page.locator(".st-export > button").click();
  const polozky = page.locator(".st-menu button");
  await expect(polozky.first()).toBeVisible();
  for (const width of [1600, 1440, 1360, 1280, 1200, 1120, 1024, 940, 820, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // Spodní lišta se dokreslí až po zúžení; na telefonu zakrývala poslední položku.
    if (width <= 900) await expect(page.locator(".app-spodni__plus")).toBeVisible();
    const zakryte = await polozky.evaluateAll((e) => e.filter((x) => {
      const r = x.getBoundingClientRect();
      return ![r.left + 3, r.right - 3].every((bod) => x.contains(document.elementFromPoint(bod, r.top + r.height / 2)));
    }).length);
    expect(zakryte, `šířka ${width}`).toBe(0);
  }
});
