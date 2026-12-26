import type { Page, Route } from "@playwright/test";
import { SERVIS, UZIVATEL } from "./mock/backend";
import { TECHNIK2, bezPohybu, cekejNaZakazky, den, krokBezHlasek, prihlas, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: přihlášení, pozvánky, založení servisu, přepínání účtů a výpadek spojení (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
/** Odpovědi serveru podle „METODA cesta“; co tu není, vyřídí falešný server. */
type Odpoved = { status?: number; telo?: unknown; /** Spojení spadne. */ spadne?: boolean; /** Odpověď nikdy nepřijde. */ visi?: boolean };
const odpovedi = new WeakMap<Page, Map<string, Odpoved>>();
const server = async (page: Page) => {
  const o = new Map<string, Odpoved>([["GET auth/v1/settings", { telo: { external: { google: true, apple: true } } }]]);
  odpovedi.set(page, o);
  await page.route(/\/(auth|rest|functions)\/v1\//, (route: Route) => {
    const req = route.request(), r = o.get("*") ?? o.get(`${req.method()} ${new URL(req.url()).pathname.slice(1)}`);
    if (!r || req.method() === "OPTIONS") return route.fallback();
    if (r.visi) return;
    if (r.spadne) return route.abort();
    return route.fulfill({ status: r.status ?? 200, headers: hlavicky, contentType: "application/json", body: JSON.stringify(r.telo ?? {}) });
  });
};
const odpovez = (s: Scena, klic: string, r: Odpoved | null) => { const o = odpovedi.get(s.page)!; if (r) o.set(klic, r); else o.delete(klic); };
const chybaAuth = (error_code: string, msg = "x", status = 400): Odpoved => ({ status, telo: { code: status, error_code, msg } });
const chybaFn = (error: string, code?: string, status = 400): Odpoved => ({ status, telo: { error, ...(code ? { code } : {}) } });

const UCET = { id: UZIVATEL, aud: "authenticated", role: "authenticated", email: "vykon@jobi.test", app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2025-01-01T00:00:00Z" };
const relace = (zmena: Record<string, unknown> = {}) => ({ access_token: "mock.jwt.token", token_type: "bearer", expires_in: 2592000, expires_at: 1799000000, refresh_token: "mock-refresh", user: { ...UCET, ...zmena } });
const TOKEN = "POST auth/v1/token";
const VLASTNI = ["Jana Nová", "Opravna Růžek"];

const nacti = async (s: Scena, cesta = "/") => { await s.page.goto(cesta); await s.page.locator("form").first().waitFor(); await bezPohybu(s.page); await s.page.waitForTimeout(400); };
/** Tlačítka formuláře mimo „oko“ u hesla a odeslání. */
const VEDLEJSI = "form button[type=button]:not([data-oko-hesla])";
const PREPNOUT = "form ~ div button";
const vypln = async (s: Scena, hodnoty: string[], co = "form input:not([type=checkbox])") => { for (const [i, h] of hodnoty.entries()) await s.page.locator(co).nth(i).fill(h); };
const odesli = async (s: Scena) => { await s.zkus("form button[type=submit]"); await s.page.waitForTimeout(400); };

prohlidka("prihlaseni", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "body", vlastni: VLASTNI, nejmene: 30 }, async (s) => {
  const { page, krok, zkus } = s;
  await page.locator("[data-prihlaseni-google]").waitFor();
  await krok("prihlaseni");
  await vypln(s, ["novy@example.test", "tajne-heslo"]);
  await zkus("[data-oko-hesla]");
  await krok("videt-heslo");
  for (const [jmeno, r] of [
    ["spatne", chybaAuth("invalid_credentials", "Invalid login credentials")], ["casto", chybaAuth("over_request_rate_limit", "x", 429)],
    ["sit", { spadne: true }], ["neznama", chybaAuth("neco_noveho", "Something new")], ["neovereny", chybaAuth("email_not_confirmed", "Email not confirmed")],
  ] as [string, Odpoved][]) { odpovez(s, TOKEN, r); await odesli(s); await krok(`chyba-${jmeno}`); }
  odpovez(s, "POST auth/v1/resend", chybaAuth("neco_noveho"));
  await zkus("[data-poslat-overeni-znovu]"); await page.waitForTimeout(400);
  await krok("znovu-chyba");
  odpovez(s, "POST auth/v1/resend", {});
  await zkus("[data-poslat-overeni-znovu]"); await page.waitForTimeout(400);
  await krok("znovu-poslano");

  // Registrace a kód z pozvánky.
  await zkus(PREPNOUT);
  await krok("registrace");
  await vypln(s, ["novy@example.test", "tajne-heslo", "jine-heslo"]);
  await odesli(s);
  await krok("registrace-neshoda");
  await vypln(s, ["novy@example.test", "abc", "abc"]);
  await page.locator("form").first().evaluate((f: HTMLFormElement) => { f.noValidate = true; });
  await odesli(s);
  await krok("registrace-kratke");
  for (const [jmeno, r] of [["existuje", chybaAuth("user_already_exists")], ["slabe", chybaAuth("weak_password")], ["adresa", chybaAuth("email_address_invalid")], ["vypnuto", chybaAuth("signup_disabled")]] as [string, Odpoved][]) {
    odpovez(s, "POST auth/v1/signup", r);
    await vypln(s, ["novy@example.test", "tajne-heslo", "tajne-heslo"]);
    await odesli(s);
    await krok(`registrace-${jmeno}`);
  }
  odpovez(s, "POST auth/v1/signup", { telo: { ...UCET, email: "novy@example.test", confirmation_sent_at: den(0, 9) } });
  await odesli(s);
  await krok("registrace-hotovo");
  await zkus(VEDLEJSI);
  await krok("kod-prazdny");
  const INFO = "POST functions/v1/invite-info";
  const kod = async (hodnota: string, r: Odpoved, jmeno: string) => { odpovez(s, INFO, r); await page.locator("#login-kod-pozvanky").fill(hodnota); await page.waitForTimeout(1_100); await krok(jmeno); };
  await kod("spatny-kod-1", chybaFn("Pozvánka nenalezena. Zkontrolujte kód, nebo požádejte o novou – mohla být zrušená.", "invite_not_found", 404), "kod-spatny");
  await kod("spatny-kod-2", chybaFn("Tahle pozvánka už byla použitá. Máte-li účet, stačí se přihlásit.", "invite_used", 410), "kod-pouzity");
  await kod("spatny-kod-3", chybaFn("Pozvánka vypršela 3. 12. 2026. Požádejte toho, kdo vás zval, ať ji pošle znovu.", "invite_expired", 410), "kod-vyprsel");
  await kod("spatny-kod-4", chybaFn("Pozvánku se nepodařilo načíst. Zkuste to prosím znovu.", undefined, 500), "kod-server");
  const info = { email: "novy@example.test", serviceName: "Opravna Růžek", role: "member", expiresAt: den(5, 9), zve: "Jana Nová", maUcet: false };
  await kod("dobry-kod-1", { telo: info }, "kod-nacteny");
  await kod("dobry-kod-2", { telo: { ...info, role: "admin", zve: null, serviceName: "", maUcet: true } }, "kod-ma-ucet");

  // Zapomenuté heslo.
  await zkus(PREPNOUT);
  await krok("zpet-na-prihlaseni");
  await zkus(VEDLEJSI);
  await krok("obnova");
  const POSLI = "POST functions/v1/password-reset-request", ZMEN = "POST functions/v1/password-reset-confirm";
  odpovez(s, POSLI, chybaFn("E-mail s kódem se teď nepodařilo odeslat. Zkuste to prosím za chvíli znovu.", undefined, 502));
  await odesli(s);
  await krok("obnova-chyba-serveru");
  odpovez(s, POSLI, { status: 500, telo: {} });
  await odesli(s);
  await krok("obnova-chyba");
  odpovez(s, POSLI, { telo: { ok: true } });
  await odesli(s);
  await krok("obnova-kod");
  await odesli(s);
  await krok("obnova-bez-kodu");
  await page.locator("form").first().evaluate((f: HTMLFormElement) => { f.noValidate = true; });
  await vypln(s, ["Ab3xY9", "abc", "abc"]); await odesli(s);
  await krok("obnova-kratke");
  await vypln(s, ["Ab3xY9", "tajne-heslo", "jine-heslo"]); await odesli(s);
  await krok("obnova-neshoda");
  odpovez(s, ZMEN, chybaFn("Kód je neplatný nebo vypršel. Požádejte znovu o obnovu hesla."));
  await vypln(s, ["Ab3xY9", "tajne-heslo", "tajne-heslo"]); await odesli(s);
  await krok("obnova-spatny-kod");
  odpovez(s, ZMEN, { status: 500, telo: {} });
  await odesli(s);
  await krok("obnova-heslo-chyba");
  odpovez(s, ZMEN, { telo: { ok: true } });
  await odesli(s);
  await krok("obnova-hotovo");
});

prohlidka("prihlaseni-navrat", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "body", nejmene: 9 }, async (s) => {
  for (const [jmeno, cesta] of [
    ["overeno", "/?overeno=1"], ["odkaz-vyprsel", "/?overeno=1&error=access_denied&error_code=otp_expired"], ["overeni-chyba", "/?overeno=1&error=server_error"],
    ["zruseno", "/?error=access_denied"], ["propojeny", "/?error=server_error&error_code=identity_already_exists"], ["existuje", "/?error=server_error&error_code=email_exists"],
    ["zakazano", "/?error=server_error&error_code=signup_disabled"], ["jina", "/?error=server_error&error_description=x"], ["registrace-z-webu", "/?registrace=1"],
  ]) { await nacti(s, cesta); await s.krok(jmeno); }
});

