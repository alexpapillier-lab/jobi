import { SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad stránky Zákazníci: seznam, karta, úprava, sloučení a import (docs/PREKLAD.md). */
function priprav(): Tabulky {
  const data = zakladniData();
  const [a, b, c, d] = data.customers;
  Object.assign(a, { name: "Alena Dvořáková", company: "Firma Ukázka", ico: "12345678", dic: "CZ12345678", note: "Volat odpoledne", info: "Volat odpoledne", customer_info: "Volat odpoledne", address_street: "Dlouhá 1", address_city: "Brno", address_zip: "60200" });
  // Stejné jméno a e-mail = možná duplicita.
  Object.assign(b, { name: "Alena Dvořáková", email: a.email, note: "Druhá karta" });
  Object.assign(c, { phone: null, email: null });
  Object.assign(d, { created_at: den(0, 8) });
  data.tickets.slice(0, 9).forEach((t, i) => { Object.assign(t, { customer_id: a.id, customer_name: a.name, status: i < 2 ? t.status : "issued", serial_or_imei: i % 2 ? "SN12345" : null }); });
  data.tickets[9].customer_id = b.id;
  data.tickets.slice(10).forEach((t) => { if (t.customer_id === c.id) t.customer_id = d.id; });
  data.invoices.slice(0, 3).forEach((f, i) => Object.assign(f, { customer_id: a.id, status: ["paid", "issued", "draft"][i] }));
  data.customer_tags = [
    { id: "77777777-0000-4000-8000-000000000001", service_id: SERVIS, name: "Stálý", color: "green" },
    { id: "77777777-0000-4000-8000-000000000002", service_id: SERVIS, name: "Firemní", color: "blue" },
  ];
  data.customer_tag_links = [{ service_id: SERVIS, customer_id: a.id, tag_id: "77777777-0000-4000-8000-000000000001" }];
  data.customer_history = [
    { id: "66666666-0000-4000-8000-000000000001", customer_id: a.id, service_id: SERVIS, changed_by: UZIVATEL, changed_at: den(-2, 10), change_type: "update", diff: { phone: { old: "+420 777 000 000", new: a.phone }, email: { old: null, new: a.email }, note: { old: "Volat ráno", new: null } } },
    { id: "66666666-0000-4000-8000-000000000002", customer_id: a.id, service_id: SERVIS, changed_by: null, changed_at: den(-30, 10), change_type: "merge", diff: { zdroj: { id: "x", name: "Alena D.", phone: "+420 777 111 222" }, presunuto: { zakazky: 2, faktury: 1, reklamace: 0, zadosti_o_recenzi: 0, historie: 5, stitky: 1 } } },
  ];
  return data;
}

const CSV = "Jméno;Telefon;E-mail;Poznámka\nTest Jedna;777 123 001;t1@example.test;x\nTest Dva;;t2@example.test;\nTest Tři;4,20777E+11;;\n;;;\n";

// Pás se zprávami, SMS a chat patří do dalších částí.
const STRANKA = '.zk-stranka,.zk-okno,.zk-menu__obsah,[role="alertdialog"],[role="dialog"]:not([aria-hidden="true"]):not([inert]),.zk-lepive';

prohlidka("zakaznici", { data: priprav, prevedeno: STRANKA, vlastni: ["Jméno", "Telefon", "E-mail", "Poznámka", "Test Tři"], nejmene: 14 }, async ({ page, data, vzhled, zarizeni, krok, zkus, prejdi }) => {
  const cors = { "content-type": "application/json", "access-control-allow-origin": "*" };
  await page.route("**/rest/v1/rpc/zakaznik_slouceni_nahled", (r) => r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ zdroj: { zakazky: 2, faktury: 1, reklamace: 1, zadosti_o_recenzi: 1, historie: 5, stitky: 2 } }) }));
  await page.route("**/rest/v1/rpc/sms_souhlasy_stav", (r) => r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ provozni: { stav: "neznamy" }, marketing: { stav: "neznamy" } }) }));
  const [a, , c, d] = data.customers;
  const radek = (id: string) => page.locator(`[data-zakaznik-id="${id}"]`);
  // Telefon má zpět v hlavičce karty, nový vzhled na počítači kartu v panelu (Esc), starý ji nechává vedle seznamu.
  const zpet = async () => {
    if (zarizeni === "telefon") await page.locator(".zk-zpet__tlacitko").click();
    else if (vzhled === "novy") { await page.keyboard.press("Escape"); await page.waitForTimeout(400); }
  };

  await prejdi("customers");
  await radek(a.id).waitFor({ timeout: 30_000 });
  await krok("seznam");
  for (const f of await page.locator(".zk-seznam-hlava [data-filtr]").evaluateAll((l) => l.map((x) => x.getAttribute("data-filtr")!))) {
    await page.locator(`.zk-seznam-hlava [data-filtr="${f}"]`).click();
    await krok(`filtr-${f}`);
  }
  await page.locator('.zk-seznam-hlava [data-filtr="vse"]').click();
  await page.locator('[data-tour="customers-search"]').fill("SN12345");
  await krok("hledani-zarizeni");
  await page.locator('[data-tour="customers-search"]').fill("qqqqq");
  await krok("nic-nenalezeno");
  await page.locator('[data-tour="customers-search"]').fill("");

  // Karta: firma se zakázkami, fakturami, štítky a historií.
  await radek(a.id).click();
  await page.locator(`[data-karta-zakaznika="${a.id}"]`).waitFor();
  await page.waitForTimeout(400);
  await krok("karta");
  if (await zkus(".zk-sekce__nadpis .zk-odkaz")) await krok("karta-vsechny-zakazky");
  await page.locator(".zk-historie summary").click();
  await page.locator(".zk-historie").scrollIntoViewIfNeeded();
  await krok("karta-historie");
  await page.locator(".zk-tag--pridat").click();
  await krok("stitky");
  // Esc by v novém vzhledu zavřel i celou kartu.
  await page.locator(".zk-tag--pridat").click();
  if (await zkus("[data-duplicita] [data-sloucit-duplicitu]")) {
    await page.waitForTimeout(500);
    await krok("slouceni");
    await page.locator('[data-slouceni="otevreno"] .zk-okno__hlava button').click();
  }

  const menu = page.locator('.zk-zpet [aria-haspopup="menu"], .zk-karta-hlava [aria-haspopup="menu"]');
  await zkus(menu);
  await krok("menu-karty");
  await page.locator("[data-sloucit-menu]").click();
  await krok("slouceni-vyber");
  await page.locator('[data-slouceni="otevreno"] .zk-okno__hlava button').click();
  await zkus(menu);
  await page.locator(".zk-menu__polozka--nebezpecne").click();
  await krok("smazat");
  await page.keyboard.press("Escape");

  // Úprava s chybami ve formuláři.
  await page.waitForTimeout(300);
  await zkus('[data-tour="customers-upravit"]');
  await krok("uprava");
  const okno = page.locator('.zk-okno[data-otevreno="true"]');
  await okno.locator("input").nth(0).fill("");
  await okno.locator("input").nth(1).fill("12");
  await okno.locator(".zk-okno__pata button").last().click({ force: true, timeout: 2_000 }).catch(() => undefined);
  await krok("uprava-chyby");
  await page.keyboard.press("Escape");
  await krok("uprava-zahodit");
  await page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).last().locator("button").last().click();
  await page.waitForTimeout(300);
  await zpet();

  // Bez kontaktu a bez zakázek.
  await radek(c.id).click();
  await page.waitForTimeout(500);
  await krok("karta-prazdna");
  await zpet();
  await radek(d.id).click();
  await page.waitForTimeout(500);
  await krok("karta-dnes");
  await zpet();

  // Nový zákazník a import.
  await page.locator("[data-novy-zakaznik]").click();
  await krok("novy");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  if (!(await zkus('[data-tour="customers-import"]'))) {
    await zkus('.zk-hlavicka [aria-haspopup="menu"]');
    await krok("menu-stranky");
    await zkus('[data-tour="customers-import"]');
  }
  await krok("import");
  await page.locator('input[type="file"][accept*=".xlsx"]').setInputFiles({ name: "zakaznici.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) });
  await page.waitForTimeout(400);
  await krok("import-sloupce");
});
