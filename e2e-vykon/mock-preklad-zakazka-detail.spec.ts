import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { TECHNIK2, den, prohlidka, zakladniData, type Scena } from "./mock/preklad";
import { DRUHY_SOUHLASU, zneniSouhlasu } from "../supabase/functions/_shared/smsSouhlas";

/** Překlad detailu zakázky: všechny karty, úpravy, dialogy a hlášky (docs/PREKLAD.md). Pokladna a faktury se převádějí později. */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const OSTRAVA = "bbbbbbbb-0000-4000-8000-000000000003";
const FIRMA = "77777777-0000-4000-8000-000000000001";
const kdy = "2025-01-01T00:00:00Z";
const IMEI = "356789012345672";
const OBR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const EMAIL = "zakaznik@example.test";

/** Zakázky průchodu: 0 plná, 1 na cestě s nabídkou čekající na zákazníka, 2 bez oprav a nabídka zamítnutá, 3 schválená nabídka, 4 ukázková. */
function priprav(): Tabulky {
  const data = zakladniData();
  const t = data.tickets;
  data.branches.push(...[[BRNO, "Brno"], [OSTRAVA, "Ostrava"]].map(([id, name]) => ({ id, service_id: SERVIS, name, is_default: false, active: true, address_city: name, created_at: "2025-02-01T00:00:00Z" })));
  data.firmy = [{ id: FIRMA, service_id: SERVIS, nazev: "Vzorová dílna", kod: "VD", ico: "", dic: "", platce_dph: false, archivovana: false, poradi: 1, platna_od: null, created_at: kdy }];
  data.firmy_prirazeni = [{ service_id: SERVIS, zapnuto: true, platne_od: "2026-01-01", vychozi_firma_id: FIRMA }];
  data.service_phone_numbers = [{ id: "tel", service_id: SERVIS, active: true, phone_number: "+420777000111" }];
  data.service_statuses.push({ id: "st6", service_id: SERVIS, key: "storno", label: "Storno", bg: "#fee2e2", fg: "#991b1b", is_final: true, order_index: 6 });
  data.device_brands = [{ id: "z1", service_id: SERVIS, name: "Apple", created_at: kdy }];
  data.device_categories = [{ id: "k1", service_id: SERVIS, brand_id: "z1", name: "iPhone", created_at: kdy, order_index: 0 }];
  data.device_models = [{ id: "m0", service_id: SERVIS, category_id: "k1", name: "iPhone 13", created_at: kdy, order_index: 0 }];
  data.repairs = ["Výměna displeje", "Výměna baterie"].map((name, i) => ({ id: `o${i}`, service_id: SERVIS, name, price: 2990 - i * 1500, estimated_time: 45, details: "", costs: 900, model_ids: ["m0"], product_ids: ["d1"], created_at: kdy, order_index: i }));
  data.inventory_warehouses = [{ id: "w1", service_id: SERVIS, name: "Sklad", is_default: true, created_at: kdy, order_index: 0 }];
  data.inventory_products = [["d1", "Displej iPhone 13", "s1"], ["d2", "Baterie iPhone 13", null], ["d3", "Lepení", "s1"]].map(([id, name, sup], i) => ({ id, service_id: SERVIS, name, sku: `K${i}`, price: 1500, purchase_price: 900, supplier_id: sup, model_ids: i < 2 ? ["m0"] : [], created_at: kdy, order_index: i }));
  data.inventory_stock = [{ service_id: SERVIS, product_id: "d3", warehouse_id: "w1", quantity: 5 }];
  data.inventory_suppliers = [{ id: "s1", service_id: SERVIS, name: "Dodavatel Alfa", order_index: 0, created_at: kdy }];
  data.inventory_reservations = [["d1", "reserved", "r1"], ["d2", "reserved", "r1"], ["d3", "consumed", "r2"], ["d3", "reserved", "r2"]].map(([product_id, status, repair_entry_id], i) => ({ id: `rez${i}`, service_id: SERVIS, product_id, status, repair_entry_id, ticket_id: t[0].id, qty: 1, created_at: kdy }));
  data.inventory_purchase_orders = [{ id: "po1", service_id: SERVIS, supplier_id: "s1", number: "OBJ2026001", status: "ordered", created_at: kdy }];
  data.inventory_purchase_order_items = [{ id: "poi1", order_id: "po1", product_id: "d1", ticket_id: t[0].id, qty: 1, received_qty: 0, unit_price: 900, created_at: kdy, inventory_purchase_orders: { id: "po1", number: "OBJ2026001", status: "ordered", service_id: SERVIS } }];

  Object.assign(t[0], {
    title: "iPhone 13", device_serial: IMEI, status: "in_progress", firma_id: FIRMA, firma_rucne: true, assigned_to: TECHNIK2, customer_email: EMAIL,
    customer_address_street: "Dlouhá 1", customer_address_city: "Praha", customer_address_zip: "11000", customer_company: "Alfa", customer_ico: "12345678", customer_info: "Volat odpoledne",
    device_passcode: "1234", device_condition: "Prasklý displej", device_accessories: "Nabíječka", device_note: "Pozor na kabel", external_id: "X-1", handoff_method: "Osobně", handback_method: "Poštou",
    warranty_claim: true, purchase_date: "2026-01-15", purchase_proof: "účtenka 55", warranty_until: "2027-12-31", expected_completion_at: den(-2, 15), estimated_price: 2990,
    device_type: "kolo", device_fields: { kapacita: 500, klic: true, kod: "77" },
    performed_repairs: [
      { id: "r1", name: "Výměna displeje", price: 2990, costs: 900, estimatedTime: 45, type: "selected", repairId: "o0", productIds: ["d1", "d2"] },
      { id: "r2", name: "Servisní čištění", price: 500, costs: 0, estimatedTime: 20, type: "manual", nabidnuto: true, productIds: ["d3"] },
      { id: "r3", name: "Práce technika", price: 1200, estimatedTime: 90, type: "hourly", hodiny: 1.5, sazba: 800, technik: "Karel Horák" },
    ],
    discount_type: "percentage", discount_value: 10, diagnostic_photos_before: [OBR], diagnostic_photos: [OBR],
    loaner: { katalogId: "n1", nazev: "iPhone SE", seriove: "SN12345", kauce: 1000, pujceno: "2026-12-01" },
    test_checklist: { sablonaId: "s1", sablonaNazev: "Telefon", upraveno: kdy, polozky: [{ text: "Displej", stav: "ok" }, { text: "Zvuk", stav: "chyba", poznamka: "Chrčí" }, { text: "Kamera", stav: null }] },
    status_changed_at: den(-9, 9), portal_token: "mock", portal_last_opened_at: den(-1, 12), quote_status: "none",
  });
  Object.assign(t[1], { title: "iPhone 13", device_serial: IMEI, status: "received", transit_shipment_id: "zas1", quote_status: "sent", quote_sent_at: den(-1, 10), quote_amount: 3490, quote_note: "Originální díl", quote_items: [{ id: "q1", name: "Výměna displeje", price: 2990 }, { id: "q2", name: "Čištění", price: 500 }], portal_token: "mock", portal_token_expires_at: den(60, 12), performed_repairs: [], warranty_until: "2026-10-01", expected_completion_at: den(0, 16) });
  Object.assign(t[2], { title: "Kávovar", device_serial: null, status: "received", performed_repairs: [], quote_status: "rejected", quote_decided_at: den(-1, 11), quote_amount: 1500, quote_decision_meta: { note: "Moc drahé" }, portal_token: "mock", customer_phone: null, customer_email: EMAIL, location_branch_id: BRNO, updated_at: den(-12, 9), expected_completion_at: den(1, 10) });
  Object.assign(t[3], { status: "issued", loaner: { nazev: "Pixel 6a", seriove: "SN777", kauce: 1500, pujceno: "2026-12-01" }, quote_status: "approved", quote_decided_at: den(-3, 11), quote_amount: 2990, quote_items: [{ id: "q1", name: "Výměna displeje", price: 2990 }], portal_token: "mock", intake_signature_url: OBR, intake_signed_at: den(-3, 12), assigned_to: "99999999-9999-4999-8999-999999999999" });
  Object.assign(t[4], { ukazka: true, status: "received", performed_repairs: [], quote_status: "none", portal_token: "mock" });
  Object.assign(data.warranty_claims[0], { source_ticket_id: t[0].id, device_serial: IMEI, status: "received" });
  Object.assign(data.warranty_claims[1], { converted_ticket_id: t[0].id, source_ticket_id: null });
  data.invoices = data.invoices.filter((f) => f.ticket_id !== t[0].id);

  data.ticket_portal_events = ["opened", "quote_sent", "quote_approved", "quote_rejected", "signed", "pickup_confirmed", "link_sent", "link_revoked"].map((type, i) => ({ id: `u${i}`, ticket_id: t[0].id, service_id: SERVIS, type, meta: type === "quote_rejected" ? { note: "Moc drahé" } : {}, created_at: den(-i, 10) }));
  data.ticket_comments = [
    { id: "k1", ticket_id: t[0].id, service_id: SERVIS, author: "Karel", author_id: UZIVATEL, author_nickname: "Karel Horák", content: "Díl dorazí zítra", pinned: true, created_at: den(-1, 10) },
    { id: "k2", ticket_id: t[0].id, service_id: SERVIS, author: "Eva", author_id: TECHNIK2, author_nickname: "Eva Malá", content: "Objednáno", pinned: false, created_at: den(-1, 11) },
  ];
  data.ticket_work_sessions = [
    { id: "w1", ticket_id: t[0].id, user_id: UZIVATEL, started_at: den(0, 9), ended_at: null, note: null },
    { id: "w2", ticket_id: t[0].id, user_id: UZIVATEL, started_at: den(-1, 9), ended_at: den(-1, 10, 25), note: null },
    { id: "w3", ticket_id: t[0].id, user_id: TECHNIK2, started_at: den(-3, 9), ended_at: null, note: null },
    { id: "w4", ticket_id: t[3].id, user_id: UZIVATEL, started_at: den(-1, 9), ended_at: den(-1, 10, 25), note: null },
  ];
  data.pripominky_servisu = [
    { id: "p1", ticket_id: t[0].id, service_id: SERVIS, datum: "2027-12-09", kanal: "sms", text: "Čas na servis", stav: "planovano", detail: null, updated_at: kdy, tickets: { code: t[0].code, title: "iPhone 13" } },
    { id: "p2", ticket_id: t[1].id, service_id: SERVIS, datum: "2026-11-09", kanal: "email", text: "Čas na servis", stav: "preskoceno", detail: null, updated_at: kdy, tickets: { code: t[1].code, title: "iPhone 13" } },
  ];
  const zasilka = (id: string, cislo: number, status: string, ticket: string, z: object) => ({ id, service_id: SERVIS, cislo, from_branch_id: POBOCKA, to_branch_id: BRNO, status, carrier: "", tracking_number: "", note: "", created_by: UZIVATEL, created_at: den(-4 - cislo, 9), ticket_shipment_items: [{ id: `${id}p`, shipment_id: id, ticket_id: ticket, added_at: den(-4, 9), added_by: UZIVATEL, note: "" }], ...z });
  data.ticket_shipments = [
    zasilka("zas1", 1, "sent", t[1].id, { sent_at: den(-3, 12), sent_by: UZIVATEL, tracking_number: "TR1" }),
    zasilka("zas2", 2, "draft", t[3].id, {}),
    zasilka("zas3", 3, "cancelled", t[0].id, { sent_at: den(-6, 12), sent_by: UZIVATEL, cancelled_at: den(-5, 12), cancelled_by: TECHNIK2 }),
  ];
  data.zakazky_vydane_doklady = [{ ticket_id: t[0].id, druh: "zakazkovy_list", zpusob: "tisk", firma_id: FIRMA, vydano_at: den(-2, 9) }, { ticket_id: t[1].id, druh: "zakazkovy_list", zpusob: "tisk", firma_id: FIRMA, vydano_at: den(-2, 9) }];
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: {
    onboarding_hidden: true, zasilky: true, cas_na_oprave: true, hodinova_sazba: 800, dni_ve_stavu: true,
    pripominkyServisu: { zapnuto: true, text: "Čas na servis" },
    prednastavene_slevy: [{ id: "s1", typ: "percentage", hodnota: 10, nazev: "Stálý zákazník" }],
    odmeny: { pravidla: [{ id: "p1", nazev: "Čištění", hledat: "servisní čištění", typ: "castka", hodnota: 100, komu: "pridal", aktivni: true }] },
    kontrolniSeznamy: [{ id: "s1", nazev: "Telefon", klicovaSlova: ["iphone"], polozky: ["Displej", "Zvuk", "Kamera"] }],
    nahradniZarizeni: [{ id: "n1", nazev: "iPhone SE", seriove: "SN12345", kauce: 1000 }],
    typyZarizeni: [{ id: "kolo", nazev: "Elektrokolo", serioveCislo: "Číslo rámu", pole: [
      { id: "kapacita", nazev: "Kapacita baterie", typ: "cislo", jednotka: "Wh" }, { id: "klic", nazev: "Klíč předán", typ: "ano_ne" }, { id: "kod", nazev: "Kód zámku", typ: "text", citlive: true },
    ] }],
  } }];
  for (const c of data.customers) c.phone_norm = String(c.phone).replace(/\s/g, "");
  data.profiles[0].user_id = UZIVATEL;
  return data;
}

