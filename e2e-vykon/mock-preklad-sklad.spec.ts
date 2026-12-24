import { SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData, TECHNIK2 } from "./mock/preklad";

/** Překlad Skladu: díly, pohyby, příjem, objednávky, dodavatelé, inventura, správa a import (docs/PREKLAD.md). */
const id = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;

function priprav(): Tabulky {
  const data = zakladniData();
  const s = (n: number, dalsi: Record<string, unknown>) => ({ id: id(n), service_id: SERVIS, created_at: den(-30, 8, n % 60), updated_at: den(-2, 8), order_index: n, public_visible: true, ...dalsi });
  data.service_entitlements.push({ service_id: SERVIS, module: "api_catalog", active: true, valid_until: null, quota: null });
  data.device_brands = [s(1, { name: "Apple" })];
  data.device_categories = [s(2, { brand_id: id(1), name: "iPhone" })];
  data.device_models = ["iPhone 13", "iPhone 14", "iPhone 15"].map((name, i) => s(3 + i, { category_id: id(2), name }));
  data.repairs = [s(8, { name: "Výměna displeje", price: 3490, estimated_time: 45, details: "", costs: null, model_ids: [id(3)], product_ids: [id(21)], public_hidden_model_ids: [], warranty_months: null, model_order: {} })];
  data.inventory_warehouses = [s(11, { name: "Prodejna", is_default: true, branch_id: null }), s(12, { name: "Dílna", is_default: false, branch_id: null, public_visible: false })];
  data.inventory_product_categories = [s(15, { name: "Displeje", model_ids: [id(3)] }), s(16, { name: "Baterie", model_ids: [], public_visible: false })];
  data.inventory_suppliers = [
    s(17, { name: "MobilDíly", email: "objednavky@dily.test", phone: "+420600000001", website: "https://dily.test", lead_days: 3, note: "Objednat do 14 hodin" }),
    s(18, { name: "Náhradník", email: null, phone: null, website: null, lead_days: null, note: null }),
    s(19, { name: "Expres", email: null, phone: "+420600000002", website: null, lead_days: 1, note: null }),
  ];
  const dil = (n: number, name: string, dalsi: Record<string, unknown> = {}) => s(n, {
    name, price: 1490, purchase_price: 900, sku: `SKU-${n}`, description: "", image_url: null, category_id: null, model_ids: [id(3)], repair_ids: [], min_stock: null, supplier_id: null, supplier_sku: null, barcode: null, ...dalsi,
  });
  data.inventory_products = [
    dil(21, "Displej A", { category_id: id(15), model_ids: [id(3), id(4), id(5)], repair_ids: [id(8)], supplier_id: id(17), supplier_sku: "MD-1", barcode: "8590000000017", description: "Včetně rámečku", min_stock: 4 }),
    dil(22, "Displej B", { supplier_id: id(18), purchase_price: null }),
    dil(23, "Baterie C", { sku: null, model_ids: [], public_visible: false, min_stock: 2 }),
    dil(24, "Kryt D", { supplier_id: id(19), min_stock: 1 }),
    dil(25, "Lepidlo E", { model_ids: [], min_stock: 0, purchase_price: 0 }),
  ];
  data.inventory_stock = ([[21, 11, 2], [21, 12, 1], [22, 11, 0], [23, 11, 8], [24, 11, 1], [25, 12, 30]] as const)
    .map(([p, w, quantity]) => ({ service_id: SERVIS, product_id: id(p), warehouse_id: id(w), quantity }));
  const zak = data.tickets.slice(0, 2);
  data.inventory_reservations = [
    s(31, { product_id: id(21), ticket_id: zak[0].id, repair_entry_id: null, qty: 5, status: "reserved" }),
    s(32, { product_id: id(22), ticket_id: zak[1].id, repair_entry_id: null, qty: 1, status: "reserved" }),
    s(33, { product_id: id(21), ticket_id: zak[1].id, repair_entry_id: null, qty: 40, status: "consumed", updated_at: den(-10, 9) }),
    s(34, { product_id: id(24), ticket_id: zak[1].id, repair_entry_id: null, qty: 2, status: "consumed", updated_at: den(-10, 9) }),
  ];
  data.inventory_movements = ([["rucne", 1], ["prijem", 5], ["vydej", -1], ["presun", -2], ["zakazka", -1], ["objednavka", 4]] as const).map(([reason, delta], i) => ({
    id: id(41 + i), service_id: SERVIS, product_id: id(21), warehouse_id: id(i % 2 ? 11 : 12), delta, quantity_after: 5 + i, reason,
    ref_id: reason === "zakazka" ? zak[0].id : null, ref_label: reason === "zakazka" ? "ZK000001" : reason === "objednavka" ? "OBJ-2026-0001" : null,
    note: i === 1 ? "Dodací list 7" : null, created_by: [UZIVATEL, TECHNIK2, null][i % 3], created_at: den(-i, 9, i),
  }));
  const obj = (n: number, status: string, supplier: number | null, dalsi: Record<string, unknown> = {}) => s(n, {
    supplier_id: supplier ? id(supplier) : null, number: `OBJ-2026-00${n}`, status, note: null, ordered_at: null, expected_at: null, received_at: null, ...dalsi,
  });
  data.inventory_purchase_orders = [
    obj(51, "draft", 17, { note: "Dodat do pátku" }), obj(52, "ordered", 17, { ordered_at: den(-3, 9), expected_at: den(2, 12) }),
    obj(53, "ordered", 19, { ordered_at: den(-2, 9) }), obj(54, "received", 18, { ordered_at: den(-9, 9), received_at: den(-5, 9) }), obj(55, "cancelled", null),
  ];
  const pol = (n: number, order: number, product: number, qty: number, dalsi: Record<string, unknown> = {}) => s(n, { order_id: id(order), product_id: id(product), ticket_id: null, qty, unit_price: 900, received_qty: 0, ...dalsi });
  data.inventory_purchase_order_items = [
    pol(61, 51, 21, 3, { ticket_id: zak[0].id }), pol(62, 51, 23, 1, { unit_price: null }), pol(63, 52, 21, 2), pol(64, 52, 22, 4), pol(65, 52, 24, 1), pol(66, 52, 25, 1), pol(67, 52, 23, 1),
    pol(68, 53, 24, 5), pol(69, 54, 22, 2, { received_qty: 2 }), pol(70, 55, 24, 1),
  ];
  const inv = (n: number, status: string, dalsi: Record<string, unknown> = {}) => s(n, {
    warehouse_id: id(11), branch_id: null, cislo: `INV-2026-${n}`, sklad_nazev: "Prodejna", status, poznamka: null, zahajil: UZIVATEL, zahajeno_at: den(-1, 9), uzavrel: null, uzavreno_at: null, nespocitane_beze_zmeny: false, souhrn: null, ...dalsi,
  });
  data.inventory_stocktakes = [
    inv(71, "open", { poznamka: "Roční inventura" }),
    inv(72, "closed", { sklad_nazev: "Dílna", warehouse_id: id(12), uzavrel: TECHNIK2, uzavreno_at: den(-20, 15), zahajeno_at: den(-21, 9), nespocitane_beze_zmeny: true, souhrn: { polozek: 3, spocitano: 2, sedi: 0, s_rozdilem: 2, manko_ks: 2, manko_kc: 1800, prebytek_ks: 1, prebytek_kc: 0, bez_ceny: 1 } }),
    inv(73, "cancelled", { sklad_nazev: "", warehouse_id: null, uzavrel: null, uzavreno_at: den(-25, 15) }),
  ];
  const radek = (n: number, inventura: number, product: number | null, nazev: string, dalsi: Record<string, unknown> = {}) => s(n, {
    stocktake_id: id(inventura), product_id: product ? id(product) : null, nazev, sku: `SKU-${product}`, nakupni_cena: 900, ocekavano: 3, rezervovano: 0, napocitano: null, stav_pri_pocitani: null,
    napocital: null, napocitano_at: null, stav_pred_uzavrenim: null, zapsany_rozdil: null, pridano_rucne: false, ...dalsi,
  });
  const spocteno = { napocital: TECHNIK2, napocitano_at: den(0, 8) };
  data.inventory_stocktake_items = [
    radek(81, 71, 21, "Displej A", { rezervovano: 2, napocitano: 2, stav_pri_pocitani: 4, ...spocteno }), radek(82, 71, 23, "Baterie C", { sku: null, nakupni_cena: null, napocitano: 4, stav_pri_pocitani: 3, ...spocteno }),
    radek(83, 71, 24, "Kryt D", { napocitano: 3, stav_pri_pocitani: 3, pridano_rucne: true, ...spocteno }), radek(84, 71, 22, "Displej B"), radek(85, 71, null, "Smazaný díl"),
    radek(86, 72, 25, "Lepidlo E", { napocitano: 1, stav_pri_pocitani: 3, zapsany_rozdil: -1, ...spocteno }), radek(87, 72, 23, "Baterie C", { nakupni_cena: null, napocitano: 4, stav_pri_pocitani: 3, zapsany_rozdil: 1, ...spocteno }), radek(88, 72, 24, "Kryt D"),
  ];
  return data;
}

