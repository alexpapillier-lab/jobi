import { test, expect, type Page, type Locator } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Kalendář na telefonu (iPhone, 390 × 844) a na počítači.
 *
 * Na telefonu se dřív nadpis „Kalendář“ lámal po písmenech, protože se
 * vedle něj do jednoho řádku tlačila všechna tlačítka, a u zakázky po
 * termínu se datum překrývalo s číslem zakázky. Hlídá se rozvržení
 * (nic nepřetéká do strany, nic se nepřekrývá, tlačítka mají 44 px)
 * a hlavní cesta: změna termínu panelem zespodu, Zpět, filtr a časová osa.
 */
test.describe.configure({ mode: "serial" });

const TELEFON = { width: 390, height: 844 };
let kod = "";

async function naKalendar(page: Page) {
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
      return page.locator('[data-testid="kalendar"]').isVisible().catch(() => false);
    }, { timeout: 45_000, message: "Kalendář se neotevřel." })
    .toBe(true);
}

async function rozbalBezTerminu(page: Page) {
  const prepinac = page.locator("[data-agenda-group-toggle]").first();
  await expect(prepinac).toBeVisible({ timeout: 30_000 });
  if ((await prepinac.getAttribute("aria-expanded")) !== "true") await prepinac.click();
  await expect(prepinac).toHaveAttribute("aria-expanded", "true");
}

const skupina = (radek: Locator) => radek.locator("xpath=ancestor::section[1]").getAttribute("aria-label");
const radekZakazky = (page: Page) => page.locator("[data-agenda-row]", { hasText: kod }).first();

/** Panel zespodu vyjíždí krátkou animací – počkat, až dosedne na spodní okraj. */
async function dosedlDolu(panel: Locator) {
  await expect
    .poll(async () => {
      const b = await panel.boundingBox();
      return b ? Math.round(Math.abs(b.y + b.height - TELEFON.height)) : 999;
    }, { timeout: 5_000, message: "panel musí ležet na spodním okraji obrazovky" })
    .toBeLessThanOrEqual(2);
}

async function nicNepretekaDoStrany(page: Page) {
  const sirka = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sirka, "stránka nesmí jít posouvat do strany").toBeLessThanOrEqual(TELEFON.width);
}

test("telefon: čitelná hlavička, termín panelem zespodu a Zpět", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  kod = await zalozZakazku(page, { zakaznik: testovaciJmeno("Kalendář mobil"), zarizeni: "Telefon (kalendář mobil)" });

  await page.setViewportSize(TELEFON);
  await naKalendar(page);

  // Nadpis na jednom řádku, ne po písmenech.
  const nadpis = page.locator('[data-testid="kalendar"] h1', { hasText: "Kalendář" });
  await expect(nadpis).toBeVisible();
  const n = (await nadpis.boundingBox())!;
  expect(n.height, "nadpis Kalendář se nesmí lámat").toBeLessThan(40);
  expect(n.width).toBeGreaterThan(90);
  await nicNepretekaDoStrany(page);

  // Bez termínu → tlačítko termínu na palec, uvnitř obrazovky.
  await rozbalBezTerminu(page);
  const tlacitko = page.locator(`[aria-label="Změnit termín ${kod}"]`).first();
  await tlacitko.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const t = (await tlacitko.boundingBox())!;
  expect(t.width).toBeGreaterThanOrEqual(44);
  expect(t.height).toBeGreaterThanOrEqual(44);
  expect(t.x + t.width).toBeLessThanOrEqual(TELEFON.width);

  // Čas a číslo zakázky v řádku se nepřekrývají.
  const radek = radekZakazky(page);
  const cas = (await radek.locator(".kl-cas").boundingBox())!;
  const cislo = (await radek.locator(".kl-kod").first().boundingBox())!;
  expect(cas.x + cas.width, "čas a číslo zakázky se nesmí překrývat").toBeLessThanOrEqual(cislo.x);

  // Změnit termín = panel zespodu přes celou šířku.
  await tlacitko.click();
  const panel = page.getByRole("dialog", { name: "Změnit termín" });
  await expect(panel).toBeVisible();
  await dosedlDolu(panel);
  const p = (await panel.boundingBox())!;
  expect(Math.round(p.width)).toBeGreaterThanOrEqual(TELEFON.width - 2);
  await panel.getByRole("button", { name: "Zítra 10:00" }).click();
  await expect(panel).toBeHidden();

  await expect.poll(() => skupina(radekZakazky(page)), { timeout: 20_000 }).toMatch(/^Zítra/);
  await nicNepretekaDoStrany(page);

  // Zpět vrátí původní stav (bez termínu).
  await page.getByRole("button", { name: "Zpět", exact: true }).first().click();
  await rozbalBezTerminu(page);
  await expect.poll(() => skupina(radekZakazky(page)), { timeout: 20_000 }).toBe("Bez termínu");
});

