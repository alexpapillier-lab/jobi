import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Smazání fotky je nevratné: napřed dotaz, pak zápis zakázky, a teprve potom soubor. */
test("Fotka se smaže až po potvrzení a soubor až po zápisu zakázky", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const data = vytvorData(20);
  const a = data.tickets[0] as { id: string; code: string; diagnostic_photos: string[] };
  const url = (n: number) => `http://localhost/storage/v1/object/public/diagnostic-photos/s/${a.id}/f${n}.jpg`;
  a.diagnostic_photos = [url(1), url(2)];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const poradi: string[] = [];
  await page.route("**/storage/v1/object/diagnostic-photos", async (r) => {
    if (r.request().method() !== "DELETE") return r.fallback();
    poradi.push(`soubor:${(r.request().postDataJSON() as { prefixes: string[] }).prefixes.join()}`);
    return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "[]" });
  });
  page.on("request", (r) => {
    if (r.method() !== "PATCH" || !r.url().includes("/rest/v1/tickets")) return;
    const f = (r.postDataJSON() as { diagnostic_photos?: string[] } | null)?.diagnostic_photos;
    if (f) poradi.push(`zakazka:${f.length}`);
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').getByText(a.code).first().click();
  const detail = page.locator(".zk-detail");
  await expect(detail.getByText(a.code).first()).toBeVisible();
  const krizky = detail.locator('#detail-diagnostika-obsah').getByRole("button", { name: "Smazat fotku" });
  if ((await krizky.count()) === 0) await detail.getByRole("button", { name: /^Diagnostika/ }).first().click();
  await expect(krizky).toHaveCount(2);

  await krizky.first().click();
  await expect(page.getByText("Smazat fotku?")).toBeVisible();
  await page.getByRole("button", { name: "Zrušit", exact: true }).last().click();
  await expect(page.getByText("Smazat fotku?")).toHaveCount(0);
  await expect(krizky).toHaveCount(2);
  expect(poradi).toEqual([]);

  await krizky.first().click();
  await page.getByText("Fotka se smaže natrvalo").waitFor();
  await page.getByRole("button", { name: "Smazat fotku", exact: true }).last().click();
  await expect(krizky).toHaveCount(1);
  await expect.poll(() => poradi.length).toBe(2);
  expect(poradi[0]).toBe("zakazka:1");
  expect(poradi[1]).toContain("f1.jpg");
});
