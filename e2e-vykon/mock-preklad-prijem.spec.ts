import { SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { DRUHY_SOUHLASU, zneniSouhlasu } from "../supabase/functions/_shared/smsSouhlas";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad příjmu: okno Nová zakázka se všemi sekcemi, výběry, chybami a hláškami (docs/PREKLAD.md). Znění souhlasů zůstává česky – ukládá se do evidence. */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const FIRMA = "77777777-0000-4000-8000-000000000001";
const kdy = "2025-01-01T00:00:00Z";
const IMEI = "356789012345672";
const OPRAVY = ["Výměna displeje iPhone", "Výměna baterie iPhone", "Servisní čištění", "Výměna konektoru", "Výměna zadního skla", "Oprava kamery", "Oprava sluchátka", "Oprava tlačítek", "Záchrana dat", "Oprava desky"];

function priprav(): Tabulky {
  const data = zakladniData();
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, created_at: "2025-02-01T00:00:00Z" });
  data.firmy = [{ id: FIRMA, service_id: SERVIS, nazev: "Vzorová dílna", kod: "VD", ico: "", dic: "", platce_dph: false, archivovana: false, poradi: 1, platna_od: null, created_at: kdy }];
  data.firmy_prirazeni = [{ service_id: SERVIS, zapnuto: true, platne_od: "2026-01-01", vychozi_firma_id: FIRMA }];
  data.device_brands = [{ id: "z1", service_id: SERVIS, name: "Apple", created_at: kdy }];
  data.device_categories = [{ id: "k1", service_id: SERVIS, brand_id: "z1", name: "iPhone", created_at: kdy, order_index: 0 }];
  data.device_models = [0, 1].map((i) => ({ id: `m${i}`, service_id: SERVIS, category_id: "k1", name: `iPhone 1${3 + i}`, created_at: kdy, order_index: i }));
  data.repairs = OPRAVY.map((name, i) => ({ id: `o${i}`, service_id: SERVIS, name, price: 990 + i * 500, estimated_time: 30, details: "", costs: 100, model_ids: ["m0", "m1"], product_ids: [], created_at: kdy, order_index: i }));
  data.tickets[0].loaner = { katalogId: "n2", nazev: "Pixel 6a", pujceno: "2026-12-01" };
  Object.assign(data.tickets[1], { device_serial: IMEI, created_at: den(-20, 9) });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: {
    onboarding_hidden: true,
    souhlasyPriPrijmuZaskrtnute: true, souhlasRecenzePriPrijmuPredem: true,
    prednastavene_slevy: [{ id: "s1", typ: "percentage", hodnota: 10, nazev: "Stálý zákazník" }, { id: "s2", typ: "amount", hodnota: 200 }],
    odmeny: { pravidla: [{ id: "p1", nazev: "Čištění", hledat: "servisní čištění", typ: "castka", hodnota: 100, komu: "pridal", aktivni: true }] },
    nahradniZarizeni: [{ id: "n1", nazev: "iPhone SE", seriove: "SN12345", prislusenstvi: "nabíječka", kauce: 1000 }, { id: "n2", nazev: "Pixel 6a", branchId: BRNO }],
    typyZarizeni: [
      { id: "telefon", nazev: "Telefon", pole: [] },
      { id: "kolo", nazev: "Elektrokolo", serioveCislo: "Číslo rámu", skrytImei: true, skrytHeslo: true, pole: [
        { id: "kapacita", nazev: "Kapacita baterie", typ: "cislo", jednotka: "Wh", povinne: true },
        { id: "klic", nazev: "Klíč předán", typ: "ano_ne" },
        { id: "barva", nazev: "Barva", typ: "vyber", moznosti: ["černá", "bílá"] },
        { id: "kod", nazev: "Kód zámku", typ: "text", citlive: true },
      ] },
    ],
  } }];
  for (const c of data.customers) c.phone_norm = String(c.phone).replace(/\s/g, "");
  data.profiles[0].user_id = UZIVATEL;
  return data;
}

