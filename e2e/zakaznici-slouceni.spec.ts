import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { nahodnyTelefon, prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Zákazníci P2: sloučení duplicitní karty (náhled, přesun zakázky, historie),
 * štítky (založení s barvou, filtr) a export CSV jen pro vlastníka/správce.
 * Oprávnění a izolaci servisů na serveru hlídá supabase/tests/zakaznici_slouceni.sql.
 */
test.describe.configure({ mode: "serial" });

/** Otevřené okno se zákazníkem. Stejně pojmenovaná pole má i nová zakázka, která zůstává v DOM. */
const formular = (page: Page) => page.locator('[data-upravy-zakaznika="otevreno"]');

const HLEDANI = "Jméno, telefon, IČO, zařízení…";
const jmeno = testovaciJmeno("Zkušební Slučovaný");
const telefon = nahodnyTelefon();
const zarizeni = `Mixér ${Date.now().toString(36)}`;
const stitek = `E2E štítek ${Date.now().toString(36)}`;
/** E-mail jen pro tenhle běh – stejný e-mail na kartách z dřívějších běhů by byl taky „duplicita“. */
const email = `slucovany-${Date.now().toString(36)}@example.com`;

async function naZakazniky(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));
  await expect(page.getByPlaceholder(HLEDANI)).toBeVisible({ timeout: 30_000 });
}

const radky = (page: Page, text: string) => page.locator(`.zk-radek:visible:has-text("${text}")`);
const karta = (page: Page) => page.locator("[data-karta-zakaznika]:visible").first();
const okno = (page: Page) => page.locator("[data-slouceni]");

async function novyZakaznik(page: Page, udaje: { jmeno: string; telefon?: string; email?: string }) {
  await page.locator("[data-novy-zakaznik]:visible").click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "otevreno");
  await formular(page).getByLabel("Jméno a příjmení").fill(udaje.jmeno);
  if (udaje.telefon) await formular(page).getByLabel("Telefon").fill(udaje.telefon);
  if (udaje.email) await formular(page).getByLabel("E-mail").fill(udaje.email);
  await page.getByRole("button", { name: "Založit zákazníka" }).click();
  await expect(karta(page).getByRole("heading", { name: udaje.jmeno })).toBeVisible({ timeout: 20_000 });
}

test("duplicita: sloučení z upozornění přesune zakázku, převezme telefon a zapíše se do historie", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  // Karta A: z příjmu zakázky (telefon + zakázka se zařízením).
  await zalozZakazku(page, { zakaznik: jmeno, zarizeni, telefon });
  await naZakazniky(page);
  // Karta B: stejné jméno, bez telefonu, s e-mailem → možná duplicita.
  await novyZakaznik(page, { jmeno, email });

  const pruh = karta(page).locator("[data-duplicita]");
  await expect(pruh).toBeVisible({ timeout: 20_000 });
  await pruh.locator("[data-sloucit-duplicitu]").click();

  await expect(okno(page)).toHaveAttribute("data-slouceni", "otevreno");
  await expect(okno(page).locator("[data-cil-slouceni]")).toContainText(email);
  await expect(okno(page).locator("[data-nahled-presunu]")).toContainText("1 zakázka", { timeout: 20_000 });
  // Telefon má jen zdrojová karta → převezme se, není co vybírat.
  await expect(okno(page).locator('[data-pole-slouceni="phone"]')).toContainText("převezme se");
  await okno(page).locator("[data-potvrdit-slouceni]").click();

  await expect(page.getByText(/^Sloučeno\. Přešlo: 1 zakázka/).first()).toBeVisible({ timeout: 20_000 });
  await expect(okno(page)).toHaveAttribute("data-slouceni", "zavreno");
  const tel = telefon.replace(/[^\d+]/g, "");
  await expect(karta(page).locator(`a[href="tel:${tel}"]`).first()).toBeVisible({ timeout: 20_000 });
  await expect(karta(page)).toContainText(email);
  await expect(karta(page)).toContainText(zarizeni);
  await expect(karta(page).locator("[data-duplicita]")).toHaveCount(0);
  await karta(page).locator("summary", { hasText: "Historie změn karty" }).click();
  await expect(karta(page).locator("[data-historie-slouceni]")).toContainText("Sloučeno s kartou");

  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await expect(radky(page, jmeno)).toHaveCount(1, { timeout: 20_000 });
});