const TXT = `PRODUKT: Displej iPhone 15
SKU: DISP-1
CENA: 2500
SKLAD: 10
POPIS: Originál
---
PRODUKT: Displej A
CENA: 1
SKLAD: 0
---
PRODUKT: Neznámá věc
CENA: 100
SKLAD: 1
---
PRODUKT: Kabel
CENA: 90
SKLAD: 2
MODELY: iPhone 13, iPhone 99
---`;

const DIALOG = '[role="dialog"]:not([aria-hidden="true"]):not([inert]),[role="alertdialog"]';
const STRANKA = `[data-tour="inventory-main"],.sk-lista,.sk-detail,${DIALOG},[data-hlasky]`;
const VLASTNI = ["Displej iPhone 15", "Neznámá věc", "Kabel", "Originál", "iPhone 99", "Nový kus", "qqq", "8591111111112", "OBJ-2026-0099", "Zadní regál"];

prohlidka("sklad", { data: priprav, prevedeno: STRANKA, vlastni: VLASTNI, nejmene: 30 }, async ({ page, data, vzhled, zarizeni, krok, zkus, prejdi }) => {
  const telefon = zarizeni === "telefon";
  const vPanelu = telefon || vzhled === "novy";
  const dialog = page.locator(DIALOG).filter({ visible: true }).last();
  const zavri = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(200); };
  /** Hlášky mizí samy po pár vteřinách; další krok je nemá zachytit jen někdy. */
  const bezHlasek = async () => { while (await zkus("[data-hlasky] [title]")) await page.waitForTimeout(400); };
  const detail = page.locator(".sk-detail");
  const otevri = async (n: string) => { await page.locator(`[data-dil="${n}"]`).click(); await detail.waitFor(); await page.waitForTimeout(1100); };
  const zavriDetail = async () => {
    if (!(await detail.count())) return;
    // V panelu nového vzhledu má zavření sám panel.
    if (!(await zkus(detail.locator(".sk-detail__hlava > button, .sk-detail__hlava .sk-jen-pocitac")))) await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  };

  await prejdi("inventory");
  await page.locator("[data-dil]").first().waitFor({ timeout: 30_000 });
  await krok("dily");
  // Úkoly a čipy filtrují stejný seznam.
  for (let i = 0; i < await page.locator(".sk-cip").count(); i++) { await page.locator(".sk-cip").nth(i).click(); await krok(`cip-${i}`); }
  await page.locator(".sk-cip").first().click();
  await page.locator(".sk-hledani button[aria-expanded]").click();
  await krok("filtry");
  const hledani = page.locator('.sk-hledani input[type="search"]');
  await hledani.fill("qqq");
  await krok("nic");
  await hledani.fill("8591111111112");
  await krok("nic-ean");
  await hledani.fill("");
  await page.locator(".sk-hledani button[aria-expanded]").click();

  for (const [n, nazev] of [["Displej A", "rezervace"], ["Displej B", "vyprodano"], ["Kryt D", "den"], ["Lepidlo E", "prazdny"]] as const) {
    await otevri(n);
    await krok(`detail-${nazev}`);
    if (vPanelu) await zavriDetail();
  }
  await otevri("Displej A");
  for (const [druh, nazev] of [["prijem", "prijem"], ["vydej", "vydej"], ["presun", "presun"]] as const) {
    await detail.locator(`.sk-akce__tl--${druh}`).click();
    await krok(`pohyb-${nazev}`);
    await dialog.locator('input[inputmode="numeric"]').fill("99");
    await krok(`pohyb-${nazev}-99`);
    await zavri();
  }
  await detail.locator(".sk-akce__tl--prijem").click();
  await page.route("**/rest/v1/rpc/sklad_pohyb", (r) => {
    // Stejný stav vrátí i příští načtení skladu, ať výsledek nezávisí na tom, kdy přijde.
    data.inventory_stock.find((x) => x.product_id === id(21) && x.warehouse_id === id(11))!.quantity = 3;
    return r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: JSON.stringify([{ product_id: id(21), warehouse_id: id(11), quantity: 3 }]) });
  });
  await dialog.locator('button[type="submit"]').click();
  await krok("prijato");
  await bezHlasek();
  await detail.locator(".sk-paticka button").first().click();
  await krok("upravit");
  await dialog.locator("input").nth(2).fill("iPhone");
  await krok("upravit-modely");
  await zavri();
  await detail.locator(".sk-paticka button").last().click();
  await krok("smazat");
  await zavri();
  await zavriDetail();

  // Příjem zboží skenem.
  await zkus('[data-tour="inventory-restock"]');
  await krok("sken");
  const sken = page.locator('[data-tour="inventory-restock-sken"]');
  for (const [text, nazev] of [["Displej", "vic"], ["8591111111112", "neznamy"], ["8590000000017", "pridano"]] as const) {
    await sken.locator("input").fill(text);
    await sken.locator("input").press("Enter");
    await krok(`sken-${nazev}`);
  }
  await dialog.locator("button").last().click();
  await krok("sken-prijato");
  await bezHlasek();

  // Nový díl a nový dodavatel z formuláře.
  await zkus('[data-tour="inventory-novy"]');
  await krok("novy");
  const form = page.locator('[data-tour="inventory-novy-formular"]');
  const dodavatele = form.locator("select").filter({ has: page.locator(`option[value="${id(17)}"]`) });
  await dodavatele.selectOption({ index: (await dodavatele.locator("option").count()) - 1 });
  await krok("novy-dodavatel");
  await dialog.locator("form button").first().click();
  await form.locator('input:not([type="checkbox"])').first().fill("Nový kus");
  await page.locator('[data-tour="inventory-pridat-produkt"]').click();
  await krok("novy-nula");
  await dialog.locator("button").last().click();
  await krok("novy-pridan");
  await bezHlasek();

  // Správa skladu.
  const sprava = page.locator('[data-tour="inventory-main"] > div > button[aria-expanded]').last();
  await sprava.click();
  await krok("sprava");
  const karta = sprava.locator("xpath=..");
  await karta.locator("input").first().fill("Zadní regál");
  await karta.locator("input").first().press("Enter");
  await krok("sprava-novy-sklad");
  await bezHlasek();
  await karta.locator("button.ui-btn--danger:enabled").first().click();
  await krok("sprava-smazat-sklad");
  await zavri();
  await karta.locator(`button[aria-label="Smazat kategorii"], button[aria-label="Delete category"]`).filter({ visible: true }).first().click();
  await krok("sprava-smazat-kategorii");
  await zavri();

  // Import.
  if (telefon) await page.locator(".sk-hledani button[aria-expanded]").click();
  await zkus('[data-tour="inventory-import"]');
  await krok("import");
  await page.locator('input[type="file"][accept=".txt"]').setInputFiles({ name: "dily.txt", mimeType: "text/plain", buffer: Buffer.from(TXT) });
  await krok("import-nahled");
  await page.locator('input[type="file"][accept=".txt"]').locator("xpath=ancestor::div[2]").locator("button").last().click();
  await krok("import-hotovo");
});

