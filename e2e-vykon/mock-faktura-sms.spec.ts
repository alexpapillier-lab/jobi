import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

const TOKEN = "0123456789abcdef0123456789abcdef";
const FAKTURA = "77777777-0000-4000-8000-000000000001";
const H = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
const SNIMKY = process.env.SNIMKY;
const snimek = async (page: Page, nazev: string) => { if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/${nazev}.png` }); };

async function otevri(page: Page, vzhled: "novy" | "stary", stav = "paid") {
  if (vzhled === "stary") await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const servis = data.services[0].id;
  const t = data.tickets[0];
  Object.assign(t, { status: "received", ukazka: false, deleted_at: null, customer_phone: "+420601000123" });
  data.service_phone_numbers = [{ id: "88888888-0000-4000-8000-000000000001", service_id: servis, active: true, phone_number: "+420601000999" }];
  data.invoices = [{
    id: FAKTURA, service_id: servis, number: "2027-0123", variable_symbol: "20270123", status: stav, kind: "invoice", ticket_id: t.id, customer_name: "Zkušební zákazník", customer_phone: "+420601000123",
    issue_date: "2026-12-30", due_date: "2027-01-13", taxable_date: "2026-12-30", paid_at: stav === "paid" ? "2026-12-30T10:00:00Z" : null, sent_at: null, currency: "CZK", subtotal: 1000, vat_amount: 210, total: 1210, rounding: 0,
    deleted_at: null, created_at: "2026-12-30T10:00:00Z", updated_at: "2026-12-30T10:00:00Z",
  }];
  data.invoice_items = [{ id: "i1", invoice_id: FAKTURA, sort_order: 0, name: "Výměna displeje", qty: 1, unit: "ks", unit_price: 1000, vat_rate: 21, line_total: 1210 }];
  data.invoice_events = [];
  data.invoice_tickets = [{ invoice_id: FAKTURA, ticket_id: t.id, service_id: servis, aktivni: true, castka: 1210 }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const sms: Record<string, unknown>[] = [];
  const s = { sms, vytvoreno: 0, zruseno: 0, selhat: false };
  await page.route("**/rest/v1/rpc/faktura_odkaz_*", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const u = route.request().url();
    if (u.endsWith("_vytvor")) { s.vytvoreno++; return route.fulfill({ status: 200, headers: H, body: JSON.stringify({ token: TOKEN, plati_do: "2027-03-30T10:00:00Z" }) }); }
    if (u.endsWith("_zrus")) { s.zruseno++; return route.fulfill({ status: 200, headers: H, body: "1" }); }
    const plati = sms.length > 0 && !s.zruseno;
    return route.fulfill({ status: 200, headers: H, body: JSON.stringify({ platnych: plati ? 1 : 0, plati_do: plati ? "2027-03-30T10:00:00Z" : null, otevreno_at: null }) });
  });
  await page.route("**/functions/v1/sms-send", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (s.selhat) return route.fulfill({ status: 403, headers: H, body: JSON.stringify({ error: "Zákazník SMS odhlásil (STOP)." }) });
    sms.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, headers: H, body: JSON.stringify({ ok: true }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  const ui = await page.evaluate(() => document.documentElement.getAttribute("data-ui"));
  if (vzhled === "stary") expect(ui).toBeNull(); else expect(ui).not.toBeNull();
  await page.locator('[data-tour="orders-list"]').getByText(String(t.code)).first().click();
  await expect(page.getByRole("button", { name: "Přejít na fakturu" })).toBeVisible();
  return s;
}

for (const vzhled of ["novy", "stary"] as const) {
  test(`${vzhled} vzhled: ze zakázky i z faktury odejde SMS až po potvrzení`, async ({ page }) => {
    const s = await otevri(page, vzhled);
    await snimek(page, `${vzhled}-1-zakazka`);
    await page.getByRole("button", { name: "Faktura v SMS" }).click();
    const potvrdit = page.getByRole("button", { name: "Odeslat SMS", exact: true });
    await expect(potvrdit).toBeVisible();
    await expect(page.getByText(/Na číslo \+420601000123 odejde SMS/)).toBeVisible();
    await snimek(page, `${vzhled}-2-potvrzeni`);
    expect([s.vytvoreno, s.sms.length]).toEqual([0, 0]);
    // Odhlášený zákazník: důvod je vidět v okně a nic se nezapíše jako odeslané.
    s.selhat = true;
    await potvrdit.click();
    await expect(page.getByText("Zákazník SMS odhlásil (STOP).")).toBeVisible();
    s.selhat = false;
    await potvrdit.click();
    await expect(page.getByText("Odkaz na fakturu odeslán")).toBeVisible();
    expect(s.vytvoreno).toBe(1);
    expect(s.sms).toHaveLength(1);
    expect(s.sms[0]).toMatchObject({ to: "+420601000123", body: `Faktura 2027-0123 v PDF: https://appjobi.com/z/f/#${TOKEN}` });

    await page.getByRole("button", { name: "Přejít na fakturu" }).click();
    const detail = page.getByRole("dialog", { name: /2027-0123/ });
    await expect(detail.getByTestId("faktura-odkaz")).toContainText("Zákazník ho zatím neotevřel");
    await snimek(page, `${vzhled}-3-faktura`);
    await detail.getByRole("button", { name: "Poslat odkaz v SMS" }).click();
    // Okno musí být nad bočním panelem a jít v něm kliknout.
    await potvrdit.click();
    await expect.poll(() => s.sms.length).toBe(2);
    await detail.getByRole("button", { name: "Zrušit odkaz" }).click();
    await page.getByRole("button", { name: "Zrušit odkaz" }).last().click();
    await expect.poll(() => s.zruseno).toBe(1);
    await expect(detail.getByTestId("faktura-odkaz")).toBeHidden();
  });

  test(`${vzhled} vzhled: koncept v SMS poslat nejde`, async ({ page }) => {
    const s = await otevri(page, vzhled, "draft");
    await page.getByRole("button", { name: "Faktura v SMS" }).click();
    await expect(page.getByText(/Koncept zákazníkovi poslat nejde/)).toBeVisible();
    expect(s.sms).toHaveLength(0);
  });
}

