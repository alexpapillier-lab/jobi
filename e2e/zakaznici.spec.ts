import { test, expect, type Page } from "@playwright/test";
import { nahodnyTelefon, prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Zákazníci: adresář servisu.
 *
 * Zákazník vzniká hlavně sám při příjmu zakázky – proto se testuje, že se
 * po zadání telefonu propojí se zakázkou, že jde upravit, že se změna
 * zapíše do historie a že hledání najde zákazníka i podle čísla opsaného
 * z papíru (s mezerami).
 */
test.describe.configure({ mode: "serial" });

/** Otevřené okno se zákazníkem. Stejně pojmenovaná pole má i nová zakázka, která zůstává v DOM. */
const formular = (page: Page) => page.locator('[data-upravy-zakaznika="otevreno"]');

/**
 * Jen to, co je opravdu vidět. Stránky zůstávají po první návštěvě
 * připojené (schované přes display:none), takže stejné jméno bývá v DOM
 * na několika místech a `getByText(...).first()` trefí to schované.
 */
const vidCelek = (page: import("@playwright/test").Page, text: string) => page.locator(`:text-is("${text}"):visible`).first();
const vidObsah = (page: import("@playwright/test").Page, text: string) => page.locator(`:has-text("${text}"):visible`).last();

const jmeno = testovaciJmeno("Zákazník");
const telefon = nahodnyTelefon();

/** Zákazníci se otevírají událostí; postranní lišta se při najetí rozbaluje. */
async function naZakazniky(page: import("@playwright/test").Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));
  await expect(page.getByPlaceholder("Jméno, telefon, IČO, zařízení…")).toBeVisible({ timeout: 30_000 });
}

test("zákazník vznikne z příjmu zakázky i s telefonem", async ({ page }) => {
  await prihlasSe(page);
  await zalozZakazku(page, { zakaznik: jmeno, zarizeni: "Notebook (zákazníci)", telefon });

  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await expect(vidCelek(page, jmeno)).toBeVisible({ timeout: 20_000 });
});

test("hledání najde zákazníka podle telefonu i s mezerami", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  const hledani = page.getByPlaceholder("Jméno, telefon, IČO, zařízení…");

  // Číslo opsané z papíru: jinak zapsané mezery nesmí hledání rozbít.
  const sMezerami = telefon.replace(/^(\+420)(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3 $4");
  await hledani.fill(sMezerami);
  await expect(vidCelek(page, jmeno)).toBeVisible({ timeout: 20_000 });

  await hledani.fill("+420 000 000 000");
  await expect(page.locator(`:text-is("${jmeno}"):visible`)).toHaveCount(0);
});

test("úprava zákazníka se uloží a je vidět v historii změn", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();

  await page.locator('button:text-is("Upravit"):visible').first().click();
  const mesto = `Brno ${Date.now().toString(36).slice(-4)}`;
  await formular(page).getByLabel("Město").fill(mesto);
  await formular(page).getByLabel("Informace").fill("Volat před opravou (E2E)");
  await page.locator('button:has-text("Uložit"):visible').first().click();

  await expect(vidObsah(page, mesto)).toBeVisible({ timeout: 20_000 });
  await expect(vidObsah(page, "Volat před opravou (E2E)")).toBeVisible();

  // Po obnovení stránky musí změna zůstat a být v historii.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();
  await expect(vidObsah(page, mesto)).toBeVisible({ timeout: 20_000 });
  await expect(vidObsah(page, "Historie změn")).toBeVisible();
});

