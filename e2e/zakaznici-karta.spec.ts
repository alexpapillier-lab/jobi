import { test, expect, type Page } from "@playwright/test";
import { nahodnyTelefon, prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Zákazníci po redesignu: nový zákazník z adresáře, hledání bez háčků
 * a podle zařízení, filtry, karta s rychlými akcemi, mazání a telefon.
 *
 * Mazání: bez práva „Správa zákazníků“ ho RLS tiše odmítne (PostgREST vrátí
 * 200 a prázdné pole). Aplikace dřív v tu chvíli hlásila „Zákazník smazán“
 * a kartu schovala, i když v databázi zůstala.
 */
test.describe.configure({ mode: "serial" });

/** Otevřené okno se zákazníkem. Stejně pojmenovaná pole má i nová zakázka, která zůstává v DOM. */
const formular = (page: Page) => page.locator('[data-upravy-zakaznika="otevreno"]');

const HLEDANI = "Jméno, telefon, IČO, zařízení…";
const jmeno = testovaciJmeno("Zkušební Žluťoučký");
const telefon = nahodnyTelefon();
const zarizeni = `Kávovar ${Date.now().toString(36)}`;
/** Zákazník z příjmu zakázky (příjem s telefonem existující karty ji nepřipojí bez potvrzení). */
const jmenoZPrijmu = testovaciJmeno("Zkušební Šťastný");
const telefonZPrijmu = nahodnyTelefon();

async function naZakazniky(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));
  await expect(page.getByPlaceholder(HLEDANI)).toBeVisible({ timeout: 30_000 });
}

const radek = (page: Page, text: string) => page.locator(`.zk-radek:visible:has-text("${text}")`).first();
const karta = (page: Page) => page.locator("[data-karta-zakaznika]:visible").first();

test("nový zákazník z adresáře, poznámka nahoře na kartě a odkaz na zavolání", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);

  await page.locator("[data-novy-zakaznik]:visible").click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "otevreno");
  await formular(page).getByLabel("Jméno a příjmení").fill(jmeno);
  await formular(page).getByLabel("Telefon").fill(telefon);
  await formular(page).getByLabel("Informace").fill("Volat až po 16. hodině (E2E)");
  await page.getByRole("button", { name: "Založit zákazníka" }).click();

  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible({ timeout: 20_000 });
  await expect(karta(page).locator("[data-poznamka-zakaznika]")).toContainText("Volat až po 16. hodině (E2E)");
  const tel = telefon.replace(/[^\d+]/g, "");
  await expect(karta(page).locator(`a[href="tel:${tel}"]`).first()).toBeVisible();

  // Stejný telefon podruhé: místo holé chyby nabídne existující kartu.
  // V novém vzhledu je karta v panelu přes seznam – nejdřív ho zavřít.
  const panel = page.locator("[data-panel-zaznamu]");
  if (await panel.isVisible().catch(() => false)) {
    await panel.getByRole("button", { name: /^Zavřít / }).click();
    await expect(panel).toBeHidden();
  }
  await page.locator("[data-novy-zakaznik]:visible").click();
  await formular(page).getByLabel("Jméno a příjmení").fill(`${jmeno} druhý`);
  await formular(page).getByLabel("Telefon").fill(telefon);
  await page.getByRole("button", { name: "Založit zákazníka" }).click();
  await expect(page.getByText("Tento telefon už má")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Otevřít kartu" }).click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "zavreno");
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible();
});

test("hledání bez háčků, podle zařízení a filtr otevřené zakázky", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await zalozZakazku(page, { zakaznik: jmenoZPrijmu, zarizeni, telefon: telefonZPrijmu });

  await naZakazniky(page);
  const hledani = page.getByPlaceholder(HLEDANI);

  // „zkusebni stastny“ musí najít „Zkušební Šťastný“ – na telefonu se píše bez háčků.
  await hledani.fill("zkusebni stastny " + jmenoZPrijmu.split(" ").pop());
  await expect(radek(page, jmenoZPrijmu)).toBeVisible({ timeout: 20_000 });

  // Podle zařízení: řádek řekne, proč se zákazník našel.
  await hledani.fill(zarizeni);
  await expect(radek(page, jmenoZPrijmu)).toContainText(`zařízení: ${zarizeni}`, { timeout: 20_000 });

  // Filtr „Otevřená zakázka“ ho nechá (zakázka je čerstvě přijatá), „Bez telefonu“ ne.
  await page.locator('[data-filtr="otevrena"]:visible').click();
  await expect(radek(page, jmenoZPrijmu)).toBeVisible();
  await page.locator('[data-filtr="bez_telefonu"]:visible').click();
  await expect(page.locator("[data-prazdny-vysledek]:visible")).toContainText("Bez telefonu");
  await page.getByRole("button", { name: "Zrušit filtr" }).click();
  await expect(radek(page, jmenoZPrijmu)).toBeVisible();

  // Karta: otevřená zakázka a zařízení.
  await radek(page, jmenoZPrijmu).click();
  await expect(karta(page)).toContainText("Otevřené zakázky", { timeout: 20_000 });
  await expect(karta(page)).toContainText(zarizeni);
});

