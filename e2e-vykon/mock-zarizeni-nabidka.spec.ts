import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nabídka „…“ u značky: v krátkém stromu z ní karta nechala vidět jen první položku. */
test("nabídka u značky je vidět celá", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const cas = "2026-01-01T00:00:00Z";
  await page.route("**/rest/v1/device_brands*", (route) => route.request().method() !== "GET" ? route.fallback() : route.fulfill({
    status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json", "content-range": "0-0/1" },
    body: JSON.stringify([{ id: "00000000-0000-4000-8000-00000000b001", name: "Značka", created_at: cas, public_visible: true, order_index: 0 }]),
  }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name: "Zařízení" }).click();
  const radek = page.locator(".devtree-row").first();
  await radek.hover();
  await radek.getByRole("button", { name: "Další akce" }).click();
  const polozky = page.locator(".devtree-menu button, .devtree-menu [role=menuitem]");
  await expect(polozky.last()).toBeVisible();
  const skryte = await polozky.evaluateAll((vse) => vse.filter((e) => {
    const r = e.getBoundingClientRect();
    const nahore = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !nahore || !e.contains(nahore);
  }).map((e) => e.textContent));
  expect(skryte).toEqual([]);
  await expect(page.locator(".devtree-menu")).toContainText("Smazat značku");
});

test("na telefonu je název opravy čitelný a stránka nepřetéká", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const cas = "2026-01-01T00:00:00Z";
  const id = (n: number) => `00000000-0000-4000-8000-00000000b00${n}`;
  const spolecne = { created_at: cas, public_visible: true, order_index: 0 };
  const tabulky: Record<string, unknown[]> = {
    device_brands: [{ id: id(1), name: "Značka", ...spolecne }],
    device_categories: [{ id: id(2), brand_id: id(1), name: "Telefony", ...spolecne }],
    device_models: [{ id: id(3), category_id: id(2), name: "Model 13", ...spolecne }],
    repairs: [1, 2].map((n) => ({ id: id(3 + n), name: `Výměna displeje ${n}`, price: 1999.9, estimated_time: 60, details: "", costs: 800.5, model_ids: [id(3)], product_ids: [], public_hidden_model_ids: [], warranty_months: 24, model_order: {}, ...spolecne })),
  };
  for (const [tabulka, radky] of Object.entries(tabulky)) {
    await page.route(new RegExp(`/rest/v1/${tabulka}(\\?|$)`), (route) => route.request().method() !== "GET" ? route.fallback() : route.fulfill({
      status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json", "content-range": `0-${radky.length - 1}/${radky.length}` },
      body: JSON.stringify(radky),
    }));
  }
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.getByRole("button", { name: "Více" }).click();
  await page.getByRole("button", { name: "Zařízení", exact: true }).first().click();
  const nazev = page.getByText("Výměna displeje 1", { exact: true });
  await expect(nazev).toBeVisible();
  expect(await nazev.evaluate((e) => e.getClientRects().length === 1 && e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  const smazat = await page.getByRole("button", { name: "Smazat" }).last().boundingBox();
  expect(smazat!.x + smazat!.width).toBeLessThanOrEqual(375);
});
