import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Souhlasy se SMS při příjmu zakázky.
 *
 * - Bez nastavení není nic předem zaškrtnuté.
 * - S nastavením „Při příjmu předem zaškrtnout souhlas se servisními SMS“
 *   je předem zaškrtnutý jen souhlas se servisními SMS.
 * - S nastavením „… žádost o hodnocení“ i hodnocení – zapíše se jako
 *   neodmítnutí (ne „Souhlasím…“). Marketing nikdy.
 * - Předem zaškrtnutý a obsluhou odškrtnutý souhlas se do evidence nezapíše.
 * - Tlačítko „Zákazník souhlasí se vším“ zaškrtne všechno a zmizí.
 *
 * Co se ukládá, se čte z požadavků na `sms_souhlas_zapis` – evidence
 * `sms_souhlasy` není přes REST čitelná.
 */
test.describe.configure({ mode: "serial" });

const SERVISNI = /servisních SMS k mým zakázkám/;
const RECENZE = /žádostí o hodnocení/;
const MARKETING = /obchodních sdělení/;
const NASTAVENI = "Při příjmu předem zaškrtnout souhlas se servisními SMS";
const NASTAVENI_RECENZE = "Při příjmu předem zaškrtnout žádost o hodnocení";

async function nastavServisniPredem(page: Page, zapnout: boolean, recenze = false) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("souhlas se SMS");
  await page.getByRole("button", { name: /Povinná pole/ }).first().click();
  await hledani.fill("");
  const prepinac = page.getByRole("checkbox", { name: NASTAVENI });
  await expect(prepinac).toBeVisible({ timeout: 20_000 });
  for (const [nazev, chci] of [[NASTAVENI, zapnout], [NASTAVENI_RECENZE, recenze]] as const) {
    const p = page.getByRole("checkbox", { name: nazev });
    if ((await p.isChecked()) !== chci) {
      await p.click();
      await expect(p).toBeChecked({ checked: chci, timeout: 20_000 });
      await expect(p).toBeEnabled({ timeout: 20_000 });
    }
  }
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 20_000 });
}

/** Druhy souhlasů, které aplikace po založení zakázky zapsala do evidence (a jejich znění). */
function sledujZapisy(page: Page, zneni: Record<string, string> = {}): string[] {
  const druhy: string[] = [];
  page.on("request", (r) => {
    if (!r.url().includes("/rest/v1/rpc/sms_souhlas_zapis")) return;
    try {
      const telo = JSON.parse(r.postData() ?? "{}") as { p_druh?: string; p_zpusob?: string; p_zneni?: string };
      if (telo.p_zpusob === "prijem_zakazky" && telo.p_druh) {
        druhy.push(telo.p_druh);
        zneni[telo.p_druh] = telo.p_zneni ?? "";
      }
    } catch { /* jiný požadavek */ }
  });
  return druhy;
}

test.afterAll(async ({ browser }) => {
  // Uklidit: nastavení servisu sdílí ostatní testy.
  const page = await browser.newPage();
  await prihlasSe(page);
  await nastavServisniPredem(page, false);
  await page.close();
});

test("bez nastavení nic předem zaškrtnuté, tlačítko zaškrtne vše", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await nastavServisniPredem(page, false);
  const zapisy = sledujZapisy(page);

  await zalozZakazku(page, {
    zakaznik: testovaciJmeno("E2E souhlasy bez"),
    zarizeni: "iPhone 12 (E2E souhlasy)",
    predVytvorenim: async () => {
      await expect(page.getByRole("checkbox", { name: SERVISNI })).toBeVisible();
      // Konfigurace servisu dojede asynchronně – chvíli počkat, ať by se případné předvyplnění projevilo.
      await page.waitForTimeout(1500);
      await expect(page.getByRole("checkbox", { name: SERVISNI })).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: RECENZE })).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: MARKETING })).not.toBeChecked();

      const vse = page.getByRole("button", { name: "Zákazník souhlasí se vším" });
      await vse.click();
      await expect(page.getByRole("checkbox", { name: SERVISNI })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: RECENZE })).toBeChecked();
      await expect(page.getByRole("checkbox", { name: MARKETING })).toBeChecked();
      await expect(vse).toBeHidden();
    },
  });

  await expect.poll(() => [...zapisy].sort(), { timeout: 20_000 }).toEqual(["marketing", "recenze", "servisni"]);
});

test("s nastavením je předem zaškrtnutý jen servisní souhlas a uloží se", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await nastavServisniPredem(page, true);
  const zapisy = sledujZapisy(page);

  await zalozZakazku(page, {
    zakaznik: testovaciJmeno("E2E souhlasy s"),
    zarizeni: "iPhone 12 (E2E souhlasy)",
    predVytvorenim: async () => {
      await expect(page.getByRole("checkbox", { name: SERVISNI })).toBeChecked({ timeout: 20_000 });
      await expect(page.getByRole("checkbox", { name: RECENZE })).not.toBeChecked();
      await expect(page.getByRole("checkbox", { name: MARKETING })).not.toBeChecked();
      // Tlačítko zůstává – recenze a marketing ještě zaškrtnuté nejsou.
      await expect(page.getByRole("button", { name: "Zákazník souhlasí se vším" })).toBeVisible();
    },
  });

  await expect.poll(() => [...zapisy], { timeout: 20_000 }).toEqual(["servisni"]);
});

test("předem zaškrtnutý a odškrtnutý servisní souhlas se neuloží", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await nastavServisniPredem(page, true);
  const zapisy = sledujZapisy(page);
  let zalozeno = false;

  await zalozZakazku(page, {
    zakaznik: testovaciJmeno("E2E souhlasy odškrtnuto"),
    zarizeni: "iPhone 12 (E2E souhlasy)",
    predVytvorenim: async () => {
      const servisni = page.getByRole("checkbox", { name: SERVISNI });
      await expect(servisni).toBeChecked({ timeout: 20_000 });
      await servisni.click();
      await expect(servisni).not.toBeChecked();
      // Znovu se sám nezaškrtne.
      await page.waitForTimeout(1500);
      await expect(servisni).not.toBeChecked();
      zalozeno = true;
    },
  });

  expect(zalozeno).toBe(true);
  // Dát aplikaci čas na případný zápis, pak ověřit, že žádný nebyl.
  await page.waitForTimeout(3000);
  expect(zapisy).toEqual([]);
});

test("s nastavením hodnocení je předvyplněné i hodnocení (jako neodmítnutí), marketing ne", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await nastavServisniPredem(page, true, true);
  const zneni: Record<string, string> = {};
  const zapisy = sledujZapisy(page, zneni);

  await zalozZakazku(page, {
    zakaznik: testovaciJmeno("E2E souhlasy hodnocení"),
    zarizeni: "iPhone 12 (E2E souhlasy)",
    predVytvorenim: async () => {
      await expect(page.getByRole("checkbox", { name: SERVISNI })).toBeChecked({ timeout: 20_000 });
      await expect(page.getByRole("checkbox", { name: RECENZE })).toBeChecked({ timeout: 20_000 });
      await expect(page.getByRole("checkbox", { name: MARKETING })).not.toBeChecked();
      await expect(page.getByText(/předvyplněno, zákazníkovi řekněte/)).toBeVisible();
    },
  });

  await expect.poll(() => [...zapisy].sort(), { timeout: 20_000 }).toEqual(["recenze", "servisni"]);
  expect(zneni.recenze).toMatch(/^Zákazník byl při příjmu zakázky informován/);
  expect(zneni.servisni).toMatch(/^Souhlasím se zasíláním servisních SMS/);
});