prohlidka("prijem", { data: priprav, prevedeno: ".zk-prijem,[role=listbox]", nejmene: 24, vlastni: ["Leštění", ...DRUHY_SOUHLASU.map((d) => zneniSouhlasu(d, "Výkonnostní servis"))] }, async ({ page, data, krok, zkus }) => {
  const panel = page.locator(".zk-prijem");
  const vice = page.locator("#new-order-device-more-0");
  const json = { "content-type": "application/json", "access-control-allow-origin": "*" };
  await page.route("**/rest/v1/rpc/sms_souhlasy_stav", (r) => r.fulfill({ status: 200, headers: json, body: JSON.stringify({ aktualni: { servisni: { udelen: true, at: den(-30, 9) } } }) }));
  await page.route("**/rest/v1/rpc/navrh_terminu_vzorky", (r) => r.fulfill({ status: 200, headers: json, body: JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ prijato: den(-30 - i, 9), hotovo: den(-28 - i, 9), typ: null, model: "Apple iPhone 13", oprava_nazvy: ["Oprava desky"], oprava_id: [], pozadavek: null }))) }));

  await page.locator('[data-tour="orders-new-btn"]').click();
  await page.waitForTimeout(600);
  await krok("prazdne");
  // Chyby: bez zařízení a s nesmyslnými údaji zákazníka.
  await panel.locator('[data-tour="nova-vytvorit"]').click({ force: true });
  await krok("chybi-zarizeni");
  if (!(await panel.locator("#new-order-email").count())) await panel.locator(".prijem-rozbalit").first().click();
  await panel.locator("#new-order-phone").fill("12");
  await panel.locator("#new-order-email").fill("spatne");
  await panel.locator("#new-order-ico").fill("12");
  await panel.locator("#new-order-zip").fill("1");
  await panel.locator("#new-order-zip").press("Tab");
  await krok("chyby-zakaznika");
  const zarizeni = panel.locator('[data-tour="nova-zarizeni"] input[type="text"]').first();
  await zarizeni.fill("iPhone");
  await krok("naseptavac-zarizeni");
  await page.locator('[role="listbox"]').filter({ visible: true }).locator("button").first().click();
  for (const [id, h] of [["phone", "+420777123456"], ["email", ""], ["zip", ""], ["ico", ""]]) {
    await krok(`duvod-${id}`);
    await panel.locator(`#new-order-${id}`).fill(h);
  }

  // Zákazník: našeptávač, nalezený podle telefonu, vybraný.
  const z = data.customers.find((c) => c.phone && c.name)!;
  await panel.locator("#new-order-name").fill(String(z.name).slice(0, 4));
  await page.waitForTimeout(500);
  await krok("naseptavac-zakaznika");
  await page.keyboard.press("Escape");
  await panel.locator("#new-order-name").fill("");
  await panel.locator("#new-order-phone").fill(String(z.phone));
  await page.waitForTimeout(600);
  await krok("nalezeny-zakaznik");
  await zkus('[data-tour="nova-sms-souhlasy-vse"]');
  await krok("souhlasy-vse");
  await panel.locator("#new-order-name").fill(String(z.name).slice(0, 4));
  await page.waitForTimeout(500);
  await zkus('[role="listbox"] [role="option"]');
  await krok("vybrany-zakaznik");

  // Opravy, odměna, sleva, termín.
  const oprava = panel.locator('[data-tour="nova-pozadovana-oprava"]');
  await oprava.locator("button[aria-pressed]").nth(0).click();
  await krok("jedna-oprava");
  await oprava.locator("button[aria-pressed]").nth(1).click();
  await oprava.locator("div:has(> button[aria-pressed]) > button:not([aria-pressed])").first().click();
  await oprava.locator("button", { hasText: "Servisní čištění" }).click();
  await krok("opravy-nabidnuto");
  await oprava.locator('input[type="checkbox"]').first().check();
  await oprava.locator("input").nth(0).fill("Leštění");
  await oprava.locator("input").nth(1).fill("300");
  await oprava.locator("input").nth(1).press("Enter");
  for (const i of [3, 4]) await oprava.locator("button[aria-pressed]").nth(i).click();
  await krok("opravy-mimo-cenik");
  await oprava.locator(".sleva-volba").first().click();
  await krok("sleva");
  await oprava.locator(".sleva-volba").last().click();
  await krok("sleva-vlastni");
  await zkus('[data-testid="navrh-terminu-0"] button');
  await krok("termin");

  // Záruka a další údaje zařízení.
  await panel.locator('[data-tour="nova-zarizeni"] label input[type="checkbox"]').last().check();
  await panel.locator('[data-tour="nova-vytvorit"]').click({ force: true });
  await krok("zaruka-bez-dokladu");
  if (!(await vice.count())) await panel.locator(".prijem-rozbalit").nth(1).click();
  for (const [jak, sn] of [["kratke", "35678901234567"], ["preklep", "356789012345678"], ["platne", IMEI], ["apple", "F2LX3ABCD123"]]) {
    await vice.locator("input").first().fill(sn);
    await krok(`imei-${jak}`);
  }
  await vice.locator("button").filter({ visible: true }).first().click();
  await krok("zpusob-prevzeti");
  await page.locator('[role="listbox"]').filter({ visible: true }).locator("button").last().click();
  await krok("zpusob-prevzeti-vybrany");

  // Typ s vlastními poli.
  await panel.locator('[role="radio"]').nth(1).click();
  await krok("typ-pole");
  await panel.locator('[role="radio"]').nth(1).click();

  // Druhé zařízení, náhradní zařízení, fotky.
  await panel.locator('[data-tour="nova-zarizeni"] > button').click();
  await krok("druhe-zarizeni");
  await panel.locator('[data-tour="nova-zarizeni"] > div button[aria-expanded]').first().click();
  await krok("druhe-zarizeni-sbalene");
  const nahradni = panel.locator('div:has(> [data-tour="nova-dalsi-udaje"])').locator("xpath=preceding-sibling::div[1]");
  await nahradni.locator("button").click();
  await krok("nahradni-formular");
  await nahradni.locator("select").selectOption("n1");
  await nahradni.locator("button").last().click();
  await krok("nahradni-pridano");
  if (!(await panel.locator("#new-order-more").count())) await panel.locator('[data-tour="nova-dalsi-udaje"]').click();
  await panel.locator('#new-order-more input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await krok("fotky");
  if (await zkus("#new-order-more button.ui-btn, #new-order-more > div > div:last-child > button")) await krok("fotky-qr");
  await page.locator(".zk-prijem select").first().selectOption(BRNO);
  await krok("pobocka");
  // Sbalené sekce ukazují, co v nich je.
  for (const i of [1, 0]) await panel.locator(".prijem-rozbalit").nth(i).click();
  await panel.locator('[data-tour="nova-dalsi-udaje"]').click();
  await krok("sbaleno");
  // Zrušit: zahodí rozepsanou zakázku.
  await panel.locator('[data-tour="nova-vytvorit"]').locator("xpath=preceding-sibling::button[1]").click();
  await krok("zruseno");
});