test("telefon: filtr zespodu, souhrn a časová osa po dnech", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  await page.setViewportSize(TELEFON);
  await naKalendar(page);

  const filtr = page.locator('[data-tour="calendar-filtr"]');
  await expect(filtr).toHaveAttribute("aria-label", "Filtr statusů");
  await filtr.click();
  const okno = page.getByRole("dialog", { name: "Filtr statusů" });
  await expect(okno).toBeVisible();
  await dosedlDolu(okno);
  await okno.getByRole("button", { name: "Všechny", exact: true }).click();
  await okno.getByRole("button", { name: /^Zobrazit/ }).click();
  await expect(okno).toBeHidden();
  // Upravený filtr je na tlačítku vidět.
  await expect(filtr).toHaveAttribute("aria-label", /upraven/);
  await filtr.click();
  await okno.getByRole("button", { name: "Rozpracované", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
  await expect(filtr).toHaveAttribute("aria-label", "Filtr statusů");

  // Souhrn: „Bez termínu“ rozbalí skupinu.
  const cip = page.getByRole("group", { name: "Souhrn" }).getByRole("button", { name: /Bez termínu/ });
  if (await cip.isVisible().catch(() => false)) {
    await cip.click();
    await expect(page.locator("[data-agenda-group-toggle]").first()).toHaveAttribute("aria-expanded", "true");
  }

  // Časová osa: dny pod sebou, ne tabulka do strany.
  await page.locator('[data-tour="calendar-pohled-osa"]').click();
  await page.getByRole("group", { name: "Měřítko časové osy" }).getByRole("button", { name: "Týden" }).click();
  // Starý vzhled: seznam dnů se skupinou „dnes“. Nový: pás dnů s vyznačeným dneškem.
  await expect(page.locator('[data-testid="kalendar"] :is(.kl-skupina--dnes, [class*="osa-"][class*="--dnes"])').first()).toBeVisible();
  await nicNepretekaDoStrany(page);
  await page.locator('[data-tour="calendar-pohled-agenda"]').click();
});

test("počítač: bublina termínu, +1 den a čitelný štítek stavu", async ({ page }) => {
  test.setTimeout(150_000);
  expect(kod, "zakázka z prvního testu").toBeTruthy();
  await prihlasSe(page);
  await naKalendar(page);
  await rozbalBezTerminu(page);

  await page.locator(`[aria-label="Změnit termín ${kod}"]`).first().click();
  const bublina = page.getByRole("dialog", { name: "Změnit termín" });
  await expect(bublina).toBeVisible();
  expect((await bublina.boundingBox())!.width).toBeLessThan(500);
  await bublina.getByRole("button", { name: "Zítra 10:00" }).click();
  await expect.poll(() => skupina(radekZakazky(page)), { timeout: 20_000 }).toMatch(/^Zítra/);

  await radekZakazky(page).getByRole("button", { name: `Posunout ${kod} o den` }).click();
  await expect.poll(() => skupina(radekZakazky(page)), { timeout: 20_000 }).not.toMatch(/^Zítra|Bez termínu|Po termínu/);

  // Štítek stavu má čitelný kontrast (dřív světlá barva stavu na světlém podkladu).
  const kontrast = await radekZakazky(page).locator(".ui-stav-stitek").first().evaluate((el) => {
    const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
    const jas = ([r, g, b]: number[]) => {
      const k = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * k(r) + 0.7152 * k(g) + 0.0722 * k(b);
    };
    const cs = getComputedStyle(el);
    const [r, g, b, a = 1] = rgb(cs.backgroundColor);
    // Průhledný podklad štítku leží na bílém řádku.
    const podklad = [r, g, b].map((c) => c * a + 255 * (1 - a));
    const [x, y] = [jas(rgb(cs.color)), jas(podklad)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  });
  expect(kontrast, "kontrast textu štítku stavu").toBeGreaterThanOrEqual(4.5);
});