test("neplatné údaje zákazníka nejdou uložit", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();
  await page.locator('button:text-is("Upravit"):visible').first().click();

  const ulozit = page.locator('button:has-text("Uložit"):visible').first();
  await expect(ulozit).toBeEnabled();

  // Krátké PSČ a IČO jsou nesmysl na dokladu – uložit nejdou.
  await formular(page).getByLabel("PSČ").fill("12");
  await expect(ulozit).toBeDisabled();
  await formular(page).getByLabel("PSČ").fill("60200");
  await expect(ulozit).toBeEnabled();

  await formular(page).getByLabel("IČO").fill("123");
  await expect(ulozit).toBeDisabled();
  await formular(page).getByLabel("IČO").fill("");
  await expect(ulozit).toBeEnabled();

  // Zákazník bez jména by se v adresáři nedal najít.
  await formular(page).getByLabel("Jméno a příjmení").fill("");
  await expect(ulozit).toBeDisabled();

  await formular(page).getByLabel("Jméno a příjmení").fill(jmeno);
  await expect(ulozit).toBeEnabled();
});

test("zakázky zákazníka jsou v jeho detailu a jde z nich založit další", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();

  await expect(vidObsah(page, "Notebook (zákazníci)")).toBeVisible({ timeout: 20_000 });

  // Přesně tlačítko u zákazníka: „Vytvořit zakázku“ se jmenuje i potvrzení v okně příjmu.
  await page.locator('[data-tour="customers-nova-zakazka"]:visible').first().click();
  // Otevře se příjem s vybraným zákazníkem: místo pole pro jméno je jeho jmenovka
  // s telefonem a tlačítkem Změnit.
  // Pole telefon zobrazuje číslo po trojicích, porovnáváme tedy číslice.
  await expect
    .poll(async () => (await page.getByPlaceholder("+420 777 123 456").inputValue()).replace(/\D/g, ""), { timeout: 20_000 })
    .toBe(telefon.replace(/\D/g, ""));
  await expect(page.locator('button:text-is("Změnit"):visible')).toBeVisible();
  await expect(page.locator("#new-order-name")).toHaveCount(0);
});

test("zakázka otevřená ze zákazníka se otevře, i když se seznam zakázek ještě načítá", async ({ page }) => {
  // Seznam zakázek (Zakázky) se pozdrží, dokud test nekliknul. Dřív stránka
  // Zákazníci odkaz na zakázku hned „spotřebovala“ a Zakázky ho po načtení
  // už nedostaly – klik nic neudělal. Dotaz na zakázky jednoho zákazníka
  // (customer_id) se nezdržuje, ten detail zákazníka potřebuje.
  let pustSeznam!: () => void;
  const seznamPusten = new Promise<void>((r) => (pustSeznam = r));
  await page.route(
    (u) => {
      if (!u.pathname.endsWith("/rest/v1/tickets")) return false;
      const q = decodeURIComponent(u.search);
      return q.includes("created_at.desc,id.desc") && !q.includes("customer_id");
    },
    async (route) => {
      await seznamPusten;
      await route.continue().catch(() => {});
    },
  );
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();
  // Řádek zakázky na kartě (stejný název má i dlaždice v sekci Zařízení).
  await page.locator(".zk-zakazka:visible", { hasText: "Notebook (zákazníci)" }).first().click();

  // Kliknuto během načítání; seznam teď doběhne.
  await page.waitForTimeout(1_000);
  pustSeznam();
  await expect(page.locator("#detail-zapujcka")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Zakázka nebyla nalezena")).toHaveCount(0);
});

test("rozepsaná úprava zákazníka se nezahodí kliknutím vedle okna", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await vidCelek(page, jmeno).click();

  await page.locator('button:text-is("Upravit"):visible').first().click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "otevreno", { timeout: 20_000 });
  const poznamka = formular(page).getByLabel("Informace");
  const text = `Volá jen odpoledne ${Date.now().toString(36)}`;
  await poznamka.fill(text);

  // Klik do ztmavení vedle okna se dřív rozepsaných údajů jen tak zbavil.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Zahodit rozepsané změny?").first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Zpět k úpravám" }).click();
  await expect(poznamka).toHaveValue(text);

  // Zahození je vědomá volba, ne nehoda.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Zahodit", exact: true }).click();
  // Okno zůstává v DOM a jen se prolíná, proto se čte jeho stav.
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "zavreno", { timeout: 20_000 });
});
