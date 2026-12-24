import { vytvorXlsx } from "../src/lib/xlsx";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad stránky Zařízení a opravy: strom, opravy, formulář, import a export (docs/PREKLAD.md). */
const id = (n: number) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const oprava = (n: number, name: string, modely: number[], dalsi: Record<string, unknown> = {}) => ({
  id: id(n), service_id: SERVIS, name, price: 1490, estimated_time: 45, details: "", costs: null, model_ids: modely.map(id), product_ids: [],
  created_at: den(-20, 8), public_visible: true, public_hidden_model_ids: [], warranty_months: null, model_order: {}, order_index: n, ...dalsi,
});

function priprav(): Tabulky {
  const data = zakladniData();
  const spolecne = (n: number) => ({ id: id(n), service_id: SERVIS, created_at: den(-30, 8, n % 60), public_visible: true, order_index: n });
  data.service_entitlements.push({ service_id: SERVIS, module: "api_catalog", active: true, valid_until: null, quota: null });
  data.device_brands = [{ ...spolecne(1), name: "Apple" }, { ...spolecne(2), name: "Samsung", public_visible: false }, { ...spolecne(3), name: "Nokia" }];
  data.device_categories = [
    { ...spolecne(11), brand_id: id(1), name: "iPhone" }, { ...spolecne(12), brand_id: id(1), name: "iPad", public_visible: false },
    { ...spolecne(13), brand_id: id(2), name: "Galaxy" },
  ];
  data.device_models = [
    ...["iPhone 12", "iPhone 13", "iPhone 14", "iPhone 15", "iPhone 16", "iPhone 17"].map((name, i) => ({ ...spolecne(21 + i), category_id: id(11), name })),
    { ...spolecne(31), category_id: id(12), name: "iPad Air" }, { ...spolecne(32), category_id: id(13), name: "Galaxy S23" },
  ];
  data.repairs = [
    oprava(41, "Výměna displeje", [21, 22, 23, 24, 25, 26], { price: 3490, costs: 1200, warranty_months: 12, details: "Včetně kalibrace", product_ids: [id(61)] }),
    oprava(42, "Výměna baterie", [22], { estimated_time: 90, warranty_months: 0, public_visible: false }),
    oprava(43, "Čištění konektoru", [22, 23, 24, 25], { estimated_time: 120, public_hidden_model_ids: [id(22)] }),
    oprava(44, "Oprava skla", [31], { price: 0, estimated_time: 0 }),
    oprava(45, "Oprava krytu", [21, 22], { public_hidden_model_ids: [id(21), id(22)] }),
  ];
  data.inventory_warehouses = [{ id: id(71), service_id: SERVIS, name: "Prodejna", is_default: true, public_visible: true, branch_id: null, created_at: den(-30, 8), order_index: 0 }];
  data.inventory_products = [
    { id: id(61), service_id: SERVIS, name: "Displej A", sku: "DA-1", model_ids: [id(22)], stock: 3, price: 900, created_at: den(-20, 8), order_index: 0 },
    { id: id(62), service_id: SERVIS, name: "Displej B", sku: null, model_ids: [id(32)], stock: 0, price: 500, created_at: den(-20, 9), order_index: 1 },
  ];
  return data;
}

const TXT = `ZNAČKA: Apple
KATEGORIE: iPhone
MODEL: iPhone 13
OPRAVA: Výměna baterie
CENA: 1200
ČAS: 45
NÁKLADY: 800
---
MODEL: iPhone 18
OPRAVA: Výměna mikrofonu
CENA: 900
ČAS: 30
---`;
const HLAVICKA = ["ID opravy", "Značka", "Kategorie", "Modely", "Oprava", "Cena (Kč)", "Náklady (Kč)", "Marže (Kč)", "Čas (min)", "Záruka (měs.)", "Popis", "V API"];
const sesit = (hlavicka: string[], radky: (string | number | null)[][]) => ({
  name: "cenik.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  buffer: Buffer.from(vytvorXlsx({ nazev: "Cenik", hlavicka, sirky: hlavicka.map(() => 12), radky })),
});

const STRANKA = '[data-tour="devices-main"],[data-zarizeni-import],[role="dialog"]:not([aria-hidden="true"]):not([inert]),[role="alertdialog"],[data-hlasky]';

