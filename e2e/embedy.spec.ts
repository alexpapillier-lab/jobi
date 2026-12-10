import { expect, test, type Page } from "@playwright/test";
import { cenikSkript, formularSkript } from "../supabase/functions/_shared/embedy";

/**
 * Widgety na web servisu (ceník /v1/embed.js a formulář /v1/order-form.js)
 * na cizí stránce: výběr typ → model → opravy, hledání, napojení „Objednat“
 * → předvyplněný formulář, kontrola polí, odeslání, světlý/tmavý web.
 *
 * Běží bez přihlášení a bez databáze: stránka je statická, API se podvrhne
 * přes page.route. Data z ceníku přes public-catalog hlídá cenik.spec.ts,
 * zápis objednávky formulářem objednavky.test.ts a izolace edge funkcí.
 */
const API = "https://embed-test.invalid/functions/v1";
const URL_KATALOG = `${API}/public-catalog`;
const URL_FORMULAR = `${API}/public-order-form`;

const APPLE = "00000000-0000-4000-8000-0000000000a1";
const DYSON = "00000000-0000-4000-8000-0000000000a2";
const IPHONE = "00000000-0000-4000-8000-0000000000c1";
const VYSAVACE = "00000000-0000-4000-8000-0000000000c2";
const M13 = "00000000-0000-4000-8000-00000000d013";
const M14 = "00000000-0000-4000-8000-00000000d014";
const V11 = "00000000-0000-4000-8000-00000000d0b1";
const BATERIE = "00000000-0000-4000-8000-00000000e001";
const DISPLEJ = "00000000-0000-4000-8000-00000000e002";
const MOTOR = "00000000-0000-4000-8000-00000000e003";
const oprava = (id: string, name: string, price: number, model_ids: string[], extra: Record<string, unknown> = {}) => ({
  id, name, price, price_incl_vat: price, price_excl_vat: price, estimated_time: 60, estimated_time_label: "1 hodina",
  details: "", model_ids, model_order: {}, ...extra,
});
const KATALOG = {
  service: { name: "Testovací servis", slug: "test" },
  vat: { payer: true, rate: 21, prices_include_vat: true },
  brands: [{ id: APPLE, name: "Apple" }, { id: DYSON, name: "Dyson" }],
  categories: [{ id: IPHONE, brand_id: APPLE, name: "iPhone" }, { id: VYSAVACE, brand_id: DYSON, name: "Vysavače" }],
  // Hledání se ukáže až od 7 modelů – menší ceník ho nepotřebuje.
  models: [
    ...["11", "12", "15", "16"].map((c, i) => ({ id: `00000000-0000-4000-8000-00000000f00${i}`, category_id: IPHONE, name: `iPhone ${c}` })),
    { id: M13, category_id: IPHONE, name: "iPhone 13" }, { id: M14, category_id: IPHONE, name: "iPhone 14" }, { id: V11, category_id: VYSAVACE, name: "V11" },
  ],
  repairs: [
    oprava(BATERIE, "Výměna baterie", 1290, [M13, M14, ...[0, 1, 2, 3].map((i) => `00000000-0000-4000-8000-00000000f00${i}`)], { details: "Originální kvalita. ".repeat(12) }),
    oprava(DISPLEJ, "Výměna displeje", 2490, [M13]),
    oprava(MOTOR, "Výměna motoru", 1990, [V11]),
  ],
};

type Odeslano = Record<string, unknown>;

async function stranka(page: Page, o: { tmavy?: boolean; cenik?: boolean; formular?: boolean; atributyCeniku?: string; hash?: string } = {}) {
  const odeslane: Odeslano[] = [];
  await page.route(`${URL_KATALOG}?**`, (r) => r.fulfill({ json: KATALOG }));
  await page.route(`${URL_FORMULAR}**`, async (r) => {
    if (r.request().method() === "POST") {
      odeslane.push(r.request().postDataJSON() as Odeslano);
      return r.fulfill({ status: 201, json: { ok: true, number: "JOBI-261209-TEST22" } });
    }
    return r.fulfill({ json: { service: "Testovací servis", uvod: "Úvod formuláře", podminky: "https://example.com/podminky", akcent: "#e11d48" } });
  });
  // Statická stránka „webu servisu“ se schválně nepřátelskými styly.
  await page.route("https://web-servisu.invalid/**", (r) => r.fulfill({
    contentType: "text/html",
    body: `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><style>
      body{margin:0;padding:20px;font-family:Georgia,serif;${o.tmavy ? "background:#111418;color:#eee" : "background:#fff;color:#222"}}
      button{text-transform:uppercase;letter-spacing:.2em} input,select,textarea{border:0;background:#ddd} div{line-height:3}
    </style></head><body>
      ${o.cenik !== false ? `<div id="jobi-cenik" ${o.atributyCeniku ?? ""}></div>` : ""}
      ${o.formular !== false ? '<div id="jobi-objednavka"></div>' : ""}
    </body></html>`,
  }));
  await page.goto("about:blank");
  await page.goto(`https://web-servisu.invalid/${o.hash ?? ""}`);
  if (o.cenik !== false) await page.addScriptTag({ content: cenikSkript("test", URL_KATALOG) });
  if (o.formular !== false) await page.addScriptTag({ content: formularSkript("test", URL_FORMULAR, URL_KATALOG) });
  return odeslane;
}

