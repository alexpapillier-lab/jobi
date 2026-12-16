import { test, expect, type Page } from "@playwright/test";
import { prihlaseni, uklidZakaznika, vymyslenyTelefon, zajistiDemoServis } from "./natoceni";
import { Zaznam } from "./zaznam";

/**
 * Záznamy pro produkční videa (video/ – Remotion). Tady se jen natáčí skutečná
 * aplikace v ukázkovém servisu a značí se časy a prvky; střih, kamera, titulky
 * a formáty jsou ve scénářích ve video/scenare/. Id značek a kliknutí musí
 * sedět se scénářem.
 * Jména zákazníků jsou vymyšlená, telefony z řady 777 000 xxx.
 */
test.describe.configure({ mode: "serial" });
test.skip(!process.env.E2E_PASSWORD, "Záznamy se točí jen s E2E_PASSWORD (workflow Videa do nápovědy).");

let stav: Awaited<ReturnType<typeof prihlaseni>>;
test.beforeAll(async ({ browser }) => {
  stav = await prihlaseni(browser);
});

/** Hlavička otevřeného detailu (s přepínačem stavu). */
function hlavickaDetailu(page: Page, zakaznik: string) {
  return page.getByText(new RegExp(`^${zakaznik} · `)).filter({ visible: true }).first().locator("xpath=ancestor::*[.//button][1]");
}

async function prepniStav(z: Zaznam, zakaznik: string, ze: RegExp, na: string, id: string) {
  const hlavicka = hlavickaDetailu(z.page, zakaznik);
  await z.klik(hlavicka.getByRole("button", { name: ze }).first(), `${id}-otevrit`);
  await z.pauza(400);
  await z.klik(z.page.getByRole("button", { name: na, exact: true }).first(), id);
  await z.pauza(900);
  await z.znacka(`${id}-hotovo`, hlavicka);
}

test("záznam: první zakázka", async ({ browser }) => {
  const zakaznik = "Jana Ukázková";
  await uklidZakaznika(browser, stav, zakaznik);
  try {
    const z = await Zaznam.zacni(browser, stav, "prvni-zakazka");
    const { page } = z;
    await page.goto("/");
    const nova = page.getByRole("button", { name: "+ Nová zakázka" });
    await expect(nova).toBeVisible({ timeout: 60_000 });
    await zajistiDemoServis(page);
    await expect(page.getByText("Načítání zakázek")).toHaveCount(0, { timeout: 60_000 });
    await z.pauza(600);
    await z.znacka("seznam", page.locator("main").first());

    // Příjem
    await z.klik(nova, "nova");
    const jmeno = page.getByPlaceholder("Jan Novák");
    await expect(jmeno).toBeVisible();
    await z.pauza(400);
    const formular = jmeno.locator("xpath=ancestor::*[.//button[normalize-space()='Vytvořit zakázku']][1]");
    await z.znacka("formular", formular);
    await z.napis(jmeno, zakaznik, "jmeno");
    await z.napis(page.getByPlaceholder("+420 777 123 456"), vymyslenyTelefon(), "telefon");
    const bezPrirazeni = page.getByRole("button", { name: /Ne, pokračovat bez přiřazení/ });
    if (await bezPrirazeni.isVisible().catch(() => false)) await z.klik(bezPrirazeni);
    const zarizeni = page.getByPlaceholder("Název nebo typ zařízení…").first();
    await z.napis(zarizeni, "iPhone 13", "zarizeni");
    await z.pauza(500);
    // Našeptávač zařízení: vybrat model, jak to dělá servis (a seznam zmizí).
    const navrh = page.getByText("Apple iPhone 13", { exact: true }).first();
    if (await navrh.isVisible().catch(() => false)) {
      await z.klik(navrh, "zarizeni-navrh");
      await z.pauza(400);
    }
    const stitek = page.locator("button[aria-pressed]").filter({ hasText: /^Výměna displeje/ }).first();
    await expect(stitek).toBeVisible();
    await stitek.scrollIntoViewIfNeeded();
    await z.pauza(300);
    await z.znacka("cenik-pred", stitek.locator("xpath=.."));
    await z.klik(stitek, "cenik");
    await z.pauza(500);
    await z.znacka("cenik-po", stitek.locator("xpath=.."));
    if (await bezPrirazeni.isVisible().catch(() => false)) await z.klik(bezPrirazeni);
    await z.klik(page.getByRole("button", { name: "Vytvořit zakázku" }), "vytvorit");

    // Detail
    const podnadpis = page.getByText(new RegExp(`^${zakaznik} · `)).first();
    await expect(podnadpis).toBeVisible({ timeout: 30_000 });
    await z.pauza(1200);
    const karta = page.getByText(/Předpokládaná cena/).first().locator("xpath=ancestor::*[.//*[normalize-space()='Zařízení']][1]");
    await z.znacka("detail", hlavickaDetailu(page, zakaznik));
    await z.znacka("predpokladana-cena", karta);

    await prepniStav(z, zakaznik, /Přijato/, "Oprava", "oprava");

    const celkem = page.getByText("Celková cena oprav").first();
    await celkem.scrollIntoViewIfNeeded();
    await z.pauza(700);
    await z.znacka("cena", celkem.locator("xpath=ancestor::*[.//*[normalize-space()='Provedené opravy']][1]"));
    await expect(page.getByText(/3\s?490,00\s?Kč/).first()).toBeVisible();

    await prepniStav(z, zakaznik, /Oprava/, "Připraveno", "pripraveno");
    await prepniStav(z, zakaznik, /Připraveno/, "Dokončeno", "dokonceno");

    const zaruka = page.getByText(/Záruka na opravu do/).first();
    await zaruka.scrollIntoViewIfNeeded();
    await z.pauza(900);
    await z.znacka("zaruka", zaruka.locator("xpath=ancestor::*[.//*[normalize-space()='Zařízení']][1]"));
    await z.pauza(600);
    await z.konec();
  } finally {
    await uklidZakaznika(browser, stav, zakaznik);
  }
});
