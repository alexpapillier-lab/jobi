/**
 * Marketingový web: nabídka anglické verze podle jazyka prohlížeče.
 * Soubory z web/ se podávají přímo, nic nejde do sítě.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser } from "@playwright/test";

const web = join(import.meta.dirname, "..", "web");
const TYPY: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", svg: "image/svg+xml", woff2: "font/woff2" };

async function otevri(browser: Browser, jazyky: string[], cesta = "/", sirka = 1280) {
  const kontext = await browser.newContext({ locale: jazyky[0], viewport: { width: sirka, height: 800 } });
  await kontext.addInitScript((j) => Object.defineProperty(navigator, "languages", { get: () => j }), jazyky);
  await kontext.route("**/*", (r) => {
    const p = new URL(r.request().url()).pathname;
    const soubor = [p.endsWith("/") ? `${p}index.html` : p, `${p}.html`].map((s) => join(web, s)).find((s) => /\.\w+$/.test(s) && existsSync(s));
    if (!soubor) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({ contentType: TYPY[soubor.split(".").pop()!] ?? "application/octet-stream", body: readFileSync(soubor) });
  });
  const page = await kontext.newPage();
  await page.goto(`http://web.test${cesta}`);
  return page;
}

for (const jazyky of [["cs-CZ"], ["sk-SK", "en"], ["en-US", "cs"]]) {
  test(`prohlížeč ${jazyky.join(" + ")}: bez nabídky`, async ({ browser }) => {
    const page = await otevri(browser, jazyky);
    await expect(page.locator("#hlavicka")).toBeVisible();
    await expect(page.locator(".nabidka-en")).toHaveCount(0);
  });
}

test("cizí prohlížeč: nabídka vede na protějšek stránky a zůstane se na češtině bez přesměrování", async ({ browser }) => {
  const page = await otevri(browser, ["de-DE", "en"], "/cenik");
  await expect(page.locator(".nabidka-en")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/cenik");
  await page.getByRole("link", { name: "View in English" }).click();
  await expect(page).toHaveURL("http://web.test/en/pricing");
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
  await page.goto("http://web.test/");
  await expect(page.locator("#hlavicka")).toBeVisible();
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
});

test("„Stay in Czech“ nabídku zavře napořád", async ({ browser }) => {
  const page = await otevri(browser, ["en-GB"]);
  await page.getByRole("button", { name: "Stay in Czech" }).click();
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
  await page.goto("http://web.test/funkce");
  await expect(page.locator("#hlavicka")).toBeVisible();
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
});

test("přepnutí odkazem Česky z anglické stránky se už neptá", async ({ browser }) => {
  const page = await otevri(browser, ["en-GB"], "/en/");
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
  await page.locator('a.nav-login[hreflang="cs"]').click();
  await expect(page).toHaveURL("http://web.test/");
  await expect(page.locator(".nabidka-en")).toHaveCount(0);
});

test("na telefonu se nabídka vejde", async ({ browser }) => {
  const page = await otevri(browser, ["en-GB"], "/", 360);
  await expect(page.locator(".nabidka-en")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/web-mobil.png` });
  // Otevřené menu musí být vidět celé i pod nabídkou.
  await page.locator("#menu > summary").click();
  const odkaz = page.locator('#menu a[href="/funkce"]').first();
  await expect(odkaz).toBeVisible();
  const lista = (await page.locator("#hlavicka").boundingBox())!;
  expect((await odkaz.boundingBox())!.y).toBeGreaterThanOrEqual(lista.y + lista.height - 1);
  if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/web-menu.png` });
  if (process.env.SNIMKY) { await page.setViewportSize({ width: 1280, height: 700 }); await page.screenshot({ path: `${process.env.SNIMKY}/web-pc.png` }); }
});
