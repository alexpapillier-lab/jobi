import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, vidZakazku, zalozZakazku } from "./pomocnici";

/**
 * Zásilky mezi pobočkami.
 *
 * PROČ TENHLE TEST EXISTUJE
 * Zásilka přehazuje místo zakázky mezi pobočkami přes RPC a realtime; když
 * se rozbije, zařízení se „ztratí“ – aplikace neví, na které pobočce je.
 * Test jde celou cestou krabice: zapnout modul, založit zásilku z hlavní
 * pobočky do Brna, přidat zakázku napsaným číslem (tak pracuje čtečka
 * čárových kódů), vyplnit dopravce, odeslat, přepnout se na Brno, kde ji
 * ukazuje dlaždice „jede k nám“, odškrtat číslem a převzít. Nakonec odkaz
 * z detailu zakázky otevře rovnou tuhle zásilku.
 *
 * Modul je v seedu vypnutý; test ho zapne a na konci zase vypne, ať ostatní
 * testy ve stejné části běží nad stejným servisem jako dřív.
 */
test.describe.configure({ mode: "serial" });

const BRNO = "Brno – E2E";
const stav: { kod?: string; zasilka?: string } = {};

const jdiNa = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);

async function prepniModul(page: Page, zapnout: boolean): Promise<void> {
  await jdiNa(page, { page: "settings", subsection: "orders_zasilky" });
  const prepinac = page.getByRole("checkbox", { name: "Zapnout zásilky mezi pobočkami" });
  await expect(prepinac).toBeEnabled({ timeout: 20_000 });
  if ((await prepinac.isChecked()) !== zapnout) await prepinac.click();
  await expect(prepinac).toBeChecked({ checked: zapnout });
  if (!zapnout) return;
  // Položka v navigaci přibude přes realtime změnu nastavení; když nedorazí, pomůže znovunačtení.
  const polozka = page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name: "Zásilky" });
  try {
    await expect(polozka).toBeVisible({ timeout: 10_000 });
  } catch {
    await page.reload();
    await expect(polozka).toBeVisible({ timeout: 45_000 });
  }
}

async function prepniPobocku(page: Page, nazev: string): Promise<void> {
  await page.getByRole("group", { name: "Přepnout pobočku" }).getByRole("button", { name: nazev, exact: true }).click();
}

async function otevriZasilky(page: Page): Promise<void> {
  // Položka se v navigaci objeví, až se načte nastavení servisu (modul zapnutý).
  const polozka = page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name: "Zásilky" });
  await expect(polozka).toBeVisible({ timeout: 30_000 });
  await jdiNa(page, { page: "zasilky" });
  await expect(page.getByRole("button", { name: "+ Nová zásilka" })).toBeVisible({ timeout: 20_000 });
}