prohlidka("sklad-objednavky", { data: priprav, prevedeno: STRANKA, vlastni: VLASTNI, nejmene: 14 }, async ({ page, krok, prejdi }) => {
  const dialog = page.locator(DIALOG).filter({ visible: true }).last();
  const zavri = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(200); };
  await page.route("**/rest/v1/rpc/inventory_next_po_number", (r) => r.fulfill({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: '"OBJ-2026-0099"' }));
  await prejdi("inventory");
  await page.locator("[data-dil]").first().waitFor({ timeout: 30_000 });
  const zalozka = page.locator('[data-tour="inventory-zalozka-objednavky"]');
  await zalozka.click();
  await page.locator('[data-tour="objednavka-prvni"]').waitFor();
  await krok("objednavky");
  const filtry = page.locator('[data-tour="objednavka-prvni"]').locator("xpath=../..").locator(".ui-segmented button, [role='radio'], [role='tab']");
  for (let i = 1; i < await filtry.count(); i++) {
    await filtry.nth(i).click();
    await krok(`filtr-${i}`);
    await page.locator('[data-tour="objednavka-prvni"]').click();
    await krok(`objednavka-${i}`);
    if (i === 1) {
      const hledat = dialog.locator("textarea").locator("xpath=preceding::input[1]");
      await hledat.fill("qqq");
      await krok("objednavka-nic");
      await hledat.fill("Kryt");
      await krok("objednavka-hledat");
      await hledat.fill("");
    }
    // Poslední tlačítko posouvá stav, první ho ruší; obojí se napřed ptá.
    const akce = dialog.locator('[data-tour="objednavka-akce"] button');
    if (i <= 2) { await akce.first().click(); await krok(`objednavka-${i}-zrusit`); await zavri(); }
    if (i === 2) { await akce.last().click(); await krok("objednavka-prijmout"); await zavri(); }
    if (await page.locator('[data-tour="objednavka-akce"]').count()) await zavri();
  }
  await page.locator('[data-tour="inventory-navrhnout"]').click();
  await krok("navrzeno");

  await zalozka.locator("xpath=following-sibling::*[1]").click();
  await krok("dodavatele");
  const main = page.locator('[data-tour="inventory-main"]');
  await main.locator(".ui-card button").first().click();
  await krok("dodavatel-novy");
  await main.locator(".ui-card form button").first().click();
  const radky = main.locator(".ui-card button.ui-btn--danger");
  await radky.first().click();
  await krok("dodavatel-nejde-smazat");
  await zavri();
  await radky.first().locator("xpath=preceding-sibling::button[1]").click();
  await krok("dodavatel-upravit");
});

