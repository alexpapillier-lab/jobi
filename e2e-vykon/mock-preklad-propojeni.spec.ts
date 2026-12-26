import type { Page } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, klik, krokBezHlasek, potvrd, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad: propojení s fakturační aplikací, pád aplikace, nenačtená stránka, rám editoru šablon a hlášky tisku (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const PROPOJENI = "[data-zkouska=propojeni]";
/** Názvy nabídek a tarifů v iDokladu a Fakturoidu zůstávají tak, jak je člověk uvidí tam. */
const CIZI_NAZVY = ["Nastavení → Aplikace", "Klíče pro použití v API", "Vygenerovat", "Oblíbený", "Základní", "Zdarma", "Nastavení → Uživatelský účet"];
/** Odpověď funkce invoice-export (ověření údajů). */
const overeni = new WeakMap<Page, { status: number; telo: unknown }>();

function sUcetnictvim(): Tabulky {
  const data = zakladniData();
  data.service_entitlements.push({ ...data.service_entitlements[0], id: "accounting", module: "accounting" });
  data.service_integrations = [
    { service_id: SERVIS, provider: "idoklad", config: { client_id: "zkouska", client_secret: "x" }, active: true, last_ok_at: den(-1, 9), last_error: null },
    { service_id: SERVIS, provider: "fakturoid", config: { slug: "ukazka" }, active: true, last_ok_at: null, last_error: "Fakturoid není pro tento servis propojený. Nastavení → Fakturace a DPH." },
  ];
  return data;
}

prohlidka("propojeni", {
  data: sUcetnictvim, vlastni: CIZI_NAZVY, nejmene: 13, prevedeno: `${PROPOJENI}, [role=dialog], [role=alertdialog], [data-hlasky]`,
  server: async (page) => {
    overeni.set(page, { status: 200, telo: { ok: true } });
    await page.route("**/functions/v1/invoice-export", (r) => {
      const o = overeni.get(page)!;
      return r.fulfill({ status: r.request().method() === "OPTIONS" ? 200 : o.status, headers: hlavicky, contentType: "application/json", body: JSON.stringify(o.telo) });
    });
  },
}, async (s) => {
  const { page, data, prejdi } = s;
  // Okolí (DPH, splatnost) patří k fakturaci a je zatím česky; měří se jen karta propojení.
  const oznac = () => page.evaluate(() => {
    const sluzba = [...document.querySelectorAll("span")].find((e) => e.textContent === "Fakturoid");
    const karta = sluzba?.parentElement?.parentElement?.parentElement?.parentElement;
    karta?.setAttribute("data-zkouska", "propojeni");
    karta?.scrollIntoView({ block: "center" });
  });
  const zapis = krokBezHlasek(s);
  const krok = async (jmeno: string) => { await page.waitForTimeout(300); await oznac(); await zapis(jmeno); };
  const tl = (n: number) => page.locator(`${PROPOJENI} button`).filter({ visible: true }).nth(n);

  let vypadek = true;
  await page.route(/\/rest\/v1\/service_integrations\?/, (r) => (vypadek && r.request().method() === "GET"
    ? r.fulfill({ status: 503, headers: hlavicky, contentType: "application/json", body: '{"message":"vypadek"}' }) : r.fallback()));
  await prejdi("settings", { subsection: "service_billing" });
  await page.getByRole("alert").first().waitFor();
  await page.getByRole("alert").first().evaluate((e) => e.parentElement!.setAttribute("data-zkouska", "propojeni"));
  await page.getByRole("alert").first().scrollIntoViewIfNeeded();
  await zapis("nenacteno");
  vypadek = false;
  await klik(page.getByRole("alert").first().locator("button"));
  await page.waitForTimeout(500); await oznac();
  await tl(0).scrollIntoViewIfNeeded();
  await krok("pripojeno");

  await klik(tl(0)); await krok("overeno");
  overeni.set(page, { status: 400, telo: { error: "iDoklad není pro tento servis propojený. Nastavení → Fakturace a DPH." } });
  await klik(tl(0)); await krok("overeni-selhalo");
  overeni.set(page, { status: 500, telo: {} });
  await klik(tl(0)); await krok("overeni-http");

  await klik(tl(1)); await krok("idoklad-udaje");
  await page.locator(`${PROPOJENI} input`).first().fill("");
  await klik(tl(1)); await krok("idoklad-chybi");
  await page.locator(`${PROPOJENI} input`).first().fill("novy");
  await klik(tl(1)); await krok("idoklad-ulozeno-chyba");
  overeni.set(page, { status: 200, telo: { ok: true } });
  await klik(tl(4)); await krok("fakturoid-udaje");
  await page.locator(`${PROPOJENI} input`).first().fill("");
  await klik(tl(4)); await krok("fakturoid-chybi");
  await klik(tl(3)); await page.waitForTimeout(300); await oznac();

  await klik(tl(2)); await krok("odpojit");
  await potvrd(s); await krok("odpojeno");
  data.service_integrations = [];
  await prejdi("orders"); await prejdi("settings", { subsection: "service_billing" });
  await page.waitForTimeout(400); await krok("nepripojeno");
});

prohlidka("nenactena-stranka", {
  data: zakladniData, nejmene: 3, prevedeno: "[data-stranka-nacita]",
  server: async (page) => {
    await page.addInitScript(() => { if (window === window.top) sessionStorage.setItem("jobi:reload-po-chybe-modulu", "99999999999999"); });
    await page.route(/\/static\/Customers-.*\.js/, (r) => r.abort());
  },
}, async ({ page, krok, prejdi }) => {
  await prejdi("customers");
  await page.locator("[data-stranka-nacita=chyba]").waitFor(); await krok("chyba");
  await klik(page.locator("[data-stranka-nacita=chyba] button").first()); await page.waitForTimeout(600); await krok("podruhe");
  await prejdi("orders"); await krok("zpet");
});

prohlidka("pad-aplikace", { data: zakladniData, nejmene: 1, prevedeno: "#root" }, async ({ page, krok }) => {
  await page.evaluate(() => {
    // Pád je schválně; do chyb průchodu se nepočítá.
    for (const u of ["error", "unhandledrejection"]) window.addEventListener(u, (e) => e.preventDefault());
    const puvodni = Array.prototype.filter;
    let zbyva = 200;
    Array.prototype.filter = function (this: unknown[], ...a: Parameters<typeof puvodni>) { if (zbyva-- > 0) throw new Error("zkouska"); return puvodni.apply(this, a); } as typeof puvodni;
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } }));
  });
  await page.waitForTimeout(800); await krok("pad");
});