prohlidka("dvoufazove", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "body", nejmene: 6 }, async (s) => {
  const { page, krok, zkus } = s;
  const faktory = { factors: [{ id: "f1", status: "verified", factor_type: "totp", friendly_name: "iPhone", created_at: den(-9, 9), updated_at: den(-9, 9) }] };
  odpovez(s, TOKEN, { telo: relace(faktory) });
  odpovez(s, "GET auth/v1/user", { telo: { ...UCET, ...faktory } });
  await prihlas(page);
  await page.locator("[data-overeni-kodem]").waitFor();
  await krok("kod");
  await zkus("[data-overeni-kodem] form button[type=button], [data-overeni-kodem] button:not([type=submit])");
  await krok("napoveda");
  odpovez(s, "POST auth/v1/factors/f1/challenge", { telo: { id: "c1", type: "totp", expires_at: 1799000000 } });
  for (const [jmeno, zprava, status] of [["nesedi", "Invalid TOTP code entered", 422], ["casto", "Request rate limit reached", 429], ["vyprsel", "Challenge has expired, code invalid", 422]] as const) {
    odpovez(s, "POST auth/v1/factors/f1/verify", chybaAuth("mfa_verification_failed", zprava, status));
    await page.locator("[data-overeni-kodem] input").fill("123456");
    await zkus("[data-overeni-kodem] button[type=submit]");
    await page.waitForTimeout(600);
    await krok(jmeno);
  }
  // Mezitím si dvoufázové ověření vypnul jinde.
  odpovez(s, "GET auth/v1/user", { telo: UCET });
  await page.locator("[data-overeni-kodem] input").fill("123456");
  await zkus("[data-overeni-kodem] button[type=submit]");
  await page.waitForTimeout(600);
  await krok("vypnute");
});

