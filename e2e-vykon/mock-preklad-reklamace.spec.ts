import type { Route } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { TECHNIK2, den, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad reklamací a historie: detail reklamace, okno Nová reklamace, historie zakázky a reklamace (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const kdy = "2025-01-01T00:00:00Z";
const IMEI = "356789012345672";
const OBR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG = { name: "foto.png", mimeType: "image/png", buffer: Buffer.from(OBR.split(",")[1], "base64") };
const zmena = (o: unknown, n: unknown) => ({ old: o, new: n });

/** Zakázky: 0 původní v záruce, 1 po záruce, 2 čerstvě přijatá, 3 vzniklá z reklamace. Reklamace: 0 plná, 1 převedená, 2 bez zakázky, 3 po záruce. */
function priprav(): Tabulky {
  const data = zakladniData();
  const t = data.tickets, c = data.warranty_claims;
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, address_city: "Brno", created_at: "2025-02-01T00:00:00Z" });
  data.firmy = [{ id: "77777777-0000-4000-8000-000000000001", service_id: SERVIS, nazev: "Vzorová dílna", kod: "VD", ico: "12345678", dic: "", platce_dph: false, archivovana: false, poradi: 1, platna_od: null, created_at: kdy }];
  data.service_statuses.push({ id: "st6", service_id: SERVIS, key: "storno", label: "Storno", bg: "#fee2e2", fg: "#991b1b", is_final: true, order_index: 6 });
  data.device_brands = [{ id: "z1", service_id: SERVIS, name: "Apple", created_at: kdy }];
  data.device_categories = [{ id: "k1", service_id: SERVIS, brand_id: "z1", name: "iPhone", created_at: kdy, order_index: 0 }];
  data.device_models = [{ id: "m0", service_id: SERVIS, category_id: "k1", name: "iPhone 13", created_at: kdy, order_index: 0 }];
  data.repairs = [{ id: "o0", service_id: SERVIS, name: "Výměna displeje", price: 2990, estimated_time: 45, details: "", costs: 900, model_ids: ["m0"], product_ids: [], created_at: kdy, order_index: 0 }];
  for (const x of t) if (x.device_serial === IMEI) x.device_serial = null;
  const zakaznik = { customer_phone: "+420777123456", customer_email: "zakaznik@example.test", customer_address_street: "Dlouhá 1", customer_address_city: "Praha", customer_address_zip: "11000", customer_company: "Alfa", customer_ico: "12345678", customer_info: "Volat odpoledne" };
  Object.assign(t[0], { ...zakaznik, title: "iPhone 13", device_serial: IMEI, status: "issued", warranty_until: "2027-12-31", diagnostic_text: "Prasklý konektor", diagnostic_photos_before: [OBR], diagnostic_photos: [OBR],
    performed_repairs: [{ id: "r1", name: "Výměna displeje", price: 2990, type: "manual" }, { id: "r2", name: "Servisní čištění", price: 500, type: "manual" }] });
  Object.assign(t[1], { title: "iPhone 13", device_serial: IMEI, status: "issued", warranty_until: "2026-10-01", performed_repairs: [{ id: "r1", name: "Výměna baterie", price: 1490, type: "manual" }] });
  Object.assign(t[2], { ...zakaznik, title: "iPhone 13", device_serial: IMEI, status: "received", performed_repairs: [], warranty_until: null, device_condition: "Odřený", device_accessories: "Pouzdro", diagnostic_photos_before: [OBR] });
  Object.assign(t[3], { status: "in_progress" });
  const spolecne = { ...zakaznik, device_label: "iPhone 13", device_serial: IMEI, status: "received", converted_ticket_id: null, source_ticket_id: null, claimed_repairs: [], updated_at: den(-1, 9), created_at: den(-3, 9), received_at: den(-3, 9) };
  Object.assign(c[0], { ...spolecne, source_ticket_id: t[0].id, device_brand: "Apple", device_model: "iPhone 13", device_condition: "Prasklý displej", device_accessories: "Nabíječka", device_note: "Pozor na kabel", device_passcode: "1234", handoff_method: "Poštou",
    claimed_repairs: [{ id: "r1", name: "Výměna displeje", price: 2990 }], intake_photos: [OBR], resolution_summary: JSON.stringify([{ id: "z1", name: "Nový displej", price: 1200, cost: 900, description: "Originál" }]),
    intake_consent: { id: "souhlas-1", method: "checkbox", signed_at: den(-4, 9), ip: "203.0.113.7", user_agent: "Mozilla/5.0", signer_name: "Jan Vzorný", terms_url: "https://example.test/podminky", signature_url: OBR } });
  Object.assign(c[1], { ...spolecne, status: "prevedeno_na_zakazku", converted_ticket_id: t[3].id, converted_at: den(-1, 9) });
  Object.assign(c[2], { ...spolecne, customer_phone: null, customer_email: null, customer_company: null, customer_ico: null, customer_info: null, customer_address_street: null, customer_address_city: null, customer_address_zip: null, device_serial: "SN-X1", notes: "" });
  Object.assign(c[3], { ...spolecne, source_ticket_id: t[1].id });
  data.warranty_claims = c.slice(0, 4);
  data.web_objednavky = [{ id: "88888888-0000-4000-8000-000000000001", service_id: SERVIS, branch_id: null, externi_cislo: "W101", stav: "vyrizeno", zdroj: "servis.example.test", claim_id: c[0].id, ticket_id: null, created_at: den(-4, 9), updated_at: den(-4, 9) }];
  data.ticket_comments = [{ id: "k1", ticket_id: t[0].id, service_id: SERVIS, author: "Eva", author_id: TECHNIK2, author_nickname: "Eva Malá", content: "Díl dorazí zítra", pinned: true, created_at: den(-1, 10) }];

  const radek = (i: number, action: string, details: object, changed_by: string | null = UZIVATEL) => ({ id: `h${i}`, service_id: SERVIS, action, changed_by, created_at: den(-20 + i, 9), details });
  const zmeny = {
    status: zmena("received", "in_progress"), title: zmena("iPhone", "iPhone 13"), notes: zmena(null, "Nejde zvuk"), estimated_price: zmena(990, 1490), performed_repairs: zmena([], [{ name: "Výměna displeje", price: 2990 }, { price: 10 }]),
    diagnostic_text: zmena("", "Prasklý konektor"), customer_name: zmena("Jan Vzorný", "Petr Vzorný"), customer_phone: zmena(null, "+420777123456"), customer_email: zmena(null, "zakaznik@example.test"), device_label: zmena("iPhone", "iPhone 13"),
    discount: zmena({ type: null }, { type: "percentage", value: 10 }), device_condition: zmena(null, "Odřený"), device_note: zmena(null, "Pozor na kabel"), device_accessories: zmena(null, "Pouzdro"), device_brand: zmena(null, "Apple"), device_model: zmena(null, "iPhone 13"),
    device_serial: zmena(null, IMEI), device_imei: zmena(null, IMEI), device_passcode: zmena(null, "1234"), customer_company: zmena(null, "Alfa"), customer_ico: zmena(null, "12345678"), customer_info: zmena(null, "Volat odpoledne"),
    customer_address_street: zmena(null, "Dlouhá 1"), customer_address_city: zmena(null, "Praha"), customer_address_zip: zmena(null, "11000"), customer_address_country: zmena(null, "CZ"), customer_id: zmena(null, "id-1"), external_id: zmena(null, "X-1"),
  };
  const zmeny2 = {
    handoff_method: zmena("Osobně", "Poštou"), handback_method: zmena("Poštou", "Osobně"), diagnostic_photos: zmena([OBR], [OBR, OBR]), diagnostic_photos_before: zmena([], Array(5).fill(OBR)), transit_shipment_id: zmena(null, "z1"), location_branch_id: zmena(BRNO, "neznama"),
    intake_consent: zmena(null, { id: "s" }), find_my_off: zmena(false, true), expected_completion_at: zmena(den(-2, 9), den(2, 9)), completed_at: zmena(null, den(-1, 9)), warranty_until: zmena(null, "2027-12-31"), branch_id: zmena(POBOCKA, "neznama"),
    assigned_to: zmena(null, TECHNIK2), test_checklist: zmena(null, { polozky: [{ stav: "ok" }, { stav: "chyba" }, {}] }), loaner: zmena({ nazev: "iPhone SE" }, { nazev: "iPhone SE", vraceno: "2026-12-01" }), quote_items: zmena([1], [1, 2, 3, 4, 5]),
    quote_status: zmena("none", "draft"), quote_amount: zmena(null, 2990), quote_sent_at: zmena(null, den(-1, 9)), quote_decided_at: zmena(null, den(0, 9)), quote_decision_meta: zmena(null, { note: "ok" }), intake_signed_at: zmena(null, den(-1, 9)), intake_signature_url: zmena(null, OBR),
  };
  data.ticket_history = [
    radek(1, "created", {}), radek(2, "updated", { changes: zmeny }), radek(3, "updated", { changes: zmeny2 }, TECHNIK2), radek(4, "updated", {}), radek(5, "deleted", {}), radek(6, "restored", {}, null), radek(7, "cancel_reason", { duvod: "Cena", poznamka: "Moc drahé" }),
    radek(8, "warranty_claim_created", { warranty_claim_code: "R26000001" }), radek(9, "created_from_warranty_claim", { warranty_claim_code: "R26000002" }, "99999999-9999-4999-8999-999999999999"),
    radek(10, "updated", { status_old: "received", status_new: "ready", title_old: "iPhone", title_new: "iPhone 13" }),
    radek(11, "updated", { changes: { discount: zmena({ type: "fixed", value: 200 }, null), assigned_to: zmena("99999999-9999-4999-8999-999999999999", null), quote_status: zmena("sent", "approved"), location_branch_id: zmena(BRNO, null), transit_shipment_id: zmena("z1", null) } }),
    radek(12, "updated", { changes: { quote_status: zmena("approved", "rejected"), find_my_off: zmena(true, null) } }),
  ].map((r) => ({ ...r, ticket_id: t[0].id }));
  data.warranty_claim_history = [
    radek(1, "created", {}), radek(2, "status_changed", { status_old: "received", status_new: "in_progress" }, TECHNIK2), radek(3, "updated", {}, null), radek(4, "converted_to_ticket", { ticket_code: "ZK100057" }, "99999999-9999-4999-8999-999999999999"),
  ].map((r) => ({ ...r, warranty_claim_id: c[0].id }));
  data.ticket_shipments = [{ id: "zas1", service_id: SERVIS, cislo: 1, from_branch_id: POBOCKA, to_branch_id: BRNO, status: "received", carrier: "", tracking_number: "", note: "", created_by: UZIVATEL, created_at: den(-7, 9), sent_at: den(-6, 9), sent_by: UZIVATEL, received_at: den(-5, 9), received_by: TECHNIK2,
    ticket_shipment_items: [{ id: "p1", shipment_id: "zas1", ticket_id: t[0].id, added_at: den(-7, 9), added_by: UZIVATEL, received_at: den(-5, 9), received_by: TECHNIK2, note: "" }] }];
  data.ticket_shipment_items = [{ id: "p1", shipment_id: "zas1", ticket_id: t[0].id }];
  const doprava = { shipment_id: "zas1", service_id: SERVIS, parcels: 1, created_by: UZIVATEL, cancelled_by: UZIVATEL };
  data.ticket_shipment_dpd = [
    { ...doprava, id: "d1", mode: "courier", pickup_date: "2026-12-03", parcel_numbers: ["1234"], status: "in_transit", tracking_at: den(-5, 12), created_at: den(-6, 10) },
    { ...doprava, id: "d2", mode: "label", parcel_numbers: [], status: "cancelled", cancelled_at: den(-6, 12), created_at: den(-6, 11) },
  ];
  data.ticket_shipment_ppl = [{ ...doprava, id: "x1", shipment_numbers: ["777"], status: "delivered", delivered_at: den(-5, 8), created_at: den(-6, 13) }];
  for (const z of data.customers) z.phone_norm = String(z.phone).replace(/\s/g, "");
  data.profiles[0].user_id = UZIVATEL;
  return data;
}

