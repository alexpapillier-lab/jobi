import { test, expect, type Page } from "@playwright/test";
import { sestavCspServis } from "../src/lib/cspServis";
import { prihlasSe, SUPABASE_URL } from "./pomocnici";

/**
 * CSP webové verze (zatím Report-Only) nesmí hlásit nic z běžné práce.
 *
 * Na Cloudflare Pages jde hlavička z `_headers` (vite.config.web.ts). Dev
 * server ji neposílá, proto ji sem test přidá ke každému dokumentu – stejnou
 * politiku ze stejného modulu, jen s `dev: true` (websocket pro HMR).
 * Prohlížeč pak porušení hlásí v konzoli jako „[Report Only] Refused to …“.
 *
 * Inline skripty z dev serveru Vite (preambule React Refresh) v buildu
 * nejsou, jejich hlášení se proto přeskakují; hashe skriptů z buildu
 * hlídá unit test src/lib/cspServis.test.ts.
 */

const CSP = sestavCspServis({ supabaseUrl: SUPABASE_URL, hasheSkriptu: [], dev: true });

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

async function pridejCsp(page: Page): Promise<void> {
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const odpoved = await route.fetch();
    await route.fulfill({ response: odpoved, headers: { ...odpoved.headers(), "content-security-policy-report-only": CSP } });
  });
}

test("hlídání CSP funguje: požadavek na cizí server se nahlásí", async ({ page }) => {
  const hlaseni = sledujCsp(page);
  await pridejCsp(page);
  await page.goto("/");
  await page.evaluate(() => fetch("https://example.com/csp-test", { mode: "no-cors" }).catch(() => {}));
  await expect.poll(() => hlaseni.some((h) => h.includes("connect-src")), { timeout: 10_000 }).toBe(true);
});

test("přihlášení, zakázky, nastavení a tisk dokladu nehlásí porušení CSP", async ({ page }) => {
  test.setTimeout(120_000);
  const hlaseni = sledujCsp(page);
  await pridejCsp(page);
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