const zadnyServis = (s: Scena) => { for (const m of ["GET", "POST"]) odpovez(s, `${m} functions/v1/services-list`, { telo: { services: [] } }); };
prohlidka("zalozeni-servisu", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "body", vlastni: VLASTNI, nejmene: 14 }, async (s) => {
  const { page, zkus } = s, krok = krokBezHlasek(s);
  zadnyServis(s);
  await prihlas(page);
  const nazev = page.locator("#prvni-servis-nazev");
  await nazev.waitFor();
  await page.waitForTimeout(500);
  await krok("zalozeni");
  const zaloz = async () => { await page.locator("#prvni-servis-obor ~ button").first().click(); await page.waitForTimeout(400); };
  await zaloz(); await krok("bez-nazvu");
  await nazev.fill("Opravna Růžek");
  await zaloz(); await krok("bez-oboru");
  // ARES
  const ares = async (r: Odpoved) => { odpovez(s, "POST functions/v1/ares-firma", r); odpovez(s, "GET functions/v1/ares-firma", r); await page.locator("input[inputmode=numeric]").first().fill("27074358"); await page.locator("input[inputmode=numeric] ~ button").first().click(); await page.waitForTimeout(500); };
  await ares({ status: 500, telo: {} }); await krok("ares-chyba");
  await ares(chybaFn("Firma s tímto IČO v ARES není.", undefined, 404)); await krok("ares-neni");
  await ares({ telo: { firma: { ico: "27074358", dic: "CZ27074358", nazev: "Opravna Růžek", addressStreet: "Ulice 1", addressCity: "Brno", addressZip: "60200" } } }); await krok("ares-nacteno");
  await zkus("[role=checkbox]", 0); await zkus("[role=checkbox]", 2);
  await krok("obory");
  const ZALOZ = "POST functions/v1/service-create";
  for (const [jmeno, r] of [["limit", chybaFn("Máte už 3 servisy. Další vám na požádání založíme.", undefined, 409)], ["dlouhy", chybaFn("Název servisu je příliš dlouhý.")], ["chyba", { status: 502, telo: {} }]] as [string, Odpoved][]) {
    odpovez(s, ZALOZ, r); await zaloz(); await krok(`zalozeni-${jmeno}`);
  }
  // Kód z pozvánky
  await page.locator("#prvni-servis-obor ~ div button").last().scrollIntoViewIfNeeded();
  await page.locator("button").filter({ hasText: /Mám kód z pozvánky|invitation code|invite code/ }).click();
  await krok("kod");
  const kod = async (r: Odpoved, jmeno: string) => { odpovez(s, "POST functions/v1/invite-accept", r); await page.locator("#prvni-servis-kod").fill("kod-z-mailu-1"); await page.locator("#prvni-servis-kod").press("Enter"); await page.waitForTimeout(500); await krok(jmeno); };
  await kod(chybaFn("Pozvánka nenalezena. Mohla být zrušená – požádejte o novou.", "invite_not_found", 404), "kod-spatny");
  await kod(chybaFn("Servis má plný tarif, takže se do něj teď nikdo další nepřidá. Dejte vědět tomu, kdo vás zval.", "members_limit", 409), "kod-plno");
  await kod({ status: 500, telo: {} }, "kod-chyba");
  // Provozovatel servis vypnul.
  for (const [n, jmeno] of [[1, "vypnuty"], [2, "vypnute"]] as const) {
    odpovez(s, "GET rest/v1/service_memberships", { telo: Array.from({ length: n }, () => ({ service_id: SERVIS, services: { active: false } })) });
    await page.reload(); await nazev.waitFor(); await bezPohybu(page); await page.waitForTimeout(500);
    await krok(jmeno);
  }
  odpovez(s, "GET rest/v1/service_memberships", null);
  // Hotovo: aplikace se otevře i s hláškou.
  await nazev.fill("Opravna Růžek"); await zkus("[role=checkbox]", 0);
  odpovez(s, ZALOZ, { telo: { service_id: SERVIS } });
  for (const m of ["GET", "POST"]) odpovez(s, `${m} functions/v1/services-list`, null);
  await zaloz(); await krok("zalozeno");
});