// ── Stránka zákazníka (web/z/f) s hlavičkou CSP z web/_headers ──────────────
const ZAKLAD = {
  druh: "Faktura", cislo: "2027-0123", stav: "k_uhrade", castka: 1210, mena: "CZK", vystaveno: "2026-12-30", splatnost: "2027-01-13", zaplaceno: null,
  dodavatel: { nazev: "Zkušební servis", ico: "00000000", telefon: "+420 601 000 999", email: "servis@example.com" },
  platba: { ucet: "19-2000145399/0800", iban: "CZ6508000000192000145399", vs: "20270123", qr: "SPD*1.0*ACC:CZ6508000000192000145399*AM:1210.00*CC:CZK*X-VS:20270123" }, pdf: "Faktura-2027-0123.pdf",
};
async function stranka(page: Page, faktura: unknown, hash = `#${TOKEN}`) {
  const csp = /\n\/z\/\*[\s\S]*?Content-Security-Policy: (.+)/.exec(readFileSync("web/_headers", "utf8"))![1];
  const typy: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };
  const adresy: string[] = [];
  const chyby: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) chyby.push(m.text()); });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    adresy.push(u.href);
    if (u.pathname.endsWith("/faktura-odkaz")) {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: H });
      const telo = route.request().postDataJSON();
      if (telo.t !== TOKEN) return route.fulfill({ status: 404, headers: H, body: JSON.stringify({ error: "Odkaz není platný." }) });
      if (telo.pdf) return route.fulfill({ status: 200, headers: { ...H, "content-type": "application/pdf" }, body: "%PDF-1.4 test" });
      return route.fulfill({ status: 200, headers: H, body: JSON.stringify({ faktura }) });
    }
    const cesta = `web${u.pathname.endsWith("/") ? `${u.pathname}index.html` : u.pathname}`;
    if (u.hostname !== "portal.test" || !existsSync(cesta)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: typy[cesta.split(".").pop()!], headers: { "Content-Security-Policy": csp }, body: readFileSync(cesta) });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`https://portal.test/z/f/${hash}`);
  return { adresy, chyby };
}

test("zákazník vidí fakturu, QR platbu a stáhne PDF; token nejde do adresy", async ({ page }) => {
  const { adresy, chyby } = await stranka(page, ZAKLAD);
  await expect(page.getByRole("heading", { name: "Faktura 2027-0123" })).toBeVisible();
  await expect(page.locator("#stav")).toHaveText("K úhradě");
  await expect(page.locator("#qr img")).toBeVisible();
  await snimek(page, "zakaznik-k-uhrade");
  const stazeni = page.waitForEvent("download");
  await page.getByRole("button", { name: "Stáhnout PDF" }).click();
  expect((await stazeni).suggestedFilename()).toBe("Faktura-2027-0123.pdf");
  await expect(page.locator("#hlaska")).toHaveText("PDF je stažené.");
  expect(chyby).toEqual([]);
  expect(adresy.filter((a) => a.replace(/#.*/, "").includes(TOKEN))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("zaplacená k platbě nevyzývá, stornovaná je označená a bez PDF, neplatný odkaz nic neprozradí", async ({ page }) => {
  await stranka(page, { ...ZAKLAD, stav: "zaplaceno", platba: null, splatnost: null, zaplaceno: "2026-12-30" });
  await expect(page.locator("#stav")).toHaveText("Zaplaceno");
  await expect(page.locator("#platba")).toBeHidden();
  await snimek(page, "zakaznik-zaplaceno");
  await page.unrouteAll();
  await page.goto("about:blank");
  await stranka(page, { ...ZAKLAD, stav: "stornovano", platba: null, pdf: null });
  await expect(page.locator("#stav")).toHaveText("STORNO");
  await expect(page.getByText(/byla stornována/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Stáhnout PDF" })).toBeHidden();
  await snimek(page, "zakaznik-storno");
  await page.goto("about:blank");
  await stranka(page, ZAKLAD, "#ffffffffffffffffffffffffffffffff");
  await expect(page.getByRole("heading", { name: "Odkaz není platný" })).toBeVisible();
  await expect(page.locator("#obsah")).toBeHidden();
  await snimek(page, "zakaznik-neplatny");
});