test.describe("Widgety na web servisu", () => {
  test("ceník: typ → model → opravy, hledání, objednat předvyplní formulář", async ({ page }) => {
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(e.message));
    await stranka(page);
    const cenik = page.locator("#jobi-cenik");

    await expect(cenik.getByRole("heading", { name: "Co potřebujete opravit?" })).toBeVisible();
    // Víc značek → skupiny podle značky
    await expect(cenik.getByText("Apple", { exact: true })).toBeVisible();
    await cenik.getByRole("button", { name: /^iPhone/ }).click();
    await cenik.getByRole("button", { name: /^iPhone 13 od 1 290 Kč/ }).click();
    await expect(cenik.getByRole("heading", { name: "iPhone 13" })).toBeVisible();
    await expect(cenik.getByRole("listitem")).toHaveCount(2);
    await expect(cenik.getByText("2 490 Kč")).toBeVisible();
    await expect(cenik.getByText("Ceny jsou uvedené včetně 21 % DPH.", { exact: false })).toBeVisible();
    // Styly webu (VELKÁ písmena u tlačítek) se do widgetu nepropíšou.
    await expect(cenik.getByRole("button", { name: "Zobrazit víc" })).toHaveCSS("text-transform", "none");

    // Drobečková navigace zpět a hledání bez diakritiky
    await cenik.getByRole("button", { name: "Ceník" }).click();
    await cenik.getByRole("searchbox").fill("vysavace v11");
    await expect(cenik.getByRole("button", { name: /V11/ })).toBeVisible();
    await cenik.getByRole("searchbox").fill("iphone 14");
    await cenik.getByRole("button", { name: /iPhone 14/ }).click();
    await expect(cenik.getByRole("button", { name: /iPhone 13/ })).toHaveCount(0);

    await cenik.getByRole("button", { name: "Objednat: Výměna baterie, iPhone 14" }).click();
    const form = page.locator("#jobi-objednavka");
    await expect(form.getByLabel("Typ zařízení")).toHaveValue(IPHONE);
    await expect(form.getByLabel("Model")).toHaveValue(M14);
    await expect(form.getByRole("radio", { name: /Výměna baterie/ })).toBeChecked();
    await expect(form.getByText("iPhone 14 · Výměna baterie")).toBeVisible();
    expect(chyby).toEqual([]);
  });

  test("formulář: chyby u polí, adresa jen při zaslání, odeslání s modelem a opravou", async ({ page }) => {
    const odeslane = await stranka(page, { cenik: false });
    const form = page.locator("#jobi-objednavka");
    await expect(form.getByText("Úvod formuláře")).toBeVisible();
    // Oprava a adresa jsou opravdu skryté (dřív je přebíjelo display:grid).
    await expect(form.getByText("Po výběru modelu uvidíte opravy s cenou.")).toBeVisible();
    await expect(form.getByLabel("Ulice a číslo")).toBeHidden();
    await expect(form.getByLabel("Model")).toBeHidden();

    await form.getByRole("button", { name: "Odeslat objednávku" }).click();
    await expect(form.getByText("Vyberte typ zařízení", { exact: false })).toBeVisible();
    await expect(form.getByText("Vyplňte jméno.")).toBeVisible();
    await expect(form.getByText("Bez souhlasu s podmínkami objednávku odeslat nejde.")).toBeVisible();
    await expect(form.getByLabel("Typ zařízení")).toBeFocused();
    expect(odeslane).toHaveLength(0);

    await form.getByLabel("Typ zařízení").selectOption(IPHONE);
    await form.getByLabel("Model").selectOption(M13);
    await form.getByRole("radio", { name: /Výměna displeje/ }).check();
    await form.getByLabel("Jméno a příjmení").fill("Jana Testová");
    await form.getByLabel("Telefon").fill("777 123 456");
    await form.getByText("Pošlu přepravcem").click();
    await expect(form.getByLabel("Ulice a číslo")).toBeVisible();
    await form.getByRole("button", { name: "Odeslat objednávku" }).click();
    await expect(form.getByText("Vyplňte ulici a číslo.")).toBeVisible();
    await form.getByLabel("Ulice a číslo").fill("Testovací 1");
    await form.getByLabel("Město").fill("Praha");
    await form.getByRole("checkbox", { name: /Souhlasím se zakázkovým listem/ }).check();
    // Barva tlačítek z nastavení servisu
    await expect(form.getByRole("button", { name: "Odeslat objednávku" })).toHaveCSS("background-color", "rgb(225, 29, 72)");
    await form.getByRole("button", { name: "Odeslat objednávku" }).click();

    await expect(form.getByRole("status")).toContainText("JOBI-261209-TEST22");
    expect(odeslane).toHaveLength(1);
    expect(odeslane[0]).toMatchObject({
      service: "test", name: "Jana Testová", phone: "777 123 456", device: "iPhone 13",
      model_id: M13, repair_id: DISPLEJ, issue: "Výměna displeje", handoff: "postou", street: "Testovací 1", city: "Praha",
      consent: true, web: "", sms_consent: {},
    });
  });

  test("formulář: vlastní zařízení mimo ceník", async ({ page }) => {
    const odeslane = await stranka(page, { cenik: false });
    const form = page.locator("#jobi-objednavka");
    await form.getByLabel("Typ zařízení").selectOption({ label: "Něco jiného" });
    await form.getByLabel("Napište zařízení").fill("Notebook Lenovo T14");
    await form.getByLabel("Popis závady").fill("Nejde zapnout");
    await form.getByLabel("Jméno a příjmení").fill("Jan Test");
    await form.getByLabel("Telefon").fill("+420777123456");
    await form.getByRole("checkbox", { name: /Souhlasím se zakázkovým listem/ }).check();
    await form.getByRole("button", { name: "Odeslat objednávku" }).click();
    await expect(form.getByRole("status")).toBeVisible();
    expect(odeslane[0]).toMatchObject({ device: "Notebook Lenovo T14", model_id: "", repair_id: "", issue: "Nejde zapnout", handoff: "osobne" });
  });

  test("ceník s formulářem na jiné stránce: odkaz s #jobi-objednat předvyplní formulář", async ({ page }) => {
    await stranka(page, { formular: false, atributyCeniku: 'data-formular="/objednavka"' });
    const cenik = page.locator("#jobi-cenik");
    await cenik.getByRole("button", { name: /^iPhone/ }).click();
    await cenik.getByRole("button", { name: /^iPhone 13/ }).click();
    await cenik.getByRole("button", { name: "Objednat: Výměna displeje, iPhone 13" }).click();
    await expect(page).toHaveURL(`https://web-servisu.invalid/objednavka#jobi-objednat=${M13},${DISPLEJ}`);

    await stranka(page, { cenik: false, hash: `objednavka#jobi-objednat=${M13},${DISPLEJ}` });
    const form = page.locator("#jobi-objednavka");
    await expect(form.getByLabel("Model")).toHaveValue(M13);
    await expect(form.getByRole("radio", { name: /Výměna displeje/ })).toBeChecked();
  });

  test("světlý a tmavý web podle barev stránky, ne podle systému", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await stranka(page);
    await expect(page.locator(".jobi-c")).not.toHaveClass(/jobi-c--tmavy/);
    await expect(page.locator(".jobi-o")).not.toHaveClass(/jobi-o--tmavy/);
    await expect(page.locator(".jobi-o")).toHaveCSS("font-family", /system-ui/);

    await page.emulateMedia({ colorScheme: "light" });
    await stranka(page, { tmavy: true });
    await expect(page.locator(".jobi-c")).toHaveClass(/jobi-c--tmavy/);
    await expect(page.locator(".jobi-o")).toHaveClass(/jobi-o--tmavy/);
  });

  test("nedostupný ceník a formulář: srozumitelná hláška, žádná chyba skriptu", async ({ page }) => {
    const chyby: string[] = [];
    page.on("pageerror", (e) => chyby.push(e.message));
    await page.route(`${API}/**`, (r) => r.fulfill({ status: 404, json: { error: "Není k dispozici" } }));
    await page.route("https://web-servisu.invalid/**", (r) => r.fulfill({ contentType: "text/html", body: '<div id="jobi-cenik"></div><div id="jobi-objednavka"></div>' }));
    await page.goto("https://web-servisu.invalid/");
    await page.addScriptTag({ content: cenikSkript("neni", URL_KATALOG) });
    await page.addScriptTag({ content: formularSkript("neni", URL_FORMULAR, URL_KATALOG) });
    await expect(page.getByText("Ceník teď není k dispozici.")).toBeVisible();
    await expect(page.getByText("Objednávka opravy teď online není dostupná. Zavolejte nám prosím.")).toBeVisible();
    expect(chyby).toEqual([]);
  });
});