/** Co do obrazovky přinesl člověk nebo co se ukládá česky (poznámky převodu, výchozí kontrolní seznamy podle oboru). */
const VLASTNI = ["Nejde zvuk", "Něco", "Nesmysl", "Originál", "Převedeno z reklamace R26000004 – nejde o reklamaci.", "Z objednávky W111 (servis.example.test)\nDoprava zpět: Osobně", "Telefon a tablet (8)", "Notebook a počítač (8)", "Obecná kontrola (4)"];
const PREVEDENO = '.zk-detail,[role=listbox],[role=menu],[role=dialog],[data-tour="nova-reklamace"]';

async function ovladani({ page, prejdi, data }: Scena) {
  const json = { "content-type": "application/json", "access-control-allow-origin": "*" };
  const odpoved = (cesta: string, telo: unknown) => page.route(cesta, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill({ status: 200, headers: json, body: JSON.stringify(telo) })));
  await odpoved("**/functions/v1/capture-create-token", { url: "https://example.test/foto", token: "tok" });
  await odpoved("**/functions/v1/capture-list-draft", { urls: [OBR, OBR] });
  // Pevné časy uložené reklamace, jinak by se texty lišily běh od běhu.
  await page.route("**/rest/v1/warranty_claims*", (r) => {
    const metoda = r.request().method();
    if (metoda !== "POST" && metoda !== "PATCH") return r.fallback();
    const id = /eq\.([^&]+)/.exec(new URL(r.request().url()).searchParams.get("id") ?? "")?.[1];
    const puvodni = data.warranty_claims.find((x) => x.id === id);
    const radek = { ...(puvodni ?? { id: "ffffffff-0000-4000-8000-0000000000aa", created_at: den(0, 10), version: 1 }), ...[r.request().postDataJSON()].flat()[0], updated_at: den(0, 10) };
    if (metoda === "POST") data.warranty_claims.push(radek);
    return r.fulfill({ status: 200, headers: json, body: JSON.stringify(radek) });
  });
  // Dotazy prohlížeče (confirm) nejsou v dokumentu; ukážou se jako okno, ať se zapíšou taky.
  await page.evaluate(() => {
    window.confirm = (m) => {
      const o = document.createElement("div");
      o.setAttribute("role", "dialog"); o.id = "dotaz"; o.textContent = m ?? "";
      o.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;background:#fff;color:#000;z-index:99999;padding:8px";
      document.body.append(o);
      return (window as unknown as { odpoved?: boolean }).odpoved ?? false;
    };
  });
  const potvrzuj = (ano: boolean) => page.evaluate((a) => { (window as unknown as { odpoved?: boolean }).odpoved = a; }, ano);
  const uklid = () => page.evaluate(() => document.querySelectorAll("#dotaz").forEach((e) => e.remove()));
  const d = page.locator(".zk-detail");
  const dialog = page.locator('[role="dialog"]').filter({ visible: true });
  const okno = page.locator('[data-tour="nova-reklamace"]');
  const akce = page.locator('[role="menu"] [role="menuitem"]');
  /** Seznam reklamací: poslední záložka, všechny stavy. */
  const otevriReklamaci = async (i: number) => {
    for (let n = 0; n < 4 && (await d.isVisible()); n++) { await page.keyboard.press("Escape"); await page.waitForTimeout(250); }
    await prejdi("orders");
    await page.locator('[data-tour="orders-groups"] button').last().click();
    await page.locator(`text="${data.warranty_claims[i].code}"`).filter({ visible: true }).first().click();
    await d.waitFor();
    await page.waitForTimeout(500);
  };
  const otevriZakazku = async (i: number) => { await prejdi("orders", { openTicketId: data.tickets[i].id }); await d.locator('[data-tour="detail-upravit"]').waitFor(); await page.waitForTimeout(400); };
  const nabidka = async () => { await d.locator('button[aria-haspopup="menu"]').last().click(); await akce.first().waitFor(); };
  return { d, dialog, okno, akce, otevriReklamaci, otevriZakazku, nabidka, potvrzuj, uklid };
}