prohlidka("zarizeni", { data: priprav, prevedeno: STRANKA, vlastni: ["Výměna mikrofonu", "iPhone 18", "Nový název", "Jiný popis", "Výměna displeje 2", "Pevné tlačítko", "abc", "možná", "cenik.xlsx", "Huawei"], nejmene: 24 }, async ({ page, zarizeni, krok, zkus, prejdi }) => {
  const telefon = zarizeni === "telefon";
  const strom = async () => { if (telefon && !(await page.locator(".devtree").count())) { await page.locator('[data-tour="devices-main"] button[aria-haspopup="dialog"]').click(); await page.waitForTimeout(200); } };
  const zavriStrom = async () => { if (telefon && (await page.locator(".devtree").count())) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); } };
  const uzel = (n: string) => page.locator(".devtree-row", { hasText: n }).first();

  await prejdi("devices");
  await page.locator('[data-tour="devices-opravy"]').waitFor({ timeout: 30_000 });
  await krok("vse");
  await strom();
  await krok("strom");
  // Rozbalení po klávesách funguje stejně na počítači i v panelu telefonu.
  await uzel("Apple").locator(".devtree-chevron").click();
  await page.waitForTimeout(150);
  await uzel("iPhone").locator(".devtree-chevron").click();
  await uzel("Samsung").locator(".devtree-chevron").click();
  await page.waitForTimeout(150);
  await uzel("Galaxy").locator(".devtree-chevron").click();
  await krok("strom-rozbaleny");
  for (const [n, nazev] of [["Apple", "znacka"], ["iPad", "kategorie"], ["iPhone 13", "model"]] as const) {
    await uzel(n).hover();
    await uzel(n).locator(".devtree-actions button").last().click();
    await krok(`menu-${nazev}`);
    await uzel(n).locator(".devtree-actions button").last().click();
  }
  for (let i = 0; i < await page.locator(".devtree-add").count(); i++) {
    await page.locator(".devtree-add").nth(i).click();
    await krok(`pridat-${i}`);
    await page.keyboard.press("Escape");
    await strom();
  }
  await page.locator('[data-tour="devices-strom-hledat"]').fill("qqq");
  await krok("strom-nic");
  await page.locator('[data-tour="devices-strom-hledat"]').fill("");
  for (const [n, nazev] of [["Apple", "znacka"], ["iPad", "kategorie"], ["iPhone 13", "model"]] as const) {
    await strom();
    await uzel(n).hover();
    await uzel(n).locator(".devtree-actions button").nth(1).click();
    await krok(`smazat-${nazev}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }

  // Výběr: značka, skrytá kategorie, prázdná značka, model.
  for (const [n, nazev] of [["Apple", "znacka"], ["iPad", "kategorie"], ["Nokia", "prazdna"], ["Galaxy S23", "prazdny-model"], ["iPhone 13", "model"]] as const) {
    await strom();
    // Vlevo na název; uprostřed řádku je štítek API.
    await uzel(n).click({ position: { x: 75, y: 12 } });
    await page.waitForTimeout(150);
    await zavriStrom();
    await krok(`vyber-${nazev}`);
  }
  const opravy = page.locator('[data-tour="devices-opravy"]');
  await page.locator('[data-tour="devices-main"] input[type="search"]').last().fill("qqq");
  await krok("opravy-nic");
  await page.locator('[data-tour="devices-main"] input[type="search"]').last().fill("");

  await page.locator('[data-tour="devices-pridat-opravu"]').click();
  await krok("nova-oprava");
  const nova = page.locator('[data-tour="devices-nova-oprava"]');
  await nova.locator("input").first().fill("Galaxy");
  await krok("nova-modely");
  await nova.locator("input").first().fill("");
  await nova.locator("input").nth(6).fill("Displej");
  await krok("nova-produkty");
  await nova.locator("input").nth(6).fill("");
  await page.locator('[data-tour="devices-nova-oprava"] textarea').press("Escape");

  // Úprava a smazání: poslední dvě tlačítka v řádku opravy.
  const radek = opravy.locator('[draggable="true"]').first();
  await radek.locator("button").nth(-2).click();
  await krok("uprava");
  await opravy.locator('[role="listbox"], textarea').first().press("Escape");
  await opravy.locator('[draggable="true"]').last().locator("button").last().click();
  await krok("smazat-opravu");
  await page.locator('[role="dialog"], [role="alertdialog"]').filter({ visible: true }).last().locator("button").last().click();
  await krok("oprava-smazana");

  // Import z TXT a aktualizace z XLSX.
  await zkus('[data-tour="devices-import"]');
  await krok("import");
  await page.locator('input[type="file"][accept=".txt"]').setInputFiles({ name: "cenik.txt", mimeType: "text/plain", buffer: Buffer.from(TXT) });
  await krok("import-nahled");
  await page.locator('[data-tour="devices-aktualizace-xlsx"]').scrollIntoViewIfNeeded();
  const xlsx = page.locator('input[type="file"][accept^=".xlsx"]');
  await xlsx.setInputFiles({ name: "cenik.xlsx", mimeType: "application/zip", buffer: Buffer.from("abc") });
  await krok("xlsx-necitelny");
  await xlsx.setInputFiles(sesit(["Oprava"], [["x"]]));
  await krok("xlsx-bez-id");
  await xlsx.setInputFiles(sesit(HLAVICKA, [
    [id(41), "", "", "", "Výměna displeje 2", 3990, 1300, null, 60, 24, "Jiný popis", "ne"],
    [id(42), "", "", "", "", "abc", null, null, 1.5, -1, null, "možná"],
    [id(43), "", "", "", "", null, null, null, null, null, null, ""],
    ["neznama-1", "", "", "", "", 1, null, null, null, null, null, ""],
  ]));
  await krok("xlsx-nahled");
  await page.locator('[data-tour="devices-aktualizace-xlsx"] button').last().click();
  await krok("xlsx-pouzito");
  await zkus('[data-tour="devices-main"] [data-tour="devices-import"]');
});

/** Prázdný ceník má vlastní nabídku. */
prohlidka("zarizeni-prazdne", { data: zakladniData, prevedeno: STRANKA, nejmene: 1 }, async ({ page, krok, prejdi }) => {
  await prejdi("devices");
  await page.locator('[data-tour="devices-opravy"]').waitFor({ timeout: 30_000 });
  await krok("prazdny-cenik");
});