const VLASTNI = ["Leštění", "Nová poznámka", "Nový komentář", "Nové jméno", /* znění souhlasu se ukládá do evidence, zůstává česky */ `„Souhlasím se zasíláním připomínek servisu a dalších obchodních sdělení od Výkonnostní servis e-mailem na adresu ${EMAIL}. Souhlas mohu kdykoli odvolat odkazem v e-mailu.“`, ...DRUHY_SOUHLASU.map((d) => zneniSouhlasu(d, "Výkonnostní servis"))];

const PREVEDENO = ".zk-detail,[role=listbox],[role=menu],[role=dialog]";

/** Ovládání detailu; prvky se hledají podle stavby, ne podle textu. */
async function ovladani({ page, data, prejdi }: Scena) {
  const json = { "content-type": "application/json", "access-control-allow-origin": "*" };
  const odpoved = (cesta: string, telo: unknown) => page.route(cesta, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill({ status: 200, headers: json, body: JSON.stringify(telo) })));
  await odpoved("**/rest/v1/rpc/sms_souhlasy_stav", { aktualni: { servisni: { udelen: true, at: den(-30, 9) }, marketing: { udelen: false, at: den(-10, 9) } } });
  await odpoved("**/rest/v1/rpc/portal_zneplatnit_odkaz", "novy");
  await odpoved("**/functions/v1/capture-create-token", { url: "https://example.test/foto" });
  // Uložený komentář s pevným časem, jinak by se texty lišily běh od běhu.
  await page.route("**/rest/v1/ticket_comments*", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 201, headers: json, body: JSON.stringify({ ...[r.request().postDataJSON()].flat()[0], id: "k3", author_id: UZIVATEL, author_nickname: "Karel Horák", pinned: false, created_at: den(0, 10) }) }) : r.fallback()));
  const d = page.locator(".zk-detail");
  const dialog = page.locator('[role="dialog"]').filter({ visible: true });
  const akce = page.locator('[role="menu"] [role="menuitem"]');
  const karta = (id: string) => d.locator(`#detail-${id}`).filter({ visible: true }).first();
  const rozbal = async () => { for (const id of ["portal", "diagnostika"]) { const b = karta(id).locator("button[aria-expanded=false]").first(); if (await b.count()) await b.click(); } };
  const otevri = async (i: number) => { await prejdi("orders", { openTicketId: data.tickets[i].id }); await d.locator('[data-tour="detail-upravit"]').waitFor(); await rozbal(); await page.waitForTimeout(400); };
  const otevriZnovu = async () => { await page.keyboard.press("Escape"); await prejdi("orders"); if (await dialog.count()) await dialog.locator("button").first().click(); await otevri(0); };
  /** Načte stránku znovu a otevře zakázku od začátku. */
  const odZacatku = async (i: number) => {
    await page.reload();
    await page.locator('[data-tour="orders-list"]').locator("text=/^ZK[0-9]{6}$/").first().waitFor();
    await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
    await otevri(i);
  };
  return { d, dialog, akce, karta, otevri, otevriZnovu, odZacatku };
}