const DIALOG = "[data-prijeti-pozvanky]";
prohlidka("prijeti-pozvanky", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: DIALOG, vlastni: VLASTNI, nejmene: 8 }, async (s) => {
  const { page, krok } = s;
  await prihlas(page);
  await cekejNaZakazky(page);
  const prijmi = async (r: Odpoved, jmeno: string) => {
    odpovez(s, "POST functions/v1/invite-accept", r);
    await page.evaluate((k) => localStorage.setItem("jobsheet_pending_invite_token", k), `kod-${jmeno}`);
    await page.reload();
    await page.locator(DIALOG).filter({ visible: true }).waitFor({ timeout: 20_000 });
    await cekejNaZakazky(page).catch(() => {});
    await bezPohybu(page);
    await krok(jmeno);
  };
  const ok = { serviceId: SERVIS, serviceName: "Opravna Růžek", role: "member", uzClen: false };
  await prijmi({ telo: ok }, "prijata");
  await prijmi({ telo: { ...ok, role: null, serviceName: "" } }, "prijata-bez-nazvu");
  await prijmi({ telo: { ...ok, uzClen: true } }, "uz-clen");
  await prijmi(chybaFn("Pozvánka je pro jiny@example.test, ale jste přihlášeni jako vykon@jobi.test. Odhlaste se a přihlaste se (nebo zaregistrujte) adresou z pozvánky.", "email_mismatch", 403), "jiny-ucet");
  await prijmi(chybaFn("Tahle pozvánka už byla použitá. Pokud se potřebujete přidat, požádejte o novou.", "invite_used", 410), "pouzita");
  await prijmi(chybaFn("Pozvánka vypršela 3. 12. 2026. Požádejte toho, kdo vás zval, ať ji pošle znovu.", "invite_expired", 410), "vyprsela");
  await prijmi(chybaFn("Servis má plný tarif, takže se do něj teď nikdo další nepřidá. Dejte vědět tomu, kdo vás zval.", "members_limit", 409), "plno");
  // Kdo ještě žádný servis nemá, čeká na přijetí na prázdné obrazovce.
  zadnyServis(s);
  odpovez(s, "POST functions/v1/invite-accept", { visi: true });
  await page.evaluate(() => localStorage.setItem("jobsheet_pending_invite_token", "kod-visi-dlouho"));
  await page.reload();
  await page.waitForTimeout(3_000);
  await krok("prijimam");
});