prohlidka("editor-ram", { data: zakladniData, nejmene: 1, prevedeno: ".jd-web-hlavicka, .jd-web-zprava, .jd-web > .dlg-backdrop" }, async ({ page, krok, prejdi, zkus, zarizeni }) => {
  let vypadek = true;
  await page.route(/\/rest\/v1\/service_document_settings\?/, (r) => (vypadek && r.request().method() === "GET"
    ? r.fulfill({ status: 503, headers: hlavicky, contentType: "application/json", body: '{"message":"vypadek"}' }) : r.fallback()));
  await prejdi("settings", { subsection: "documents_sablony" });
  await krok("nastaveni");
  if (zarizeni === "telefon") return;
  await page.locator("[data-tour=settings-sablony-otevrit]").click();
  await page.locator(".jd-web-zprava b").waitFor(); await krok("nenacteno");
  vypadek = false;
  await page.locator(".jd-web-zprava button").click(); await page.waitForTimeout(900); await krok("editor");
  await page.locator("[data-tour=sablony-zalozka-znacka]").click(); await page.waitForTimeout(500); await krok("znacka");
  const prepinac = page.locator(".jd-web-znacka button:not([disabled])").filter({ visible: true });
  for (let i = 0; i < 6; i++) { await zkus(prepinac, i); if (await page.locator(".jd-web .is-dirty, .jd-web [data-dirty=true]").count()) break; }
  await page.locator("[data-tour=sablony-zavrit]").click(); await page.waitForTimeout(300); await krok("zavrit");
});

prohlidka("hlasky-tisku", {
  data: zakladniData, nejmene: 3, prevedeno: "[data-hlasky]",
  server: async (page) => {
    await page.addInitScript(() => { window.print = () => {}; });
    await page.route("**/functions/v1/document-pdf", (r) => r.fulfill({ status: r.request().method() === "OPTIONS" ? 200 : 500, headers: hlavicky, contentType: "application/json", body: "{}" }));
  },
}, async (s) => {
  const { page, krok } = s;
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().click();
  await page.locator('[data-tour="detail-tisk"] button').first().waitFor();
  const nabidka = async () => { await page.locator('[data-tour="detail-tisk"] button').first().click(); await page.waitForTimeout(300); };
  await nabidka(); await krok("nabidka");
  const pdf = page.locator("button, [role=menuitem]").filter({ visible: true, hasText: "PDF" });
  await klik(pdf.first()); await page.waitForTimeout(1200); await krok("pdf-bez-serveru");
  await page.waitForTimeout(200);
  await page.route(/\/rest\/v1\/service_document_settings\?/, (r) => r.fulfill({ status: 503, headers: hlavicky, contentType: "application/json", body: '{"message":"vypadek"}' }));
  await page.clock.setFixedTime(new Date("2026-12-09T14:00:00+01:00"));
  await nabidka();
  await klik(pdf.first()); await page.waitForTimeout(1200); await krok("bez-sablon");
});