prohlidka("zakazka-karty", { data: priprav, prevedeno: PREVEDENO, nejmene: 30, vlastni: VLASTNI }, async (s) => {
  const { page, krok, zkus } = s;
  const { d, dialog, akce, karta, otevri, otevriZnovu } = await ovladani(s);

  // Plná zakázka: přehled, všechny karty, postupně sjetí dolů.
  await otevri(0);
  await krok("plna");
  for (const id of ["opravy", "portal", "diagnostika", "zapujcka", "kontrola", "presun", "technik", "cas", "pripominka"]) {
    const k = karta(id);
    if (!(await k.count())) continue;
    await k.scrollIntoViewIfNeeded();
    await krok(`karta-${id}`);
  }

  // Nabídky v hlavičce.
  if (await zkus(d.locator('[data-tour="detail-tisk"] button'))) { await krok("tisk"); await page.keyboard.press("Escape"); }
  if (!(await d.isVisible())) await otevri(0);
  await d.locator('button[aria-haspopup="menu"]').last().click();
  await krok("dalsi-akce");
  await akce.nth(2).click();
  await krok("presunout-pobocka");
  await dialog.locator("button").nth(1).click();
  await d.locator('[data-tour="detail-stav"] button').first().click();
  await krok("stavy");
  await page.keyboard.press("Escape");
  if (!(await d.locator('[data-tour="detail-upravit"]').isVisible())) await otevri(0);

  // Opravy: úprava z ceníku i hodinová, špatná cena, výběr dílů.
  const opravy = karta("opravy");
  const polozka = (n: number) => opravy.locator(":scope > div").nth(1).locator(":scope > div").nth(n).locator(":scope > div").first();
  await polozka(0).locator("button").nth(0).click();
  await krok("oprava-uprava");
  await polozka(0).locator('input[type="text"]').last().fill("Lepení");
  await krok("oprava-dily");
  await polozka(0).locator("input").first().fill("nesmysl");
  await polozka(0).locator("input").first().press("Enter");
  await krok("oprava-spatna-cena");
  await polozka(0).locator("input").first().fill("2990");
  await polozka(0).locator("button").last().click();
  await polozka(2).locator("button").nth(0).click();
  await krok("oprava-uprava-hodinova");
  await polozka(2).locator("button").last().click();
  // Díl bez dodavatele: výběr, komu ho objednat.
  if (await zkus(opravy.locator(".ui-btn").filter({ visible: true }))) {
    await page.waitForTimeout(400);
    await krok("dil-dodavatel");
    if (await dialog.count()) { await dialog.locator("button").last().click(); await krok("dil-objednan"); }
  }

  // Přidání opravy: ručně (s díly a uložením do ceníku) a hodinová práce.
  const pridani = opravy.locator(":scope > div").last();
  await pridani.locator("button").nth(1).click();
  await krok("pridat-rucne");
  await pridani.locator("input").first().fill("Leštění");
  await pridani.locator("input").last().fill("Lepení");
  await krok("pridat-rucne-dily");
  await pridani.locator("button").nth(2).click();
  await krok("pridat-hodinova");
  await pridani.locator("button").last().click();
  await krok("pridano");
  await pridani.locator("button").nth(0).click();
  await pridani.locator("button").nth(3).click();
  await krok("cenik-vyber");
  await page.keyboard.press("Escape");
  await otevriZnovu();

  // Portál: odkaz, zneplatnění, nabídka.
  const portal = karta("portal");
  await portal.locator(".ui-btn").nth(2).click();
  await krok("odkaz-zneplatnit");
  await dialog.locator("button").last().click();
  await krok("odkaz-novy");
  await portal.locator(".ui-btn").nth(1).click();
  await krok("odkaz-sms");
  await portal.locator(".ui-btn").last().click();
  await page.waitForTimeout(300);
  await krok("nabidka-odeslana");

  // Diagnostika: focení z telefonu, zvětšená fotka.
  const diag = karta("diagnostika");
  if (await zkus(diag.locator(".ui-btn").filter({ visible: true }))) {
    await page.waitForTimeout(400);
    await krok("foto-qr");
    if (await dialog.count()) await dialog.locator("button").last().click();
  }
  await diag.locator('img[role="button"]').first().click();
  await krok("foto-zvetsena");
  await dialog.locator("button").first().click();

  // Technik, čas, zásilky, připomínka, kontrola, náhradní zařízení.
  await karta("technik").locator("button").first().click();
  await krok("technik-ja");
  await karta("presun").locator(".ui-btn").first().click();
  await krok("do-zasilky");
  const pripominka = karta("pripominka");
  await pripominka.locator("button").first().click();
  await krok("pripominka-uprava");
  await pripominka.locator("button").nth(0).click();
  await pripominka.locator("button").nth(6).click();
  await page.waitForTimeout(200);
  await krok("pripominka-email");
  await pripominka.locator("textarea").fill("");
  await krok("pripominka-bez-textu");
  await pripominka.locator("button").last().click();
  const kontrola = karta("kontrola");
  await kontrola.locator("button").nth(0).click();
  await krok("kontrola-ok");
  await kontrola.locator("button").nth(0).click();
  await krok("kontrola-odebrana");
});