test("telefon: seznam, karta přes celou obrazovku s lepivými akcemi a úpravy s Uložit na očích", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prihlasSe(page);
  await naZakazniky(page);

  const sirka = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await sirka()).toBeLessThanOrEqual(0);

  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await radek(page, jmeno).click();

  // Karta místo seznamu: bez pole hledání, se „‹ Zákazníci“.
  await expect(page.getByPlaceholder(HLEDANI)).toBeHidden();
  await expect(page.getByRole("button", { name: "‹ Zákazníci" })).toBeVisible();
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible();
  expect(await sirka()).toBeLessThanOrEqual(0);

  // Lepivý pruh nad spodní navigací, plovoucí tlačítka schovaná.
  const pruh = page.locator("[data-lepive-akce]");
  await expect(pruh).toBeVisible();
  await expect(pruh.getByRole("button", { name: "+ Zakázka" })).toBeInViewport();
  await expect(pruh.locator("a", { hasText: "Volat" })).toHaveAttribute("href", /^tel:\+420/);
  await expect(page.locator('[data-tour="orders-fab"]')).toBeHidden();

  // Úpravy jako list: Uložit je vidět bez posouvání.
  await page.locator('[data-tour="customers-upravit"]:visible').click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "otevreno");
  await expect(page.getByRole("button", { name: "Uložit" })).toBeInViewport();
  await page.getByRole("button", { name: "Zrušit" }).last().click();
  await expect(page.locator("[data-upravy-zakaznika]")).toHaveAttribute("data-upravy-zakaznika", "zavreno");

  // Zpět na seznam: pruh zmizí, hledání zůstane.
  await page.getByRole("button", { name: "‹ Zákazníci" }).click();
  await expect(page.locator("[data-lepive-akce]")).toHaveCount(0);
  await expect(page.getByPlaceholder(HLEDANI)).toHaveValue(jmeno);
});

test("mazání odmítnuté databází nehlásí „Zákazník smazán“ a karta zůstane", async ({ page }) => {
  await prihlasSe(page);
  await naZakazniky(page);
  await page.getByPlaceholder(HLEDANI).fill(jmeno);
  await radek(page, jmeno).click();
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible({ timeout: 20_000 });

  // Přesně to, co vrátí PostgREST, když RLS mazání nepustí: 200 a prázdné pole.
  const jeZakaznici = (u: URL) => u.pathname.endsWith("/rest/v1/customers");
  await page.route(
    jeZakaznici,
    async (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    },
  );
  await karta(page).getByRole("button", { name: "Další akce" }).click();
  await page.getByRole("menuitem", { name: "Smazat zákazníka…" }).click();
  await page.getByRole("button", { name: "Smazat", exact: true }).click();

  await expect(page.getByText("Zákazník se nesmazal").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Zákazník smazán", { exact: true })).toHaveCount(0);
  await expect(karta(page).getByRole("heading", { name: jmeno })).toBeVisible();
  await expect(radek(page, jmeno)).toBeVisible();

  // Skutečné smazání projde a zákazník zmizí (zároveň úklid po testu).
  await page.unroute(jeZakaznici);
  await karta(page).getByRole("button", { name: "Další akce" }).click();
  await page.getByRole("menuitem", { name: "Smazat zákazníka…" }).click();
  await page.getByRole("button", { name: "Smazat", exact: true }).click();
  await expect(page.getByText("Zákazník smazán", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(radek(page, jmeno)).toHaveCount(0);
});