prohlidka("sklad-inventura", { data: priprav, prevedeno: STRANKA, vlastni: VLASTNI, nejmene: 9 }, async ({ page, krok, prejdi }) => {
  const dialog = page.locator(DIALOG).filter({ visible: true }).last();
  const zavri = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(200); };
  await prejdi("inventory");
  await page.locator("[data-dil]").first().waitFor({ timeout: 30_000 });
  await page.locator('[data-tour="inventory-inventura"]').click();
  await page.locator('[data-tour="inventura-prvni-rozdelana"]').waitFor();
  await krok("prehled");
  await page.locator('[data-tour="inventura-prvni-rozdelana"]').click();
  await page.locator('[data-tour="inventura-polozky"]').waitFor();
  await krok("pocitani");
  const ctecka = page.locator('[data-tour="inventura-ctecka"]');
  await ctecka.fill("qqq");
  await ctecka.press("Enter");
  await krok("neznamy-kod");
  const pole = page.locator('[data-tour="inventura-polozky"] input');
  await pole.last().fill("x");
  await pole.last().press("Enter");
  await krok("spatny-pocet");
  await pole.last().press("Escape");
  const hledat = ctecka.locator("xpath=ancestor::form/preceding-sibling::div").locator("input");
  await hledat.fill("lepidlo");
  await krok("pridat");
  await hledat.fill("");
  await page.locator('[data-tour="inventura-uzavrit"]').click();
  await krok("uzavrit");
  await dialog.locator('input[type="checkbox"]').check();
  await krok("uzavrit-beze-zmeny");
  await zavri();
  await page.locator('[data-tour="inventura-uzavrit"]').locator("xpath=preceding-sibling::button[1]").click();
  await krok("zrusit");
  await zavri();
  await page.locator('[data-tour="inventura-uzavrit"]').locator("xpath=preceding-sibling::button").first().click();
  await page.waitForTimeout(200);
  await page.locator('[data-tour="inventura-historie"] button').first().click();
  await krok("protokol");
});

/** Prázdný sklad má vlastní nabídky a vysvětlení. */
prohlidka("sklad-prazdny", { data: zakladniData, prevedeno: STRANKA, nejmene: 5 }, async ({ page, krok, zkus, prejdi }) => {
  await prejdi("inventory");
  await page.locator('[data-tour="inventory-main"]').waitFor({ timeout: 30_000 });
  await krok("dily");
  if (await zkus('[data-tour="inventory-restock"]')) { await krok("sken"); await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
  const zalozka = page.locator('[data-tour="inventory-zalozka-objednavky"]');
  await zalozka.click();
  await krok("objednavky");
  await zalozka.locator("xpath=following-sibling::*[1]").click();
  await krok("dodavatele");
  await page.locator('[data-tour="inventory-inventura"]').click();
  await krok("inventura");
});
