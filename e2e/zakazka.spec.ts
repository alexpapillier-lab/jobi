import { test, expect } from "@playwright/test";
import { prihlasSe, SERVIS, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Hlavní cesta servisu: založit zakázku, najít ji v seznamu, otevřít detail
 * a přidat provedenou opravu. Kdyby se rozbila kterákoli část, servis nemůže
 * pracovat.
 *
 * Testy na sebe navazují a běží sériově, protože pracují se stejnou zakázkou.
 * Po sobě ji nemažou – je v testovacím servisu, kam nikdo nekouká.
 */
test.describe.configure({ mode: "serial" });

const zakaznik = testovaciJmeno("E2E zákazník");
const zarizeni = "iPhone 13 (E2E)";

test("založení zakázky vytvoří číslo se zkratkou servisu", async ({ page }) => {
  await prihlasSe(page);
  await page.getByRole("button", { name: "+ Nová zakázka" }).click();

  await page.getByPlaceholder("Jan Novák").fill(zakaznik);
  await page.getByPlaceholder("+420 777 123 456").fill("+420777123456");
  await page.getByPlaceholder("Název nebo typ zařízení…").first().fill(zarizeni);
  // Vyplnění dalšího pole zavře napovídač zařízení, který jinak leží přes
  // tlačítko Vytvořit zakázku.
  await page.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").first().fill("Nejde nabíjet (E2E test)");

  await page.getByRole("button", { name: "Vytvořit zakázku" }).click();

  await expect(page.getByText(zakaznik).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(new RegExp(`^${SERVIS.zkratka}\\d{6,}$`)).first()).toBeVisible();
});

test("zakázka je v seznamu i po novém přihlášení", async ({ page }) => {
  await prihlasSe(page);
  await expect(page.getByText(zakaznik).first()).toBeVisible({ timeout: 30_000 });
});

/** Zapne asistenta postupu. Předvolba se ukládá na server k účtu, takže
 *  po spadlém běhu by zůstal vypnutý i pro další běhy testů. */
async function zapniAsistenta(page: import("@playwright/test").Page) {
  try {
    await page.evaluate(() => {
      const klic = "jobsheet_ui_settings_v1";
      const raw = localStorage.getItem(klic);
      const cfg = raw ? JSON.parse(raw) : {};
      cfg.app = { ...(cfg.app ?? {}), postupZakazky: true };
      localStorage.setItem(klic, JSON.stringify(cfg));
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    });
    await page.waitForTimeout(1500);
  } catch {
    /* stránka už je zavřená (timeout testu) – napraví to další běh */
  }
}

test("v detailu jde přidat provedenou opravu a asistent postupu se posune", async ({ page }) => {
  await prihlasSe(page);
  await zapniAsistenta(page);
  await page.getByText(zakaznik).first().click();

  // Nová zakázka bez oprav: asistent nabízí jako další krok opravy.
  const asistent = page.getByRole("group", { name: /Postup zakázky/ });
  await expect(asistent).toBeVisible({ timeout: 20_000 });
  await expect(asistent).toHaveAttribute("aria-label", /hotovo 1 z 7/);
  await expect(asistent.getByRole("button", { name: "Přejít na opravy" })).toBeVisible();

  await expect(page.getByText("Provedené opravy").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Manuálně zadat" }).first().click();
  await page.getByPlaceholder("Napište název opravy...").first().fill("Výměna konektoru (E2E)");
  await page.getByRole("button", { name: "Přidat opravu" }).first().click();

  await expect(page.getByText("Výměna konektoru (E2E)").first()).toBeVisible();

  // Díly k opravě se nabízejí ze skladu v databázi (dřív jen z místní kopie,
  // která na jiném počítači neexistovala). V testovacím servisu je „Displej AUDIT“.
  // Tlačítko Upravit té konkrétní opravy – v hlavičce detailu je jiné „Upravit zakázku“.
  const radekOpravy = page
    .getByText("Výměna konektoru (E2E)", { exact: true })
    .first()
    .locator("xpath=ancestor::div[.//button[normalize-space()='Upravit']][1]");
  await radekOpravy.getByRole("button", { name: "Upravit", exact: true }).click();
  await page.getByPlaceholder("Hledat produkt…").first().fill("AUDIT");
  await expect(page.getByText("Displej AUDIT").first()).toBeVisible({ timeout: 15_000 });
  // Escape by zavřel celý detail; nabídku stačí smazáním hledaného textu skrýt.
  await page.getByPlaceholder("Hledat produkt…").first().fill("");
  // Krok Opravy je hotový, dalším povinným krokem je dokončení.
  await expect(asistent).toHaveAttribute("aria-label", /hotovo 2 z 7/);
  await expect(asistent).toContainText("Přepněte stav v hlavičce");
});

test("asistent postupu jde skrýt křížkem a zapnout v Nastavení", async ({ page }) => {
  // Tři přechody mezi stránkami; ve výchozí minutě se to při pomalé síti nestihne.
  test.setTimeout(120_000);
  await prihlasSe(page);
  await zapniAsistenta(page);
  await page.getByText(zakaznik).first().click();
  const asistent = page.getByRole("group", { name: /Postup zakázky/ });
  await expect(asistent).toBeVisible({ timeout: 20_000 });

  try {
    await asistent.getByRole("button", { name: "Skrýt asistenta postupu" }).click();
    await expect(asistent).toBeHidden();

    // Znovu zapnout: Nastavení → Moje aplikace → Rozhraní → Ovládání a navigace.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
    const hledani = page.getByPlaceholder("Hledat v nastavení…");
    await expect(hledani).toBeVisible({ timeout: 20_000 });
    await hledani.fill("asistent postupu");
    await page.getByRole("button", { name: /Rozhraní/ }).first().click();
    await hledani.fill("");
    const prepinac = page.getByRole("checkbox", { name: /Asistent postupu/ });
    await expect(prepinac).not.toBeChecked({ timeout: 20_000 });
    await prepinac.check();
    await expect(prepinac).toBeChecked();
    await page.waitForTimeout(1500);

    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
    await page.getByText(zakaznik).first().click();
    await expect(page.getByRole("group", { name: /Postup zakázky/ })).toBeVisible({ timeout: 20_000 });
  } finally {
    await zapniAsistenta(page);
  }
});

test("hodinová práce se přidá jako hodiny × sazba", async ({ page }) => {
  await prihlasSe(page);
  await page.getByText(zakaznik).first().click();
  await expect(page.getByText("Provedené opravy").first()).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Hodinová práce" }).first().click();
  await page.getByLabel("Popis práce").fill("Diagnostika a čištění (E2E)");
  await page.getByLabel("Hodiny").fill("1.5");
  await page.getByLabel("Sazba (Kč/h)").fill("800");
  // Přesně „Technik“: v detailu je vedle toho i výběr „Přidělený technik“,
  // který by se do hledání podle části popisku trefil taky.
  await page.getByLabel("Technik", { exact: true }).fill("Technik E2E");
  await page.getByRole("button", { name: "Přidat práci" }).click();

  // Položka ukazuje hodiny × sazbu a technika; cena je jejich součin.
  await expect(page.getByText("Diagnostika a čištění (E2E)").first()).toBeVisible();
  await expect(page.getByText(/Hodinová práce · 1,5 h × 800 Kč\/h · Technik E2E/).first()).toBeVisible();
  await expect(page.getByText("1 200,00 Kč").first()).toBeVisible();
});

test("kontrola po opravě se načte podle zařízení a odškrtává", async ({ page }) => {
  await prihlasSe(page);
  await page.getByText(zakaznik).first().click();
  await expect(page.getByText("Kontrola po opravě").first()).toBeVisible({ timeout: 20_000 });

  // iPhone → šablona pro telefon a tablet.
  await expect(page.getByLabel("Šablona kontroly")).toHaveValue("telefon");
  await page.getByRole("button", { name: "Načíst kontrolní seznam" }).click();
  await expect(page.getByText(/Telefon a tablet · ověřeno 0 z 8/).first()).toBeVisible({ timeout: 15_000 });

  await page.getByRole("button", { name: "OK – Displej a dotyk po celé ploše" }).click();
  await expect(page.getByText(/ověřeno 1 z 8/).first()).toBeVisible();
  await page.getByRole("button", { name: "Chyba – Tlačítka a vibrace" }).click();
  await page.getByLabel("Poznámka – Tlačítka a vibrace").fill("Vibrace slabší (E2E)");
  await expect(page.getByText(/ověřeno 2 z 8 · 1 s chybou/).first()).toBeVisible();

  // Uloženo hned – po obnovení stránky kontrola drží.
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await page.getByText(zakaznik).first().click();
  await expect(page.getByText(/ověřeno 2 z 8 · 1 s chybou/).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel("Poznámka – Tlačítka a vibrace")).toHaveValue("Vibrace slabší (E2E)");
});

test("půjčení náhradního zařízení se zapíše a jde označit jako vrácené", async ({ page }) => {
  await prihlasSe(page);
  await page.getByText(zakaznik).first().click();
  // Jen v detailu: stejné tlačítko má i okno nové zakázky, které je zavřené
  // jen průhledné (opacity 0) a v DOM leží dřív než detail – klik by mířil pod něj.
  const zapujcka = page.locator("#detail-zapujcka");
  await zapujcka.getByRole("button", { name: "Půjčit náhradní zařízení" }).click({ timeout: 20_000 });
  // Testovací servis má v Nastavení seznam náhradních zařízení – výběr vyplní formulář.
  await zapujcka.getByLabel("Vybrat ze seznamu servisu").selectOption({ label: "iPhone SE náhradní (E2E) · E2E-SN-001" });
  await expect(zapujcka.getByPlaceholder("např. iPhone SE 2020, černý")).toHaveValue("iPhone SE náhradní (E2E)");
  await expect(zapujcka.getByLabel("Kauce (Kč)")).toHaveValue("2000");
  await zapujcka.getByRole("button", { name: "Uložit půjčení" }).click();

  await expect(page.getByText("iPhone SE náhradní (E2E)").first()).toBeVisible();
  const karta = zapujcka;
  await expect(karta).toContainText("kauce 2");
  await expect(karta).toContainText("půjčeno");
  await expect(page.getByText("U zákazníka", { exact: true })).toBeVisible();
  // Smlouva je v nabídce tisku.
  await expect(page.getByRole("button", { name: "Smlouva o zápůjčce" })).toBeVisible();

  await page.getByRole("button", { name: "Vráceno", exact: true }).click();
  await expect(page.getByText("Vráceno", { exact: true })).toBeVisible();

  // Uloženo hned – po obnovení drží i vrácení.
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await page.getByText(zakaznik).first().click();
  await expect(page.getByText("iPhone SE náhradní (E2E)").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Vráceno", { exact: true })).toBeVisible();
});

test("stopky na zakázce spustí a zastaví práci", async ({ page }) => {
  // Testovací servis má stopky zapnuté (config.cas_na_oprave).
  await prihlasSe(page);
  await page.getByText(zakaznik).first().click();
  const karta = page.locator("#detail-cas");
  await expect(karta).toBeVisible({ timeout: 20_000 });
  await karta.getByRole("button", { name: "Spustit práci" }).click();
  await expect(karta).toContainText("právě běží", { timeout: 15_000 });
  await expect(karta.getByRole("button", { name: /^Zastavit/ })).toBeVisible();
  await karta.getByRole("button", { name: /^Zastavit/ }).click();
  await expect(karta.getByRole("button", { name: "Spustit práci" })).toBeVisible({ timeout: 15_000 });
  await expect(karta).not.toContainText("právě běží");
  // Úsek zůstal v seznamu i po obnovení stránky.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await page.getByText(zakaznik).first().click();
  await expect(page.locator("#detail-cas").locator("li").first()).toContainText("min", { timeout: 20_000 });
});

test("při stornu se servis zeptá na důvod a zapíše ho do historie", async ({ page }) => {
  await prihlasSe(page);
  await page.getByText(zakaznik).first().click();

  // Přepínač stavu v hlavičce detailu – v seznamu za ním jsou další stejné.
  const hlavicka = page
    .getByText(new RegExp(`^${zakaznik} · `))
    .first()
    .locator("xpath=ancestor::*[.//button[contains(., 'Přijato')]][1]");
  await hlavicka.getByRole("button", { name: /Přijato/ }).first().click();
  await page.getByRole("button", { name: "Zrušeno", exact: true }).first().click();

  // Stav se ještě nezměnil – nejdřív otázka proč.
  const dialog = page.getByRole("dialog", { name: "Proč zakázka končí?" });
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  await dialog.getByLabel("Cena byla pro zákazníka vysoká").check();
  await dialog.getByPlaceholder(/Poznámka/).fill("Nabídka 3 500 Kč, zákazník odmítl (E2E)");
  await dialog.getByRole("button", { name: "Potvrdit storno" }).click();

  await expect(hlavicka.getByRole("button", { name: /Zrušeno/ }).first()).toBeVisible({ timeout: 20_000 });

  // Důvod je v historii zakázky. Nabídka se hned po změně stavu překresluje,
  // takže první klik do ní občas propadne – proto se otevření zopakuje.
  const dalsiAkce = page.getByRole("button", { name: "Další akce" }).first();
  const polozkaHistorie = page.getByText("Historie", { exact: true }).first();
  await dalsiAkce.click();
  if (!(await polozkaHistorie.isVisible().catch(() => false))) {
    await dalsiAkce.click();
    await expect(polozkaHistorie).toBeVisible({ timeout: 10_000 });
  }
  await polozkaHistorie.click();
  await expect(page.getByText("Důvod storna").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Cena byla pro zákazníka vysoká – Nabídka 3 500 Kč/).first()).toBeVisible();
});

test("při příjmu Jobi upozorní na zařízení, které už tu bylo, a na překlep v IMEI", async ({ page }) => {
  await prihlasSe(page);
  const sn = `E2ESN${Date.now().toString(36).toUpperCase()}`;
  const kod = await zalozZakazku(page, { zakaznik: testovaciJmeno("Stejné SN"), zarizeni: "Telefon (stejné SN)", seriove: sn, popis: "Nejde nabíjet (SN test)" });

  await page.getByRole("button", { name: "+ Nová zakázka" }).click();
  const poleSn = page.getByPlaceholder("35-123456-789012-3").first();
  // Jiný formát zápisu (mezery, malá písmena) musí najít stejné zařízení.
  await poleSn.fill(sn.toLowerCase().replace(/^(.{4})/, "$1 "));
  const upozorneni = page.getByRole("note");
  await expect(upozorneni).toContainText("Zařízení už u vás bylo (1×)");
  await expect(upozorneni).toContainText(kod);

  // IMEI s chybnou kontrolní číslicí.
  await poleSn.fill("356938035643800");
  await expect(page.getByRole("alert")).toContainText("IMEI nevypadá platně");
  await poleSn.fill("356938035643809");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