test("štítky: založení s barvou, štítek v seznamu, filtr podle štítku a odebrání", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await radky(page, jmeno).first().click();
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible({ timeout: 20_000 });

  await karta(page).getByRole("button", { name: "+ Štítek" }).click();
  await page.getByLabel("Název nového štítku").fill(stitek);
  await page.getByRole("radio", { name: "Zelená" }).click();
  await page.getByRole("button", { name: "Založit a přiřadit" }).click();
  const naKarte = karta(page).locator(`[data-stitky-zakaznika] > [data-stitek="${stitek}"]`);
  await expect(naKarte).toBeVisible({ timeout: 20_000 });
  await expect(naKarte).toHaveAttribute("data-barva-stitku", "zelena");
  await page.keyboard.press("Escape");
  await expect(radky(page, jmeno).first().locator(`[data-stitek="${stitek}"]`)).toBeVisible();

  // Filtr podle štítku: bez hledání zůstane jen tahle karta.
  await page.getByPlaceholder(HLEDANI).fill("");
  await page.locator("[data-filtr-stitku]:visible").selectOption({ label: stitek });
  await expect(page.locator("[data-pocet-zakazniku]:visible")).toHaveText("Nalezeno 1");
  await expect(radky(page, jmeno)).toHaveCount(1);

  // Odebrání: filtr pak nic nenajde a nabídne zrušení.
  // V novém vzhledu Escape výš zavřel i panel s kartou – otevřít ji znovu.
  if (!(await naKarte.isVisible().catch(() => false))) {
    await radky(page, jmeno).first().click();
    await expect(naKarte).toBeVisible({ timeout: 20_000 });
  }
  await naKarte.getByRole("button", { name: `Odebrat štítek ${stitek}` }).click();
  await expect(page.locator("[data-prazdny-vysledek]:visible")).toContainText(`štítkem „${stitek}“`, { timeout: 20_000 });
  await page.getByRole("button", { name: "Všechny štítky" }).click();
  await expect(page.locator("[data-filtr-stitku]:visible")).toHaveValue("");
});

test("export CSV: vlastník stáhne všechny zákazníky, technik tlačítko nemá", async ({ page, browser }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  const [stazeni] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("[data-export-zakazniku]:visible").click(),
  ]);
  expect(stazeni.suggestedFilename()).toMatch(/^zakaznici-\d{4}-\d{2}-\d{2}\.csv$/);
  const obsah = await readFile(await stazeni.path(), "utf8");
  expect(obsah.startsWith("﻿Jméno;Telefon;E-mail")).toBe(true);
  expect(obsah).toContain(jmeno);
  await expect(page.getByText(/^Exportováno: /).first()).toBeVisible();

  const technik = await browser.newPage();
  await prihlasSe(technik, "technik");
  await naZakazniky(technik);
  await expect(technik.locator("[data-export-zakazniku]")).toHaveCount(0);
  await technik.close();
});

test("telefon: sloučení z nabídky ⋯ s výběrem karty, štítek a úklid", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await prihlasSe(page);
  await naZakazniky(page);

  const druhy = testovaciJmeno("Zkušební Druhá Karta");
  const druhyTelefon = nahodnyTelefon();
  await novyZakaznik(page, { jmeno: druhy, telefon: druhyTelefon });
  await page.getByRole("button", { name: "‹ Zákazníci" }).click();

  // Otevřít sloučenou kartu z prvního testu a přisloučit k ní druhou.
  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await radky(page, jmeno).first().click();
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Další akce", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Sloučit s jinou kartou…" }).click();
  await expect(okno(page)).toHaveAttribute("data-slouceni", "otevreno");
  await page.getByLabel("Najít kartu ke sloučení").fill(druhy);
  await okno(page).locator(".zk-slouceni-volba", { hasText: druhy }).click();

  // Obě karty mají jiné číslo → telefon a jméno se vybírají, druhé číslo půjde do poznámky.
  await expect(okno(page).locator('[data-pole-slouceni="phone"] input[type="radio"]')).toHaveCount(2);
  await expect(okno(page).locator("[data-druhy-telefon]")).toBeVisible();
  await expect(okno(page).locator("[data-nahled-presunu]")).toContainText("nic nepřejde", { timeout: 20_000 });
  const potvrdit = okno(page).locator("[data-potvrdit-slouceni]");
  await expect(potvrdit).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await potvrdit.click();

  await expect(page.getByText("Zákazníci sloučeni.", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(karta(page).locator("[data-poznamka-zakaznika]")).toContainText("Další telefon (sloučená karta)", { timeout: 20_000 });
  await page.getByRole("button", { name: "‹ Zákazníci" }).click();
  await page.getByPlaceholder(HLEDANI).fill(druhy);
  await expect(page.locator("[data-prazdny-vysledek]:visible")).toBeVisible({ timeout: 20_000 });

  // Štítek na telefonu.
  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await radky(page, jmeno).first().click();
  await karta(page).getByRole("button", { name: "+ Štítek" }).click();
  await page.getByLabel("Štítky zákazníka").getByText(stitek).click();
  await expect(karta(page).locator(`[data-stitky-zakaznika] > [data-stitek="${stitek}"]`)).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");

  // Úklid: sloučenou kartu smazat (zakázka zůstane bez karty).
  await page.getByRole("button", { name: "Další akce", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Smazat zákazníka…" }).click();
  await page.getByRole("button", { name: "Smazat", exact: true }).click();
  await expect(page.getByText("Zákazník smazán", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
});
