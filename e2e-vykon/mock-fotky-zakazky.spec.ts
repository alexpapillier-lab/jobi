import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Fotky se musí uložit k zakázce, i když ji člověk během nahrávání opustí,
 * a jedna neúspěšná nesmí zahodit ostatní.
 */
test("Fotky se uloží k zakázce i po přechodu na jinou", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const data = vytvorData(20);
  const [a] = data.tickets as { id: string; code: string }[];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const cors = { "access-control-allow-origin": "*" };
  const pokusy = new Map<string, number>();
  await page.route("**/storage/v1/object/diagnostic-photos/**", async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    const cesta = new URL(r.request().url()).pathname;
    pokusy.set(cesta, 1);
    await new Promise((ok) => setTimeout(ok, 500));
    // Druhá fotka neprojde ani napodruhé (2. a 3. požadavek).
    if (pokusy.size === 2 || pokusy.size === 3) return r.fulfill({ status: 500, headers: cors, contentType: "application/json", body: JSON.stringify({ message: "vypadek" }) });
    return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ Key: cesta }) });
  });
  const zapsano: string[][] = [];
  page.on("request", (r) => {
    if (r.method() !== "PATCH" || !r.url().includes("/rest/v1/tickets") || !r.url().includes(a.id)) return;
    const fotky = (r.postDataJSON() as { diagnostic_photos?: string[] } | null)?.diagnostic_photos;
    if (fotky) zapsano.push(fotky);
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').getByText(a.code).first().click();
  const detail = page.locator(".zk-detail");
  await expect(detail.getByText(a.code).first()).toBeVisible();
  const vstup = detail.locator('#detail-diagnostika-obsah input[type="file"][multiple]').last();
  if ((await vstup.count()) === 0) await detail.getByRole("button", { name: /^Diagnostika/ }).first().click();
  const png = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 40; c.getContext("2d")!.fillRect(0, 0, 40, 40); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  await vstup.setInputFiles([1, 2, 3].map((n) => ({ name: `f${n}.png`, mimeType: "image/png", buffer: png })));
  await page.getByRole("button", { name: "Další zakázka" }).click();
  await expect(detail.getByText(a.code)).toHaveCount(0);
  await expect.poll(() => zapsano.at(-1)?.length ?? 0, { timeout: 12_000 }).toBe(2);
  await expect(page.getByText(/1 fotka se nenahrála/)).toBeVisible();
});
