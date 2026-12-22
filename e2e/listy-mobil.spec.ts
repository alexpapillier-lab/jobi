import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Spodní lišty stránek na telefonu (390 × 844) nesmí zůstat viset na jiné stránce.
 *
 * Navštívené stránky zůstávají namontované a jen se schovají přes
 * `display: none`. Lišta Skladu „Příjem zboží / Nový díl“ a lepivý pruh akcí
 * na kartě zákazníka se ale kreslí portálem do `document.body`, tedy mimo
 * schovaný kontejner – po odchodu ze Skladu tak lišta zůstávala ležet nad
 * Zakázkami, Zákazníky, Fakturami, Statistikami i Nastavením, překrývala
 * obsah a brala dotyky.
 */
const TELEFON = { width: 390, height: 844 };

const JINE_STRANKY = ["orders", "customers", "devices", "invoices", "statistics", "settings"] as const;

async function naStranku(page: Page, stranka: string) {
  await page.evaluate(
    (p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })),
    stranka,
  );
  await expect(page.locator(`[data-tour="page-${stranka}"]`)).toBeVisible({ timeout: 30_000 });
}

/** Co leží pod prstem v místě, kde lišta byla – nesmí to být lišta. */
async function nicNelezi(page: Page, selektor: string, bod: { x: number; y: number }) {
  const zasah = await page.evaluate(
    ([s, x, y]) => !!document.elementFromPoint(x as number, y as number)?.closest(s as string),
    [selektor, bod.x, bod.y] as const,
  );
  expect(zasah, `v místě lišty ${selektor} nesmí lišta brát dotyky`).toBe(false);
}

test("telefon: lišta Skladu je jen na Skladu", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(TELEFON);
  await prihlasSe(page);

  const lista = page.locator(".sk-lista");
  // Bez návštěvy Skladu lišta vůbec neexistuje.
  await expect(lista).toHaveCount(0);

  await naStranku(page, "inventory");
  await expect(lista).toBeVisible({ timeout: 30_000 });
  await expect(lista.getByRole("button", { name: "Příjem zboží" })).toBeInViewport();
  await expect(lista.getByRole("button", { name: "Nový díl" })).toBeInViewport();
  const b = (await lista.boundingBox())!;
  const stred = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };

  for (const stranka of JINE_STRANKY) {
    await naStranku(page, stranka);
    await expect(page.locator('[data-tour="page-inventory"]')).toBeHidden();
    await expect(lista, `lišta Skladu nesmí být na stránce ${stranka}`).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Příjem zboží" })).toHaveCount(0);
    await nicNelezi(page, ".sk-lista", stred);
  }

  // Návrat na Sklad: lišta je zpátky a funguje.
  await naStranku(page, "inventory");
  await expect(lista).toBeVisible();
  await lista.getByRole("button", { name: "Příjem zboží" }).click();
  await expect(page.getByRole("dialog", { name: "Příjem zboží" })).toBeVisible();
});

test("telefon: lepivý pruh karty zákazníka je jen na Zákaznících", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  const jmeno = testovaciJmeno("Lišta Mobilní");
  await zalozZakazku(page, { zakaznik: jmeno, zarizeni: "Telefon (lišty mobil)" });

  await page.setViewportSize(TELEFON);
  await naStranku(page, "customers");
  await page.getByPlaceholder("Jméno, telefon, IČO, zařízení…").fill(jmeno);
  await page.locator(`.zk-radek:visible:has-text("${jmeno}")`).first().click();

  const pruh = page.locator("[data-lepive-akce]");
  await expect(pruh).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("body")).toHaveAttribute("data-zakaznik-karta", "");
  const b = (await pruh.boundingBox())!;
  const stred = { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };

  // Odchod s otevřenou kartou: pruh zmizí a plovoucí tlačítko nové zakázky se vrátí.
  await naStranku(page, "orders");
  await expect(pruh).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-zakaznik-karta", "");
  await nicNelezi(page, "[data-lepive-akce]", stred);
  await expect(page.locator('[data-tour="orders-fab"]')).toBeVisible();

  await naStranku(page, "inventory");
  await expect(pruh).toHaveCount(0);
  await expect(page.locator(".sk-lista")).toBeVisible({ timeout: 30_000 });

  // Zpátky na Zákazníky: karta je pořád otevřená i s pruhem, lišta Skladu pryč.
  await naStranku(page, "customers");
  await expect(pruh).toBeVisible();
  await expect(page.locator(".sk-lista")).toHaveCount(0);
});