prohlidka("zakazka-uprava", { data: priprav, prevedeno: PREVEDENO, nejmene: 15, vlastni: VLASTNI }, async (s) => {
  const { page, krok, zkus, data } = s;
  const { d, dialog, akce, karta, otevri, otevriZnovu, odZacatku } = await ovladani(s);

  await otevri(0);
  // Komentáře a neodeslaný komentář při zavření.
  const komentar = d.locator("textarea").last();
  await komentar.fill("Nový komentář");
  await komentar.press("Enter");
  await krok("komentar");
  await komentar.locator("xpath=ancestor::div[3]").locator("button").nth(1).click();
  await krok("komentar-uprava");
  await otevriZnovu();
  await d.locator("textarea").last().fill("Nový komentář");
  await d.locator("button", { hasText: "×" }).filter({ visible: true }).first().click();
  await krok("komentar-neodeslany");
  if (await dialog.count()) await dialog.locator("button").first().click();
  await otevriZnovu();

  // SMS panel.
  await d.locator('[data-tour="detail-sms"]').click();
  await page.waitForTimeout(400);
  await page.locator("details summary").filter({ visible: true }).first().click();
  await krok("sms-panel");
  await page.locator('button[aria-label]', { hasText: "×" }).filter({ visible: true }).last().click();

  // Storno a smazání.
  await d.locator('[data-tour="detail-stav"] button').first().click();
  await page.locator('[role="listbox"] button, [role="listbox"] [role="option"]').filter({ visible: true }).last().click();
  await krok("storno");
  await dialog.locator("button").first().click();
  await d.locator('button[aria-haspopup="menu"]').last().click();
  await akce.last().click();
  await krok("smazat");
  await dialog.locator("button").first().click();

  // Úpravy: formulář, záruka bez dokladu, jiný typ, shoda zákazníka, souběžná změna.
  await otevriZnovu();
  await d.locator('[data-tour="detail-upravit"]').click();
  await krok("uprava");
  await d.locator('input[type="date"]').first().fill("");
  await krok("uprava-dole");
  const z = data.customers.find((c) => c.phone && c.id !== data.tickets[0].customer_id)!;
  await d.locator('input[type="text"]').nth(1).fill(String(z.phone));
  await d.locator('input[type="text"]').nth(1).press("Tab");
  await page.waitForTimeout(600);
  await krok("uprava-shoda");
  await d.locator('input[type="text"]').nth(0).fill("Nové jméno");
  await d.locator("button").filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await d.locator(".ui-btn").first().click();
  await page.waitForTimeout(500);
  await krok("uprava-jiny-zakaznik");
  await odZacatku(0);
  await d.locator('[data-tour="detail-upravit"]').click();
  await page.waitForTimeout(300);
  Object.assign(data.tickets[0], { version: 9, updated_at: den(0, 10), notes: "Nejde zapnout", device_note: "Jiná" });
  await d.locator('input[type="email"]').fill("jiny@example.test");
  await d.locator(".ui-btn").first().click();
  await page.waitForTimeout(700);
  await krok("uprava-soubeh");

  // Ostatní zakázky: na cestě, bez oprav, schválená nabídka, ukázková.
  for (const [i, jak] of [[1, "na-ceste"], [2, "prazdna"], [3, "vydana"], [4, "ukazka"]] as const) {
    await odZacatku(i);
    await krok(jak);
    if (i === 1) { await karta("portal").scrollIntoViewIfNeeded(); await krok(`${jak}-nabidka`); }
    if (i === 2) {
      await karta("kontrola").locator("button").first().click();
      await karta("portal").locator(".ui-btn").last().click();
      await krok(`${jak}-nova-nabidka`);
      await karta("pripominka").locator("button").first().click();
      await krok(`${jak}-pripominka`);
    }
    if (i === 3 && (await zkus(d.locator('[role="status"] button')))) await krok(`${jak}-zapujcka-vracena`);
    if (i === 3) { await karta("cas").locator("button").last().click(); await krok(`${jak}-prace`); await karta("portal").locator(".ui-btn").last().click(); await krok(`${jak}-preneseno`); }
  }
});
