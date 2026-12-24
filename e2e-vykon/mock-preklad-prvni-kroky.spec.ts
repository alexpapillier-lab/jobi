import { SERVIS } from "./mock/backend";
import { prohlidka, zakladniData } from "./mock/preklad";

/** Karta První kroky nad seznamem zakázek (docs/PREKLAD.md). */
const KARTA = "[data-prvni-kroky]";
/** Rozbalení má v každém jazyce jiný text. */
const PREPNOUT = /^(Všechny kroky|Jen další krok|All steps|Next step only)$/;
const UKAZKA = /^(Přidat ukázková data|Smazat ukázková data|Add sample data|Delete sample data)$/;

prohlidka("prvni-kroky", {
  data: () => {
    const data = zakladniData();
    // Část kroků hotová, ať je vidět i odškrtnutý řádek.
    data.service_settings = [{ service_id: SERVIS, config: { abbreviation: "VZR", companyData: { name: "Vzorová dílna", phone: "+420 777 000 001" } } }];
    return data;
  },
  prevedeno: KARTA, nejmene: 4,
}, async ({ page, krok, prejdi }) => {
  await prejdi("orders");
  const prepni = page.locator("button[aria-expanded]").filter({ hasText: PREPNOUT }).filter({ visible: true });
  await prepni.waitFor();
  await krok("dalsi-krok");
  await prepni.click();
  await krok("vsechny-kroky");
  await page.locator("button").filter({ hasText: UKAZKA }).click();
  await page.waitForTimeout(800);
  await krok("ukazka");
  await page.locator('button[title="Skrýt první kroky"], button[title="Hide first steps"]').filter({ visible: true }).click();
  await krok("skryto");
});