prohlidka("reklamace-detail", { data: priprav, prevedeno: PREVEDENO, nejmene: 18, vlastni: VLASTNI }, async (s) => {
  const { page, krok, zkus } = s;
  const { d, dialog, akce, otevriReklamaci, otevriZakazku, nabidka } = await ovladani(s);
  const zavri = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(250); };

  // Historie zakázky: všechny druhy záznamů a změn.
  await otevriZakazku(0);
  await nabidka();
  await akce.first().click();
  await page.waitForTimeout(600);
  await krok("historie-zakazky");
  const historie = dialog.last();
  const rozbalit = historie.locator("li button");
  for (let i = 0; i < (await rozbalit.count()); i++) { await rozbalit.nth(i).click(); await rozbalit.nth(i).scrollIntoViewIfNeeded(); await krok(`historie-zmena-${i}`); }
  await historie.locator("button").first().click();
  await zavri();
  await otevriZakazku(1);
  await nabidka();
  await akce.first().click();
  await page.waitForTimeout(400);
  await krok("historie-prazdna");
  await dialog.last().locator("button").first().click();
  await zavri();

  // Plná reklamace: přehled, souhlas, zákroky, diagnostika původní zakázky.
  await otevriReklamaci(0);
  await krok("plna");
  if (await zkus(d.locator('[data-tour="detail-z-objednavky"] button'))) await krok("souhlas");
  const naklad = d.locator("[data-zakrok-naklad]").filter({ visible: true });
  await naklad.first().scrollIntoViewIfNeeded();
  await krok("zakroky");
  const cenik = d.locator("[data-zakrok-z-ceniku]");
  await cenik.locator("button").first().click();
  await krok("zakroky-cenik");
  await page.locator('[role="listbox"] [role="option"], [role="listbox"] button').filter({ visible: true }).last().click();
  await krok("zakroky-neulozene");
  await naklad.first().fill("0");
  await page.waitForTimeout(2500);
  await krok("zakroky-ulozene");
  await d.locator("textarea").last().scrollIntoViewIfNeeded();
  await krok("diagnostika");
  const fotit = d.locator(".ui-btn").filter({ visible: true });
  await d.locator('input[type="file"]').first().scrollIntoViewIfNeeded().catch(() => {});
  if (await zkus(fotit.filter({ has: page.locator("xpath=self::*[following-sibling::*//input[@type='file']]") }))) {
    await page.waitForTimeout(400);
    await krok("foto-qr");
    await dialog.last().locator("button").last().click();
  }
  await nabidka();
  await krok("nabidka");
  await akce.first().click();
  await page.waitForTimeout(500);
  await krok("historie-reklamace");
  await dialog.last().locator("button").first().click();

  // Úprava a výpadek při změně stavu.
  await otevriReklamaci(0);
  await d.locator(".ui-btn").first().click();
  await krok("uprava");
  await d.locator("textarea").nth(1).scrollIntoViewIfNeeded();
  await krok("uprava-dole");
  await d.locator('input:not([type="number"]):not([type="file"])').first().fill("Něco");
  await d.locator(".ui-btn").first().click();
  await page.waitForTimeout(500);
  await krok("uprava-ulozena");
  const vypadek = (r: Route) => (r.request().method() === "PATCH" ? r.abort() : r.fallback());
  await page.route("**/rest/v1/warranty_claims*", vypadek);
  await d.locator('[data-tour="reklamace-stav"] button').first().click();
  await page.locator('[role="listbox"] button, [role="listbox"] [role="option"]').filter({ visible: true }).nth(1).click();
  await page.waitForTimeout(700);
  await krok("vypadek");
  await page.unroute("**/rest/v1/warranty_claims*", vypadek);

  // Převedená, bez zakázky a prázdná, po záruce s převodem na zakázku.
  await zavri();
  await otevriReklamaci(1);
  await krok("prevedena");
  await zavri();
  await otevriReklamaci(2);
  await krok("bez-zakazky");
  await d.locator("textarea, [data-zakrok-z-ceniku], .ui-btn").filter({ visible: true }).last().scrollIntoViewIfNeeded();
  await krok("bez-zakazky-dole");
  await zavri();
  await otevriReklamaci(3);
  await krok("po-zaruce");
  if (!(await zkus('[data-tour="reklamace-prevest"]'))) { await nabidka(); await akce.nth(1).click(); }
  await krok("prevod");
  await dialog.last().locator("button").last().click();
  await page.waitForTimeout(900);
  await krok("prevedeno");
});