test("odeslání: nová zásilka, zakázka číslem, dopravce a odeslat", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  // Zakázka dřív než modul: po zapnutí se ukáže oznámení o nových průvodcích.
  stav.kod = await zalozZakazku(page, { zakaznik: testovaciJmeno("Zasilka"), zarizeni: "iPhone (zásilky)", popis: "Zakázka pro zásilku" });
  await prepniModul(page, true);

  await otevriZasilky(page);
  await page.getByRole("button", { name: "+ Nová zásilka" }).click();
  const dialog = page.getByRole("dialog", { name: "Nová zásilka" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Na pobočku" }).selectOption({ label: BRNO });
  await dialog.getByRole("button", { name: "Založit zásilku" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // Otevřel se nový koncept; číslo zásilky z nadpisu detailu.
  const detail = page.locator('[data-tour="zasilky-detail"]');
  await expect(detail).toContainText(`→ ${BRNO}`, { timeout: 15_000 });
  stav.zasilka = ((await detail.innerText()).match(/Z-\d{4,}/) ?? [])[0];
  expect(stav.zasilka, "číslo zásilky v detailu").toBeTruthy();

  // Číslo zakázky malými písmeny a Enter – jako čtečka.
  const pole = detail.getByRole("textbox", { name: /Naskenujte nebo napište číslo zakázky/ });
  await pole.fill(stav.kod!.toLowerCase());
  await pole.press("Enter");
  await expect(detail.getByRole("status")).toContainText(`Přidáno: ${stav.kod}`, { timeout: 15_000 });
  await expect(detail.locator('[data-tour="zasilky-polozky"]')).toContainText(stav.kod!);

  // Dopravce z nabídky a sledovací číslo → odkaz na sledování u dopravce.
  await detail.getByRole("button", { name: "PPL", exact: true }).click();
  await expect(detail.getByRole("button", { name: "PPL", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  const sledovaci = detail.getByRole("textbox", { name: "Sledovací číslo" });
  await sledovaci.fill("40900000001");
  await sledovaci.blur();
  await expect(detail.getByRole("link", { name: /Sledovat u dopravce/ })).toHaveAttribute("href", /ppl\.cz.*40900000001/, { timeout: 15_000 });

  await detail.getByRole("button", { name: "Odeslat zásilku (1)" }).click();
  await expect(detail.getByText("Na cestě", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByRole("button", { name: /Odeslat zásilku/ })).toHaveCount(0);
});

/**
 * Přeprava PPL vedle DPD. Bez volání PPL i bez nastavení v DB: nastavení
 * obou dopravců a funkce zasilka-ppl se podvrhnou (page.route). Hlídá výběr
 * dopravce (z pobočky bez svozu PPL je výchozí DPD), přepnutí na PPL
 * a založení štítku – co jde do funkce a co se pak ukáže v detailu.
 */
test("přeprava: výchozí DPD, přepnutí na PPL a štítek (podvržené API)", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na prvním testu");
  const objekt = (route: import("@playwright/test").Route, data: unknown) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  let pplRadek: Record<string, unknown> | null = null;
  let telo: Record<string, unknown> | null = null;
  await page.route(/\/rest\/v1\/preprava_ppl\?/, (route) =>
    objekt(route, { service_id: "x", zapnuto: true, client_id: "E2E", produkt: "PRIV", ma_klic: true, updated_at: null }));
  await page.route(/\/rest\/v1\/preprava_dpd\?/, (route) =>
    objekt(route, { service_id: "x", zapnuto: true, dsw: "1", testovaci: true, ma_klic: true, updated_at: null }));
  await page.route(/\/rest\/v1\/ticket_shipment_ppl\?/, (route) => objekt(route, pplRadek ? [pplRadek] : []));
  await page.route(/\/functions\/v1\/zasilka-ppl/, async (route) => {
    telo = route.request().postDataJSON() as Record<string, unknown>;
    pplRadek = {
      id: "00000000-0000-4000-8000-00000000e2e1", shipment_id: telo.shipmentId, parcels: telo.parcels, produkt: "PRIV", reference: "JOBI-Z-E2E",
      shipment_numbers: ["40990000099"], status: "created", status_text: "Pobočka nemá pravidelný svoz PPL – balík se štítkem podejte na výdejním místě PPL.",
      last_error: null, delivered_at: null, tracking_at: null, created_at: new Date().toISOString(), created_by: null, cancelled_at: null, cancelled_by: null,
    };
    await objekt(route, { ok: true, objednavka: pplRadek, labelBase64: null, varovani: null });
  });

  await prihlasSe(page);
  await otevriZasilky(page);
  await page.getByRole("searchbox", { name: "Hledat zásilku" }).fill(stav.kod!);
  await page.locator('[data-tour="zasilky-seznam"]').getByRole("button", { name: new RegExp(stav.zasilka!) }).click();
  const detail = page.locator('[data-tour="zasilky-detail"]');
  await expect(detail).toContainText(stav.zasilka!, { timeout: 15_000 });

  // Hlavní pobočka nemá svoz PPL → výchozí DPD, přepínač nabízí obě.
  const dpd = detail.locator('[data-tour="zasilky-dpd"]');
  await expect(dpd).toBeVisible({ timeout: 15_000 });
  await dpd.getByRole("group", { name: "Dopravce přepravy" }).getByRole("button", { name: "PPL", exact: true }).click();
  const ppl = detail.locator('[data-tour="zasilky-ppl"]');
  await expect(ppl).toContainText("nemá pravidelný svoz PPL");
  await ppl.getByRole("spinbutton", { name: "Počet balíků" }).fill("2");
  await ppl.getByRole("button", { name: "Vytvořit štítek PPL" }).click();

  await expect(ppl).toContainText("štítek připraven", { timeout: 15_000 });
  await expect(ppl.getByRole("link", { name: "40990000099" })).toHaveAttribute("href", /ppl\.cz.*40990000099/);
  await expect(ppl.getByRole("button", { name: "Zrušit zásilku" })).toBeVisible();
  // S živou zásilkou PPL už výběr dopravce není.
  await expect(detail.getByRole("group", { name: "Dopravce přepravy" })).toHaveCount(0);
  expect(telo).toMatchObject({ action: "create", parcels: 2 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("převzetí v Brně: dlaždice, odškrtnutí číslem a převzít", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na předchozím testu");
  await prihlasSe(page);
  await otevriZasilky(page);
  await prepniPobocku(page, BRNO);

  // Dlaždice „jede k nám“ vyfiltruje příchozí; hledání podle čísla zakázky najde krabici.
  const dlazdice = page.locator('[data-tour="zasilky-ukoly"]').getByRole("button").first();
  await expect(dlazdice).toContainText("jede k nám", { timeout: 20_000 });
  await expect(dlazdice).toBeEnabled();
  await dlazdice.click();
  await page.getByRole("searchbox", { name: "Hledat zásilku" }).fill(stav.kod!);
  const radek = page.locator('[data-tour="zasilky-seznam"]').getByRole("button", { name: new RegExp(stav.zasilka!) });
  await expect(radek).toContainText("k nám");
  await radek.click();

  const detail = page.locator('[data-tour="zasilky-detail"]');
  const pole = detail.getByRole("textbox", { name: /Naskenujte nebo napište číslo zakázky/ });
  await pole.fill(stav.kod!);
  await pole.press("Enter");
  await expect(detail.getByRole("status")).toContainText("označena k převzetí", { timeout: 10_000 });
  await detail.getByRole("button", { name: "Převzít 1 zakázku" }).click();
  await expect(detail.getByText(/✓ převzato/)).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByText("Převzato", { exact: true }).first()).toBeVisible();
});

/**
 * Nabídka „můžou jet domů“ podle stavů z nastavení. Zakázka po převzetí leží
 * v Brně a patří hlavní pobočce, takže v konceptu Brno → Hlavní pobočka se
 * nabízí domů. Servis ale posílá domů jen v některých stavech (třeba až po
 * opravě); zakázka v jiném stavu musí zůstat v seznamu k ručnímu přidání,
 * bez pruhu a bez štítku „domů“. Bez výběru se nabízí jako dřív, s pobídkou.
 * Na stejném konceptu pak výchozí dopravce nastavený pro trasu přebije
 * automatické pravidlo (Brno bez svozu PPL → DPD) a DPD zůstane volitelné.
 */
test("můžou jet domů podle stavů a výchozí dopravce podle trasy", async ({ page }) => {
  test.setTimeout(240_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na předchozím testu");
  const HLAVNI = "Hlavní pobočka";
  const skupina = () => page.getByRole("group", { name: "Stavy, ve kterých může zakázka jet domů" });

  /* Nastaví vybrané stavy a počká, až se uloží. */
  async function nastavStavy(zapnout: string[]): Promise<void> {
    await jdiNa(page, { page: "settings", subsection: "orders_zasilky" });
    await expect(skupina()).toBeVisible({ timeout: 20_000 });
    for (const s of ["Přijato", "Testování"]) {
      const box = skupina().getByRole("checkbox", { name: s, exact: true });
      await expect(box).toBeEnabled({ timeout: 20_000 });
      if ((await box.isChecked()) === zapnout.includes(s)) continue;
      const ulozeno = page.waitForResponse((r) => r.url().includes("/rpc/update_service_settings") && r.ok());
      await box.click();
      await ulozeno;
      await expect(box).toBeChecked({ checked: zapnout.includes(s) });
    }
  }

  /* Výchozí dopravce pro trasu Brno → Hlavní pobočka ("" = automaticky). */
  async function nastavDopravce(hodnota: "" | "ppl" | "dpd"): Promise<void> {
    await jdiNa(page, { page: "settings", subsection: "orders_zasilky" });
    const vyber = page.getByRole("combobox", { name: `Výchozí dopravce ${BRNO} → ${HLAVNI}` });
    await expect(vyber).toBeEnabled({ timeout: 20_000 });
    if ((await vyber.inputValue()) === hodnota) return;
    const ulozeno = page.waitForResponse((r) => r.url().includes("/rpc/update_service_settings") && r.ok());
    await vyber.selectOption(hodnota);
    await ulozeno;
  }

  /* Znovu načte aplikaci (čerstvé nastavení) a otevře koncept. */
  async function otevriKoncept(cislo: string) {
    await page.reload();
    await otevriZasilky(page);
    await prepniPobocku(page, BRNO);
    await page.getByRole("searchbox", { name: "Hledat zásilku" }).fill(cislo);
    await page.locator('[data-tour="zasilky-seznam"]').getByRole("button", { name: new RegExp(cislo) }).click();
    const detail = page.locator('[data-tour="zasilky-detail"]');
    await expect(detail).toContainText(cislo, { timeout: 15_000 });
    return detail;
  }

  await prihlasSe(page);
  let koncept: string | undefined;
  try {
    // Domů jen „Testování“ – nová zakázka je „Přijato“.
    await nastavStavy(["Testování"]);

    await page.reload();
    await otevriZasilky(page);
    await prepniPobocku(page, BRNO);
    await page.getByRole("button", { name: "+ Nová zásilka" }).click();
    const dialog = page.getByRole("dialog", { name: "Nová zásilka" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox", { name: "Na pobočku" }).selectOption({ label: HLAVNI });
    await expect(dialog.getByText(/Na cestu domů/)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Založit zásilku" }).click();
    await expect(dialog).toBeHidden({ timeout: 15_000 });
    let detail = page.locator('[data-tour="zasilky-detail"]');
    await expect(detail).toContainText(`→ ${HLAVNI}`, { timeout: 15_000 });
    koncept = ((await detail.innerText()).match(/Z-\d{4,}/) ?? [])[0];
    expect(koncept, "číslo konceptu").toBeTruthy();

    // Zakázka je v seznamu k ručnímu přidání, ale bez nabídky domů.
    const nabidka = () => detail.locator('[data-tour="zasilky-pridat-zakazky"]').locator(".zs-polozka", { hasText: stav.kod! });
    await expect(nabidka()).toBeVisible({ timeout: 20_000 });
    await expect(nabidka()).toContainText("Přijato");
    await expect(nabidka()).not.toContainText("domů →");
    await expect(detail.getByText(/jet domů\./)).toHaveCount(0);

    // Bez výběru stavů: nabízí domů jako dřív a pobídne k výběru.
    await nastavStavy([]);
    detail = await otevriKoncept(koncept!);
    await expect(detail.getByText(/(může|můžou) jet domů\./)).toBeVisible({ timeout: 20_000 });
    await expect(detail.locator('[data-tour="zasilky-stavy-domu-tip"]')).toBeVisible();
    await expect(nabidka()).toContainText("domů →");

    // Vybraný stav zakázky: pruh i štítek, bez pobídky.
    await nastavStavy(["Přijato", "Testování"]);
    detail = await otevriKoncept(koncept!);
    await expect(detail.getByText(/(může|můžou) jet domů\./)).toBeVisible({ timeout: 20_000 });
    await expect(detail.getByRole("button", { name: /^Přidat (ji|všechny)/ })).toBeVisible();
    await expect(detail.locator('[data-tour="zasilky-stavy-domu-tip"]')).toHaveCount(0);
    await expect(nabidka()).toContainText("domů →");

    // Výchozí dopravce podle trasy (oba dopravci podvržení, bez volání API).
    // Brno nemá svoz PPL → automaticky DPD; trasa nastavená na PPL → PPL, DPD jde přepnout.
    const objekt = (route: import("@playwright/test").Route, data: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    await page.route(/\/rest\/v1\/preprava_ppl\?/, (route) =>
      objekt(route, { service_id: "x", zapnuto: true, client_id: "E2E", produkt: "PRIV", ma_klic: true, updated_at: null }));
    await page.route(/\/rest\/v1\/preprava_dpd\?/, (route) =>
      objekt(route, { service_id: "x", zapnuto: true, dsw: "1", testovaci: true, ma_klic: true, updated_at: null }));
    await page.route(/\/rest\/v1\/ticket_shipment_ppl\?/, (route) => objekt(route, []));
    const prepinac = () => page.locator('[data-tour="zasilky-detail"]').getByRole("group", { name: "Dopravce přepravy" });
    detail = await otevriKoncept(koncept!);
    await expect(prepinac().getByRole("button", { name: "DPD", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await nastavDopravce("ppl");
    detail = await otevriKoncept(koncept!);
    await expect(prepinac().getByRole("button", { name: "PPL", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await prepinac().getByRole("button", { name: "DPD", exact: true }).click();
    await expect(prepinac().getByRole("button", { name: "DPD", exact: true })).toHaveAttribute("aria-pressed", "true");
  } finally {
    // Úklid: koncept smazat, výběr stavů zrušit.
    if (koncept) {
      const detail = await otevriKoncept(koncept).catch(() => null);
      if (detail) {
        await detail.getByRole("button", { name: "Smazat koncept" }).click();
        await page.getByRole("button", { name: "Smazat", exact: true }).click();
        await expect(page.locator('[data-tour="zasilky-detail"]')).not.toContainText(koncept, { timeout: 15_000 }).catch(() => undefined);
      }
    }
    await nastavStavy([]);
    await nastavDopravce("");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("odkaz z detailu zakázky otevře zásilku; modul zase vypnout", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na předchozím testu");
  await prihlasSe(page);
  try {
    await vidZakazku(page, stav.kod!).first().click();
    const odkaz = page.getByRole("button", { name: stav.zasilka!, exact: true }).first();
    await expect(odkaz).toBeVisible({ timeout: 30_000 });
    await odkaz.click();
    const detail = page.locator('[data-tour="zasilky-detail"]');
    await expect(detail).toContainText(stav.zasilka!, { timeout: 20_000 });
    await expect(detail).toContainText(stav.kod!);
  } finally {
    await page.keyboard.press("Escape").catch(() => undefined);
    await prepniModul(page, false);
  }
});