const PREPINAC = "[data-prepinac-uctu], [data-hlasky]";
const kolega = { userId: TECHNIK2, email: "eva@example.test", nickname: "Eva Malá", avatarUrl: null, refreshToken: "r", accessToken: "a.b.c", zaparkovanoV: den(0, 8) };
prohlidka("prepinac-uctu", { data: zakladniData, server, prevedeno: PREPINAC, vlastni: ["vykon"], nejmene: 20 }, async (s) => {
  const { page, zkus } = s, krok = krokBezHlasek(s);
  const P = "[data-prepinac-uctu]", udalost = (u: string) => page.evaluate((u) => { window.dispatchEvent(new CustomEvent(u)); }, u);
  const RPC = { ma: "POST rest/v1/rpc/ma_pin", over: "POST rest/v1/rpc/over_pin", nastav: "POST rest/v1/rpc/nastav_pin" };
  const pin = async (r: Odpoved, jmeno: string) => { odpovez(s, RPC.over, r); await page.locator(`${P} input[aria-label=PIN]`).fill(""); await page.locator(`${P} input[aria-label=PIN]`).fill("1234"); await page.waitForTimeout(500); await krok(jmeno); };
  // Bez PINu nejde zamknout.
  odpovez(s, RPC.ma, { telo: false });
  await udalost("jobi:zamknout"); await page.waitForTimeout(400); await krok("zamknout-bez-pinu");
  odpovez(s, RPC.ma, { status: 500, telo: { message: "x" } });
  await udalost("jobi:zamknout"); await page.waitForTimeout(400); await krok("zamknout-chyba");
  odpovez(s, RPC.ma, { telo: false });
  await page.evaluate((k) => localStorage.setItem("jobi_zaparkovane_ucty_v1", JSON.stringify([k, { ...k, userId: "33333333-3333-4333-8333-333333333333", email: null, nickname: null }])), kolega);
  await udalost("jobi:zaparkovane-ucty"); await udalost("jobi:pin-zmenen"); await udalost("jobi:prepnout-ucet");
  await page.locator(P).waitFor(); await page.waitForTimeout(400);
  await krok("dialog");
  // Kolega bez PINu: rovnou heslo.
  const EVA = page.locator(`${P} button`).filter({ hasText: "Eva Malá" });
  await EVA.click(); await page.waitForTimeout(300); await krok("kolega-bez-pinu");
  odpovez(s, TOKEN, chybaAuth("invalid_credentials", "Invalid login credentials"));
  await page.locator(`${P} input[type=password]`).fill("tajne-heslo"); await zkus(`${P} button[type=submit]`); await page.waitForTimeout(600);
  await krok("spatne-heslo");
  odpovez(s, "POST functions/v1/password-reset-request", { status: 500, telo: {} });
  const ZAPOMNEL = `${P} form > button[type=button]`;
  await zkus(ZAPOMNEL); await page.waitForTimeout(400); await krok("obnova-chyba");
  odpovez(s, "POST functions/v1/password-reset-request", { telo: { ok: true } });
  await zkus(ZAPOMNEL); await page.waitForTimeout(400); await krok("obnova");
  await vypln(s, ["Ab3xY9", "abc"], `${P} input`); await zkus(`${P} button[type=submit]`); await page.waitForTimeout(300); await krok("obnova-kratke");
  odpovez(s, "POST functions/v1/password-reset-confirm", chybaFn("Kód je neplatný nebo vypršel. Požádejte znovu o obnovu hesla."));
  await vypln(s, ["Ab3xY9", "tajne-heslo"], `${P} input`); await zkus(`${P} button[type=submit]`); await page.waitForTimeout(400); await krok("obnova-spatny-kod");
  odpovez(s, "POST functions/v1/password-reset-confirm", { telo: { ok: true } });
  await zkus(`${P} button[type=submit]`); await page.waitForTimeout(400); await krok("obnova-hotovo");
  await page.keyboard.press("Escape");
  // Kolega s PINem.
  odpovez(s, RPC.ma, { telo: true }); await udalost("jobi:pin-zmenen"); await udalost("jobi:prepnout-ucet");
  await page.waitForTimeout(300);
  await EVA.click(); await page.waitForTimeout(300); await krok("pin-kolegy");
  await pin({ telo: { ok: false, duvod: "spatny", zbyva: 4 } }, "pin-zbyva-4");
  await pin({ telo: { ok: false, duvod: "spatny", zbyva: 1 } }, "pin-zbyva-1");
  await pin({ telo: { ok: false, duvod: "spatny" } }, "pin-spatny");
  await pin({ telo: { ok: false, duvod: "zamceno", zamceno_do: den(0, 11) } }, "pin-zamceno");
  odpovez(s, TOKEN, null);
  await pin({ status: 401, telo: { message: "JWT expired", code: "PGRST301" } }, "pin-vyprselo");
  await pin({ telo: { ok: false, duvod: "bez_pinu" } }, "pin-neni");
  await page.keyboard.press("Escape");
  await udalost("jobi:prepnout-ucet"); await page.waitForTimeout(300);
  await page.locator(`${P} button.ui-btn, ${P} button`).filter({ hasText: /Přidat účet|Add account/ }).click(); await krok("pridat-ucet");
  await page.keyboard.press("Escape");
  // Zámek a jeho vlastní PIN.
  await udalost("jobi:zamknout"); await page.waitForTimeout(500); await krok("zamek");
  await page.locator(`${P} button`).filter({ hasText: "vykon@jobi.test" }).click(); await page.waitForTimeout(300); await krok("zamek-pin");
  await zkus(page.locator(`${P} button`).last()); await page.waitForTimeout(300); await krok("zamek-heslem");
  // Po přihlášení heslem se nastavuje PIN.
  await page.evaluate((u) => { localStorage.removeItem("jobi_zamceno_v1"); localStorage.setItem("jobi_ceka_na_pin_v1", u); }, UZIVATEL);
  await page.reload();
  await page.locator(`${P} form`).waitFor({ timeout: 20_000 }); await cekejNaZakazky(page); await bezPohybu(page);
  await krok("novy-pin");
  await vypln(s, ["1234", "4321"], `${P} input`); await zkus(`${P} button[type=submit]`); await krok("novy-pin-neshoda");
});