prohlidka("reklamace-nova", { data: priprav, prevedeno: PREVEDENO, nejmene: 22, vlastni: VLASTNI }, async (s) => {
  const { page, krok, data } = s;
  const { d, dialog, okno, akce, otevriZakazku, nabidka, potvrzuj, uklid } = await ovladani(s);
  const zdroj = okno.locator('[data-tour="nova-reklamace-zdroj"]');
  const zakaznik = okno.locator('[data-tour="nova-reklamace-zakaznik"]');
  const zavada = okno.locator('[data-tour="nova-reklamace-zavada"]');
  const fotky = okno.locator('[data-tour="nova-reklamace-fotky"]');
  const vytvorit = okno.locator('[data-tour="nova-reklamace-vytvorit"]');
  const zahodit = vytvorit.locator("xpath=preceding-sibling::button[1]");
  const otevri = async () => { await page.locator('[data-tour="orders-new-claim-btn"]').click(); await okno.waitFor(); };
  const vyber = async (i: number) => { await zdroj.locator("input").first().fill(String(data.tickets[i].code)); await zdroj.locator("button", { hasText: String(data.tickets[i].code) }).first().click(); await page.waitForTimeout(400); };

  // Prázdné okno a chyby polí.
  await otevri();
  await krok("prazdna");
  for (const [n, c] of [["zakaznik", zakaznik], ["zavada", zavada], ["fotky", fotky]] as const) { await c.scrollIntoViewIfNeeded(); await krok(`cast-${n}`); }
  await vytvorit.click({ force: true });
  await krok("chyby");
  await zakaznik.locator("#nova-reklamace-telefon").fill("123");
  await zakaznik.locator('input[type="email"]').fill("nesmysl");
  await zakaznik.locator('input[inputmode="numeric"]').nth(0).fill("12");
  await zakaznik.locator('input[inputmode="numeric"]').nth(1).fill("12");
  await zakaznik.scrollIntoViewIfNeeded();
  await krok("chyby-format");
  // Důvod u tlačítka ukazuje jen první chybu: postupně je opravit.
  await zakaznik.locator("#nova-reklamace-telefon").fill("777123456"); await krok("duvod-email");
  await zakaznik.locator('input[type="email"]').fill("nekdo@example.test"); await krok("duvod-psc");
  await zakaznik.locator('input[inputmode="numeric"]').nth(1).fill("11000"); await krok("duvod-ico");
  await zakaznik.locator('input[inputmode="numeric"]').nth(0).fill("12345678"); await krok("duvod-zarizeni");
  await okno.locator('[data-tour="nova-reklamace-zarizeni"] input').first().fill("iPhone 13"); await krok("duvod-popis");

  // Zdrojová zakázka: nenalezena, v záruce, po záruce, bez záruky, bez zakázky.
  await zdroj.locator("input").first().fill("Nesmysl");
  await krok("zdroj-nenalezen");
  await vyber(0);
  await zdroj.scrollIntoViewIfNeeded();
  await krok("zdroj-v-zaruce");
  await zdroj.locator("button").first().click();
  await vyber(1);
  await krok("zdroj-po-zaruce");
  await zdroj.locator("button").first().click();
  await vyber(3);
  await krok("zdroj-bez-zaruky");
  await zdroj.locator("button").first().click();
  await zdroj.locator(".ui-btn").last().click();
  await krok("zdroj-zadny");

  // Termín, fotky ze souboru a z telefonu.
  await fotky.locator('input[type="file"]').setInputFiles([PNG]);
  await page.waitForTimeout(300);
  await fotky.scrollIntoViewIfNeeded();
  await krok("fotky");
  const qr = fotky.locator("button.ui-btn").filter({ visible: true });
  if (await qr.count()) {
    await qr.last().click();
    await page.waitForTimeout(700);
    await krok("foto-qr");
    await dialog.last().locator("button").last().click();
    await page.waitForTimeout(400);
    await krok("fotky-z-mobilu");
  }

  // Rozepsaná reklamace: dotazy před nahrazením a zahozením.
  const objednavka = (n: number) => ({ id: `88888888-0000-4000-8000-00000000001${n}`, service_id: SERVIS, branch_id: null, externi_cislo: `W11${n}`, stav: "dorazilo", zdroj: "servis.example.test", zakaznik_jmeno: "Jan Vzorný", zakaznik_telefon: "+420777123456", zakaznik_email: "jan@example.test", zarizeni: "iPhone 13", sn_imei: IMEI, popis_zavady: "Nejde zvuk", pozadovana_oprava: null, doprava_tam: "Osobně", doprava_zpet: "Osobně", prilohy: [], created_at: den(-1, 9), updated_at: den(-1, 9) });
  const zObjednavky = async (n: number) => { await page.evaluate((o) => window.dispatchEvent(new CustomEvent("jobsheet:reklamace-z-objednavky", { detail: { objednavka: o } })), objednavka(n)); await page.waitForTimeout(500); };
  await potvrzuj(false);
  await zObjednavky(1); await krok("dotaz-reklamace-objednavka"); await uklid();
  await vytvorit.scrollIntoViewIfNeeded();
  await zahodit.click(); await krok("dotaz-zahodit"); await uklid();
  await potvrzuj(true);
  await zObjednavky(1); await uklid();
  await okno.locator('[data-tour="nova-reklamace-objednavka"]').scrollIntoViewIfNeeded();
  await krok("z-objednavky");
  await potvrzuj(false);
  await zObjednavky(2); await krok("dotaz-objednavka"); await uklid();
  const zpet = zdroj.locator("button").first();
  if (!(await zdroj.locator("input[type=text]").count())) await zpet.click();
  await zdroj.locator("input[type=text]").fill("");
  await krok("z-objednavky-navrhy");
  await okno.locator('[data-tour="nova-reklamace-objednavka"] button').click();
  await vyber(0);
  await zObjednavky(2); await krok("dotaz-zakazka"); await uklid();
  await page.keyboard.press("Escape");

  // Z detailu zakázky: k jiné zakázce (dotaz) a z čerstvě přijaté.
  await otevriZakazku(1);
  await nabidka(); await akce.nth(1).click(); await page.waitForTimeout(400);
  await krok("dotaz-jina-zakazka"); await uklid();
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await otevriZakazku(2);
  await nabidka(); await akce.nth(1).click(); await page.waitForTimeout(400);
  await krok("dotaz-prijata"); await uklid();
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await potvrzuj(true);
  await otevriZakazku(2);
  await nabidka(); await akce.nth(1).click(); await page.waitForTimeout(600); await uklid();
  await krok("z-prijate");
  if (!(await zdroj.locator("input[type=text]").count())) await zpet.click();
  await zdroj.locator("input[type=text]").fill("");
  await krok("z-prijate-navrhy");
  await vyber(0);
  if (!(await zavada.locator("textarea").first().inputValue())) await zavada.locator("textarea").first().fill("Nejde zvuk");
  await vytvorit.click({ force: true });
  await d.waitFor();
  await page.waitForTimeout(700);
  await krok("vytvorena");
});
