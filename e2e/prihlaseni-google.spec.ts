import { test, expect, type Page, type Route } from "@playwright/test";
import { SUPABASE_URL } from "./pomocnici";

/**
 * Přihlášení přes Google – bez skutečného Google.
 *
 * Supabase Auth je tu podvržený na úrovni sítě (page.route): nastavení
 * hlásí zapnutý Google, `/auth/v1/authorize` místo Google rovnou
 * přesměruje zpátky s kódem a `/auth/v1/token?grant_type=pkce` vrátí
 * relaci. Ověřuje se, co dělá aplikace: kam tlačítko vede, že kód pozvánky
 * přežije přesměrování a že účet s 2FA po Google dostane výzvu ke kódu.
 * Že server bez aal2 data nevydá, hlídá e2e/mfa.spec.ts (nezávisí na tom,
 * čím se člověk přihlásil).
 */

const AUTH = `${SUPABASE_URL}/auth/v1`;
const KOD_POZVANKY = "PozvankaGoogle123";

/** JWT jen pro klienta (čte z něj `aal`, podpis ověřuje server). */
function token(aal: "aal1" | "aal2"): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const ted = Math.floor(Date.now() / 1000);
  return `${b({ alg: "HS256", typ: "JWT" })}.${b({ sub: "00000000-0000-4000-8000-00000000600d", aud: "authenticated", role: "authenticated", aal, amr: [{ method: "oauth", timestamp: ted }], exp: ted + 3600, iat: ted })}.podpis`;
}

function uzivatel(s2FA: boolean) {
  return {
    id: "00000000-0000-4000-8000-00000000600d",
    aud: "authenticated",
    role: "authenticated",
    email: "google@jobi.test",
    email_confirmed_at: new Date().toISOString(),
    app_metadata: { provider: "google", providers: ["email", "google"] },
    user_metadata: {},
    identities: [],
    factors: s2FA ? [{ id: "f1", friendly_name: "Telefon", factor_type: "totp", status: "verified", created_at: new Date().toISOString(), updated_at: new Date().toISOString() }] : [],
    created_at: new Date().toISOString(),
  };
}

/** Podvrhne Supabase Auth; vrací adresy, na které aplikace poslala přihlášení. */
async function podvrhniGoogle(page: Page, { s2FA }: { s2FA: boolean }): Promise<string[]> {
  const authorize: string[] = [];
  await page.route(`${AUTH}/health`, (r) => r.fulfill({ json: { name: "GoTrue" } }));
  await page.route(`${AUTH}/settings`, (r) => r.fulfill({ json: { external: { email: true, google: true, apple: false }, disable_signup: false } }));
  await page.route(`${AUTH}/authorize**`, (r: Route) => {
    authorize.push(r.request().url());
    const zpet = new URL(r.request().url()).searchParams.get("redirect_to") ?? "/";
    const cil = new URL(zpet);
    cil.searchParams.set("code", "kod-z-google-123456");
    return r.fulfill({ status: 302, headers: { location: cil.toString() } });
  });
  await page.route(`${AUTH}/token?grant_type=pkce`, (r) =>
    r.fulfill({
      json: {
        access_token: token("aal1"),
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "obnova-google",
        user: uzivatel(s2FA),
      },
    }),
  );
  await page.route(`${AUTH}/user`, (r) => r.fulfill({ json: uzivatel(s2FA) }));
  return authorize;
}

test("tlačítko vede na Supabase authorize s provider=google a návratem do aplikace (PKCE)", async ({ page }) => {
  const authorize = await podvrhniGoogle(page, { s2FA: true });
  await page.goto("/");
  const tlacitko = page.getByRole("button", { name: "Pokračovat přes Google" });
  await expect(tlacitko).toBeVisible();
  const aplikace = new URL(page.url());
  await tlacitko.click();
  await expect.poll(() => authorize.length).toBeGreaterThan(0);
  const url = new URL(authorize[0]);
  expect(url.origin + url.pathname).toBe(`${AUTH}/authorize`);
  expect(url.searchParams.get("provider")).toBe("google");
  expect(url.searchParams.get("redirect_to")).toBe(aplikace.origin + aplikace.pathname);
  expect(url.searchParams.get("code_challenge_method")?.toLowerCase()).toBe("s256");
  expect(url.searchParams.get("code_challenge")).toBeTruthy();
});

test("účet s 2FA musí po Google zadat kód stejně jako po hesle", async ({ page }) => {
  await podvrhniGoogle(page, { s2FA: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Pokračovat přes Google" }).click();
  await expect(page.getByRole("heading", { name: "Dvoufázové ověření" })).toBeVisible();
  await expect(page.getByPlaceholder("000000")).toBeVisible();
  // Kód ani tokeny v adrese nezůstaly.
  expect(new URL(page.url()).searchParams.has("code")).toBe(false);
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeHidden();
});

test("kód pozvánky z e-mailu přežije přesměrování přes Google a po přihlášení se přijme", async ({ page }) => {
  await podvrhniGoogle(page, { s2FA: false });
  const prijeti: string[] = [];
  await page.route(`${SUPABASE_URL}/functions/v1/invite-accept`, (r) => {
    prijeti.push(r.request().postData() ?? "");
    // Server odmítne pozvánku pro jiný e-mail – kontrola zůstává na něm.
    return r.fulfill({ status: 403, json: { error: "Pozvánka je pro jiný e-mail.", code: "email_mismatch" } });
  });
  await page.goto(`/?pozvanka=${KOD_POZVANKY}`);
  // Odkaz z pozvánky otevře registraci; Google je nabídnutý i tam.
  await page.getByRole("button", { name: "Pokračovat přes Google" }).click();
  await expect.poll(() => prijeti.length, { timeout: 20_000 }).toBeGreaterThan(0);
  expect(JSON.parse(prijeti[0])).toMatchObject({ token: KOD_POZVANKY });
});
