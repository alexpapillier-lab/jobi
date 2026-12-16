import { test, expect, type Page } from "@playwright/test";
import { klik, napis, natacej, naStranku, pauza, prihlaseni, titulek, uklidZakaznika, uklidZakazku, vymyslenyTelefon } from "./natoceni";

/**
 * Tři videa do nápovědy. Každé je samostatný test, aby šlo přetočit jen
 * jedno: `npx playwright test -c playwright.videa.config.ts -g "nabídka"`.
 * Jména zákazníků jsou vymyšlená, telefony z řady 777 000 xxx.
 */
test.describe.configure({ mode: "serial" });
test.skip(!process.env.E2E_PASSWORD, "Videa se točí jen s E2E_PASSWORD (workflow Videa do nápovědy).");

let stav: Awaited<ReturnType<typeof prihlaseni>>;
test.beforeAll(async ({ browser }) => {
  stav = await prihlaseni(browser);
});

/** Vyplní příjem a vrátí číslo zakázky z hlavičky otevřeného detailu. */
async function prijmi(page: Page, zakaznik: string, zarizeni: string, zavada: string, zCeniku?: RegExp): Promise<string> {
  await klik(page, page.getByRole("button", { name: "+ Nová zakázka" }));
  await pauza(page);
  await napis(page, page.getByPlaceholder("Jan Novák"), zakaznik);
  await napis(page, page.getByPlaceholder("+420 777 123 456"), vymyslenyTelefon());
  const bezPrirazeni = page.getByRole("button", { name: /Ne, pokračovat bez přiřazení/ });
  if (await bezPrirazeni.isVisible().catch(() => false)) await klik(page, bezPrirazeni);
  await napis(page, page.getByPlaceholder("Název nebo typ zařízení…").first(), zarizeni);
  await pauza(page, 600);
  if (zCeniku) {
    const stitek = page.locator("button[aria-pressed]").filter({ hasText: zCeniku }).first();
    if (await stitek.isVisible().catch(() => false)) await klik(page, stitek);
    else await napis(page, page.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").first(), zavada);
  } else {
    await napis(page, page.getByPlaceholder("Výměna displeje, výměna baterie, diagnostika").first(), zavada);
  }
  if (await bezPrirazeni.isVisible().catch(() => false)) await klik(page, bezPrirazeni);
  await pauza(page);
  await klik(page, page.getByRole("button", { name: "Vytvořit zakázku" }));
  const podnadpis = page.getByText(new RegExp(`^${zakaznik} · `)).first();
  await expect(podnadpis).toBeVisible({ timeout: 30_000 });
  const hlavicka = podnadpis.locator("xpath=..");
  await expect(hlavicka).toContainText(/[A-Z]{2,4}\d{6,}/, { timeout: 20_000 });
  const kod = ((await hlavicka.innerText()).match(/[A-Z]{2,4}\d{6,}/) ?? [])[0];
  if (!kod) throw new Error("V hlavičce detailu není číslo zakázky.");
  await pauza(page, 1500);
  return kod;
}

/** Přepne stav v hlavičce otevřeného detailu. */
async function prepniStav(page: Page, zakaznik: string, z: RegExp, na: string) {
  const hlavicka = page
    .getByText(new RegExp(`^${zakaznik} · `))
    .filter({ visible: true })
    .first()
    .locator("xpath=ancestor::*[.//button][1]");
  await klik(page, hlavicka.getByRole("button", { name: z }).first());
  await pauza(page);
  await klik(page, page.getByRole("button", { name: na, exact: true }).first());
  await pauza(page, 1500);
}

test("první zakázka od příjmu po vydání", async ({ browser }) => {
  const zakaznik = "Jana Ukázková";
  await uklidZakaznika(browser, stav, zakaznik);
  try {
    const { page, dokonci, oznacZacatek } = await natacej(browser, stav);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Načítání zakázek")).toHaveCount(0, { timeout: 60_000 });
    await page.mouse.move(640, 300);
    await pauza(page, 800);
    oznacZacatek();
    await titulek(page, "Jak projde zakázka servisem – od příjmu po vydání", 2600);
    await titulek(page, "1. Zákazník přinese telefon: kliknete na + Nová zakázka", 1200);
    await titulek(page, "");
    await prijmi(page, zakaznik, "iPhone 13", "Výměna displeje", /^Výměna displeje/);
    await titulek(page, "Zakázka má své číslo a stav Přijato", 3000);
    await titulek(page, "2. Pustíte se do opravy – stav přepnete na Oprava", 1200);
    await prepniStav(page, zakaznik, /Přijato/, "Oprava");
    // Oprava z ceníku vybraná při příjmu už je v zakázce i s cenou – jen ji ukážeme.
    const celkem = page.getByText("Celková cena oprav").first();
    await celkem.scrollIntoViewIfNeeded();
    const box = await celkem.boundingBox();
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
    await titulek(page, "3. Oprava z ceníku je v zakázce i s cenou – nic nepřepisujete", 3200);
    await expect(page.getByText(/3\s?490,00\s?Kč/).first()).toBeVisible();
    await titulek(page, "4. Hotovo – stav Připraveno, zákazník si může přijít", 1200);
    await prepniStav(page, zakaznik, /Oprava/, "Připraveno");
    await titulek(page, "5. Při vydání přepnete na Dokončeno – běží záruka na opravu", 1200);
    await prepniStav(page, zakaznik, /Připraveno/, "Dokončeno");
    await pauza(page, 1500);
    await titulek(page, "Hotovo. Celá historie zakázky zůstává v jobi.", 3000);
    await dokonci("prvni-zakazka");
  } finally {
    await uklidZakaznika(browser, stav, zakaznik);
  }
});

test("cenová nabídka a schválení zákazníkem", async ({ browser }) => {
  const zakaznik = "Petr Vzorový";
  const { page, dokonci } = await natacej(browser, stav);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
  const kod = await prijmi(page, zakaznik, "Samsung Galaxy S22", "Nenabíjí");
  const portal = page.locator("#detail-portal");
  await portal.scrollIntoViewIfNeeded();
  const rozbalit = page.getByRole("button", { name: /Zákaznický portál/ }).first();
  if (await rozbalit.getAttribute("aria-expanded").catch(() => null) === "false") await rozbalit.click();
  await expect(page.getByText("Cenová nabídka").first()).toBeVisible({ timeout: 20_000 });
  await napis(page, page.getByPlaceholder("Vlastní položka"), "Výměna nabíjecího konektoru");
  await napis(page, page.getByPlaceholder("Kč", { exact: true }), "1490");
  await portal.getByRole("button", { name: "Přidat", exact: true }).click();
  await pauza(page);
  await page.getByRole("button", { name: "Poslat ke schválení" }).click();
  await expect(page.getByText(/Čeká na schválení/).first()).toBeVisible({ timeout: 20_000 });
  const odkaz = (await page.locator('a[href^="https://appjobi.com/z/"]').first().getAttribute("href")) ?? "";
  await dokonci("nabidka-servis");

  // Zákazník na telefonu – bez přihlášení, jen s odkazem.
  const mobil = await natacej(browser, undefined, { viewport: { width: 390, height: 844 }, mobil: true });
  await mobil.page.goto(odkaz);
  await expect(mobil.page.getByText("Cenová nabídka").first()).toBeVisible({ timeout: 45_000 });
  await pauza(mobil.page, 2000);
  await mobil.page.getByRole("button", { name: "Schválit opravu" }).click();
  await pauza(mobil.page);
  await mobil.page.getByRole("button", { name: "Potvrdit" }).click();
  await expect(mobil.page.getByText(/Schváleno/).first()).toBeVisible({ timeout: 45_000 });
  await mobil.dokonci("nabidka-zakaznik");

  await uklidZakazku(browser, stav, kod);
});

test("automatizace Připraveno k vyzvednutí", async ({ browser }) => {
  // Pravidlo se jen ukáže a neuloží: ukázkový servis nemá posílat SMS
  // a nastavení po natáčení zůstane beze změny.
  const { page, dokonci } = await natacej(browser, stav);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
  await naStranku(page, "settings");
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await napis(page, hledani, "automatizace");
  await page.getByRole("button", { name: /^Automatizace/ }).first().click();
  await hledani.fill("");
  await pauza(page, 1500);
  await page.locator('[data-tour="settings-automations-nove"]').click();
  await pauza(page);
  const okno = page.locator("select").first().locator("xpath=ancestor::div[.//button[normalize-space()='Uložit']][1]");
  await okno.locator("select").first().selectOption({ label: "Zakázka se přepne do stavu" });
  await pauza(page);
  await okno.getByText("Stav zakázky").locator("xpath=following::select[1]").selectOption({ label: "Připraveno" });
  await pauza(page);
  await okno.locator("select").nth(2).selectOption({ label: "Poslat SMS zákazníkovi" }).catch(async () => {
    await okno.locator("select").filter({ has: page.locator("option", { hasText: "Poslat SMS zákazníkovi" }) }).first().selectOption({ label: "Poslat SMS zákazníkovi" });
  });
  await pauza(page);
  const text = page.getByPlaceholder("Dobrý den, zakázka {{code}} je ve stavu {{status}}.");
  await napis(page, text, "Dobrý den, vaše zařízení je opravené a připravené k vyzvednutí. ");
  await pauza(page);
  await napis(page, page.getByPlaceholder(/Připomínka vyzvednutí|Zakázka se přepne/).first(), "Hotovo k vyzvednutí");
  await pauza(page, 2500);
  await dokonci("pripraveno-k-vyzvednuti");
});
