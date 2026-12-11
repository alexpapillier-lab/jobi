import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, SERVIS } from "./pomocnici";

/**
 * Nastavení → SMS → „Podpis a odhlášení v SMS“.
 *
 * - Výchozí stav: podpis „- Název servisu“ i dovětek STOP v první zprávě.
 * - Vypnutí dovětku a vlastní podpis se uloží servisu a přežijí obnovení.
 * - Vlastní dovětek bez STOP nejde uložit.
 * - Náhled ukazuje přesně to, co odejde (stejná funkce jako server), i počet SMS.
 *
 * Žádná SMS se neodesílá – mění se jen nastavení servisu; na konci se vrátí výchozí.
 */
test.describe.configure({ mode: "serial" });

const DOVETEK = "Pro odhlaseni odpovezte STOP.";
const PODPIS = "Opravna E2E, tel. 123 456 789";

async function otevriSms(page: Page) {
  // Po přihlášení i po obnovení počkat, až aplikace naslouchá navigaci.
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  await expect(page.getByTestId("sms-doplnky")).toBeVisible({ timeout: 20_000 });
}

async function vratVychozi(page: Page) {
  await otevriSms(page);
  const karta = page.getByTestId("sms-doplnky");
  for (const nazev of ["Připojit podpis servisu", "Připojit dovětek o odhlášení (STOP)"]) {
    const p = karta.getByRole("switch", { name: nazev });
    if (!(await p.isChecked())) await p.click();
  }
  await karta.getByLabel("Text podpisu").fill("");
  await karta.getByLabel("Text dovětku").fill("");
  const ulozit = karta.getByRole("button", { name: "Uložit" });
  if (await ulozit.isEnabled()) {
    await ulozit.click();
    await expect(ulozit).toBeDisabled({ timeout: 20_000 });
  }
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await prihlasSe(page);
  await vratVychozi(page);
  await page.close();
});

test("výchozí: podpis servisu a STOP v první zprávě", async ({ page }) => {
  await prihlasSe(page);
  await vratVychozi(page);
  const nahled = page.getByTestId("sms-doplnky-nahled");
  await expect(nahled).toContainText(`- ${SERVIS.nazev}`);
  await expect(nahled).toContainText(DOVETEK);
  await expect(nahled).toContainText(/První zpráva zákazníkovi · \d+ znaků · \d+ SMS/);
});

test("vypnutý STOP a vlastní podpis se uloží a platí po obnovení", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await otevriSms(page);
  const karta = page.getByTestId("sms-doplnky");

  // Vlastní dovětek bez STOP nejde uložit.
  await karta.getByLabel("Text dovětku").fill("Odhlásit se můžete u nás.");
  await expect(karta.getByText(/Dovětek musí obsahovat slovo STOP/)).toBeVisible();
  await expect(karta.getByRole("button", { name: "Uložit" })).toBeDisabled();
  await karta.getByLabel("Text dovětku").fill("");

  await karta.getByLabel("Text podpisu").fill(PODPIS);
  await karta.getByRole("switch", { name: "Připojit dovětek o odhlášení (STOP)" }).click();
  await expect(karta.getByText(/Odpověď STOP funguje dál/)).toBeVisible();
  const nahled = page.getByTestId("sms-doplnky-nahled");
  await expect(nahled).not.toContainText(DOVETEK);
  await expect(nahled).toContainText(PODPIS);
  await karta.getByRole("button", { name: "Uložit" }).click();
  await expect(karta.getByRole("button", { name: "Uložit" })).toBeDisabled({ timeout: 20_000 });

  await page.reload();
  await otevriSms(page);
  const po = page.getByTestId("sms-doplnky");
  await expect(po.getByRole("switch", { name: "Připojit dovětek o odhlášení (STOP)" })).not.toBeChecked({ timeout: 20_000 });
  await expect(po.getByLabel("Text podpisu")).toHaveValue(PODPIS);
  await expect(page.getByTestId("sms-doplnky-nahled")).not.toContainText(DOVETEK);
  await expect(page.getByTestId("sms-doplnky-nahled")).not.toContainText(`- ${SERVIS.nazev}`);
});
