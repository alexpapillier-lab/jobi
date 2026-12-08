import { createHmac } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, funkce } from "./pomocnici";

/**
 * Dvoufázové ověření (TOTP) a pravidlo hesla.
 *
 * Test si zakládá VLASTNÍ účet a servis: kdyby spadl uprostřed, zůstal by
 * účtu zapnutý druhý faktor – a sdílené účty e2e@jobi.test / technik by pak
 * nepustily dál žádný jiný test. Jede proti lokálnímu Supabase v CI
 * (supabase/config.toml má TOTP zapnuté), registrace tu nic nestojí.
 */

const ANON = (process.env.VITE_SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim();

/** RFC 6238: šestimístný kód pro daný base32 klíč a čas. */
function totp(tajemstvi: string, cas = Date.now()): string {
  const abeceda = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bity = "";
  for (const z of tajemstvi.replace(/=+$/, "").toUpperCase()) bity += abeceda.indexOf(z).toString(2).padStart(5, "0");
  const klic = Buffer.from(bity.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const citac = Buffer.alloc(8);
  citac.writeBigUInt64BE(BigInt(Math.floor(cas / 1000 / 30)));
  const h = createHmac("sha1", klic).update(citac).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

/** Počká na začátek dalšího 30s okna – Supabase nemusí vzít tentýž kód dvakrát. */
async function dalsiOkno(page: Page): Promise<void> {
  const zbyva = 30_000 - (Date.now() % 30_000);
  await page.waitForTimeout(zbyva + 1_000);
}

async function prihlas(page: Page, email: string, heslo: string): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(heslo);
  await page.getByRole("button", { name: "Přihlásit se" }).click();
}

async function odhlasLokalne(page: Page): Promise<void> {
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto("/");
}

async function otevriMujUcet(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("dvoufázové");
  await page.getByRole("button", { name: /Můj účet/ }).first().click();
  await hledani.fill("");
  await expect(page.locator("[data-sekce-zabezpeceni]")).toBeVisible({ timeout: 20_000 });
}

test("registrace ukazuje pravidlo hesla a krátké heslo nepustí", async ({ page }) => {
  await page.goto("/?registrace=1");
  await expect(page.locator("[data-pravidlo-hesla]").first()).toHaveText("Alespoň 8 znaků.");
  await page.locator('input[type="email"]').first().fill(`e2e-kratke-${Date.now().toString(36)}@jobi.test`);
  const hesla = page.locator('input[type="password"]');
  await hesla.nth(0).fill("Kratke7");
  await hesla.nth(1).fill("Kratke7");
  // minLength pole by odeslání zastavilo v prohlížeči; zkoušíme hlášku aplikace.
  await page.evaluate(() => document.querySelectorAll("input[minlength]").forEach((i) => i.removeAttribute("minlength")));
  await page.getByRole("button", { name: "Registrovat se" }).click();
  await expect(page.getByRole("alert")).toContainText("alespoň 8 znaků");
});

test("dvoufázové ověření: zapnutí v profilu, kód při přihlášení, vypnutí", async ({ page }) => {
  test.setTimeout(240_000);
  expect(SUPABASE_URL && ANON, "Chybí VITE_SUPABASE_URL / klíč.").toBeTruthy();

  // Vlastní účet a servis (viz komentář nahoře).
  const email = `e2e-mfa-${Date.now().toString(36)}@jobi.test`;
  const heslo = `Mfa-${Math.random().toString(36).slice(2)}-E2e`;
  const klient = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: reg, error: regChyba } = await klient.auth.signUp({ email, password: heslo });
  expect(regChyba, regChyba?.message).toBeNull();
  const token = reg.session?.access_token;
  expect(token, "Registrace nevrátila relaci (potvrzování e-mailu?).").toBeTruthy();
  const servis = await page.request.post(funkce("service-create"), {
    headers: { "Content-Type": "application/json", apikey: ANON, Authorization: `Bearer ${token}` },
    data: { name: `E2E MFA ${Date.now().toString(36)}` },
  });
  expect(servis.status(), await servis.text()).toBe(200);

  // 1) Bez MFA projde samotné heslo.
  await prihlas(page, email, heslo);
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });

  // 2) Zapnutí v profilu: klíč z obrazovky → kód.
  await otevriMujUcet(page);
  const sekce = page.locator("[data-sekce-zabezpeceni]");
  await expect(sekce.getByText("Vypnuto. Přihlášení chce jen heslo.")).toBeVisible();
  await sekce.getByRole("button", { name: "Zapnout" }).click();
  const klic = (await page.locator("[data-mfa-klic]").innerText()).trim();
  expect(klic).toMatch(/^[A-Z2-7]{16,}$/);
  await expect(page.locator('[data-mfa-zapnuti] img[alt^="QR"]')).toBeVisible();
  await page.locator("[data-mfa-zapnuti]").getByLabel("Kód z ověřovací aplikace").fill(totp(klic));
  await page.locator("[data-mfa-zapnuti]").getByRole("button", { name: "Zapnout" }).click();
  await expect(sekce.getByText(/Zapnuto \(1 zařízení\)/)).toBeVisible({ timeout: 20_000 });

  // 3) Nové přihlášení chce kód; špatný neprojde, aplikace se neukáže.
  await odhlasLokalne(page);
  await prihlas(page, email, heslo);
  const krok = page.locator("[data-overeni-kodem]");
  await expect(krok).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeHidden();
  const spatny = totp(klic) === "000000" ? "111111" : "000000";
  await krok.getByLabel("Kód z ověřovací aplikace").fill(spatny);
  await krok.getByRole("button", { name: "Ověřit a pokračovat" }).click();
  await expect(krok.getByRole("alert")).toContainText("Kód nesedí");

  await dalsiOkno(page);
  await krok.getByLabel("Kód z ověřovací aplikace").fill(totp(klic));
  await krok.getByRole("button", { name: "Ověřit a pokračovat" }).click();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });

  // 4) Vypnutí (Supabase ho dovolí jen relaci ověřené kódem).
  await otevriMujUcet(page);
  await sekce.getByRole("button", { name: "Odebrat" }).click();
  // Potvrzovací dialog je v portálu na konci stránky – jeho tlačítko je poslední „Odebrat“.
  await expect(page.getByText("Odebrat ověřovací aplikaci?")).toBeVisible();
  await page.getByRole("button", { name: "Odebrat", exact: true }).last().click();
  await expect(sekce.getByText("Vypnuto. Přihlášení chce jen heslo.")).toBeVisible({ timeout: 20_000 });

  // 5) A přihlášení zase chce jen heslo.
  await odhlasLokalne(page);
  await prihlas(page, email, heslo);
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
});