prohlidka("spojeni", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "#root > div > [role=alert], [role=alert], [data-cizi-servis], [data-spojeni]", nejmene: 6 }, async (s) => {
  const { page, krok } = s;
  const HEALTH = "GET auth/v1/health", nadpis = page.locator("h2");
  odpovez(s, "*", { spadne: true });
  await page.goto("/"); await nadpis.waitFor({ timeout: 15_000 }); await bezPohybu(page);
  await krok("bez-spojeni");
  await page.context().setOffline(true);
  await nadpis.locator("xpath=..").locator("button").first().click(); await page.waitForTimeout(300);
  await krok("zarizeni-offline");
  await page.context().setOffline(false);
  odpovez(s, "*", null);
  odpovez(s, HEALTH, { visi: true });
  await page.goto("/"); await page.waitForTimeout(500); await krok("kontrola");
  await page.waitForTimeout(6_200); await krok("kontrola-dlouho");
  // Aplikace už běžela: jen proužek nahoře.
  odpovez(s, HEALTH, null);
  odpovez(s, "GET rest/v1/service_memberships", { telo: [] });
  await page.goto("/"); await bezPohybu(page);
  await prihlas(page); await cekejNaZakazky(page); await page.waitForTimeout(500);
  await krok("cizi-servis");
  odpovez(s, "*", { spadne: true });
  await page.waitForTimeout(500);
  await page.clock.setFixedTime(new Date("2026-12-09T10:40:00+01:00"));
  await page.context().setOffline(true);
  for (let i = 0; i < 5; i++) { await page.evaluate(() => window.dispatchEvent(new Event("online"))); await page.waitForTimeout(150); }
  await page.locator("[role=alert]").first().waitFor();
  await krok("prouzek");
});
