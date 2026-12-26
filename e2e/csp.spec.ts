import { test, expect, type Page } from "@playwright/test";
import { prihlasSe } from "./pomocnici";

/**
 * CSP webové verze nesmí hlásit nic z běžné práce. V produkci se vynucuje;
 * dev server ji posílá jako Report-Only (inline preambule React Refresh).
 *
 * Na Cloudflare Pages jde hlavička z `_headers` (vite.config.web.ts). Pro E2E
 * ji posílá i dev server: playwright.config.ts ho pouští s `JOBI_CSP_DEV=1`
 * a vite.config.web.ts pak přidá tutéž politiku (src/lib/cspServis.ts, jen
 * s websocketem pro HMR). Prohlížeč porušení hlásí do konzole jako
 * „… The policy is report-only …“.
 *
 * Proč ne `page.route` + `route.fulfill`: takto podvržený dokument Chrome
 * bere jako „veřejný“ a zablokuje mu požadavky na 127.0.0.1 (Local Network
 * Access) – aplikace pak hlásí „Cloud není dostupný“.
 *
 * Inline preambule React Refresh z dev serveru v buildu není, její hlášení
 * se přeskakují; hashe inline skriptů z buildu hlídá src/lib/cspServis.test.ts.
 */

function sledujCsp(page: Page): string[] {
  const hlaseni: string[] = [];
  page.on("console", (m) => {
    const t = m.text();
    if (!/Content Security Policy/i.test(t)) return;
    // Preambule Vite/React Refresh v dev serveru (inline skript stránky).
    if (/script-src/.test(t) && /inline/i.test(t) && !/srcdoc/i.test(m.location().url ?? "")) return;
    hlaseni.push(t);
  });
  return hlaseni;
}


test("hlídání CSP funguje: požadavek na cizí server se nahlásí", async ({ page }) => {
  const hlaseni = sledujCsp(page);
  const odpoved = await page.goto("/");
  expect(odpoved?.headers()["content-security-policy-report-only"], "Dev server neposílá CSP – běží s JOBI_CSP_DEV=1?").toContain("script-src 'self'");
  await page.evaluate(() => fetch("https://example.com/csp-test", { mode: "no-cors" }).catch(() => {}));
  await expect.poll(() => hlaseni.some((h) => h.includes("connect-src")), { timeout: 10_000 }).toBe(true);
});

test("přihlášení, zakázky, nastavení a tisk dokladu nehlásí porušení CSP", async ({ page }) => {
  test.setTimeout(120_000);
  const hlaseni = sledujCsp(page);
  await prihlasSe(page);

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("dvoufázové");
  await page.getByRole("button", { name: /Můj účet/ }).first().click();
  await expect(page.locator("[data-sekce-zabezpeceni]")).toBeVisible({ timeout: 20_000 });

  // Tisk dokladu ve webu: iframe se sandboxem bez skriptů, měření dělá aplikace.
  const vysledek = await page.evaluate(async () => {
    const { printHtmlInBrowser } = await import("/src/lib/webPrint.ts");
    const { renderDocument, defaultTemplate, sampleData, DEFAULT_BRAND, DEFAULT_THEME } = await import("/jobidocs/core/index.ts");
    const html = renderDocument({ template: defaultTemplate("zakazkovy_list"), data: sampleData("zakazkovy_list", "long"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print", browserPrint: true } });
    // Headless Chromium tiskový dialog neotevírá – print() se hned vrátí.
    const zacatek = Date.now();
    await printHtmlInBrowser(html);
    const ramec = document.querySelector("iframe[title='Tiskový náhled']") as HTMLIFrameElement | null;
    const root = ramec?.contentDocument?.documentElement;
    return {
      sandbox: ramec?.getAttribute("sandbox") ?? null,
      fit: root?.dataset.fit ?? null,
      stran: root?.dataset.pages ?? null,
      cisloStrany: ramec?.contentDocument?.querySelector("[data-page-total]")?.textContent ?? null,
      ms: Date.now() - zacatek,
    };
  });
  expect(vysledek.sandbox).toBe("allow-same-origin allow-modals");
  expect(vysledek.fit, "Měření dokladu zvenku nedoběhlo.").toBe("done");
  expect(Number(vysledek.stran)).toBeGreaterThanOrEqual(1);

  await page.waitForTimeout(1_000);
  expect(hlaseni, `Porušení CSP:\n${hlaseni.join("\n")}`).toEqual([]);
});
