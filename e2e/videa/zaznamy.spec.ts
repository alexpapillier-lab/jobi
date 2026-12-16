import { test, expect, type Page } from "@playwright/test";
import { popisDoOdkazu } from "../../src/lib/diagnosticPhotoWatermark";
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
  // Nový stav v hlavičce – render ho zvýrazní.
  await z.znacka(`${id}-stav`, hlavicka.getByRole("button", { name: new RegExp(`^${na}`) }).first());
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
    const stitek = page.locator("button[aria-pressed]").filter({ hasText: /^Výměna displeje/ }).first();
    await expect(stitek).toBeVisible();
    await stitek.scrollIntoViewIfNeeded();
    await z.pauza(600);
    await z.znacka("cenik-pred", stitek.locator("xpath=.."));
    await z.klik(stitek, "cenik");
    await z.pauza(900);
    await z.znacka("cenik-po", stitek.locator("xpath=.."));
    await z.znacka("cenik-souhrn", page.getByText(/^1 oprava · /).first());
    if (await bezPrirazeni.isVisible().catch(() => false)) await z.klik(bezPrirazeni);
    await z.pauza(500);
    await z.klik(page.getByRole("button", { name: "Vytvořit zakázku" }), "vytvorit");

    // Detail
    const podnadpis = page.getByText(new RegExp(`^${zakaznik} · `)).first();
    await expect(podnadpis).toBeVisible({ timeout: 30_000 });
    await z.pauza(1200);
    const karta = page.getByText(/Předpokládaná cena/).filter({ visible: true }).first().locator("xpath=ancestor::*[.//*[normalize-space()='Zařízení']][1]");
    await z.znacka("detail", hlavickaDetailu(page, zakaznik));
    await z.znacka("predpokladana-cena", karta);
    await z.znacka("predpokladana-cena-text", page.getByText(/Předpokládaná cena/).filter({ visible: true }).first());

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
    await z.znacka("zaruka-text", zaruka);
    await z.pauza(600);
    await z.konec();
  } finally {
    await uklidZakaznika(browser, stav, zakaznik);
  }
});

/**
 * Fotky z telefonu přes QR: počítač s detailem zakázky a vedle telefon, který
 * otevře odkaz z QR kódu (capture.appjobi.com) a vyfotí zařízení. Kamera
 * telefonu je falešná – přehrává fotku e2e/videa/fotky/iphone-13.jpg –, ale
 * stránka i nahrání jsou skutečné a fotka se v zakázce objeví sama.
 */
test("záznam: fotky z telefonu", async ({ browser }) => {
  const zakaznik = "Tomáš Ukázka";
  await uklidZakaznika(browser, stav, zakaznik);
  try {
    // Zakázka vznikne mimo záznam (přes záznam by šlo jen o zbytečné snímky).
    const z = await Zaznam.zacni(browser, stav, "fotky-z-telefonu");
    const { page } = z;
    await page.goto("/");
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 60_000 });
    await zajistiDemoServis(page);
    await expect(page.getByText("Načítání zakázek")).toHaveCount(0, { timeout: 60_000 });
    await page.getByRole("button", { name: "+ Nová zakázka" }).click();
    await page.getByPlaceholder("Jan Novák").fill(zakaznik);
    await page.getByPlaceholder("+420 777 123 456").fill(vymyslenyTelefon());
    const bezPrirazeni = page.getByRole("button", { name: /Ne, pokračovat bez přiřazení/ });
    if (await bezPrirazeni.isVisible().catch(() => false)) await bezPrirazeni.click();
    await page.getByPlaceholder("Název nebo typ zařízení…").first().fill("iPhone 13");
    await page.keyboard.press("Escape").catch(() => {});
    const stitek = page.locator("button[aria-pressed]").filter({ hasText: /^Výměna displeje/ }).first();
    if (await stitek.isVisible().catch(() => false)) await stitek.click();
    if (await bezPrirazeni.isVisible().catch(() => false)) await bezPrirazeni.click();
    await page.getByRole("button", { name: "Vytvořit zakázku" }).click();
    const podnadpis = page.getByText(new RegExp(`^${zakaznik} · `)).first();
    await expect(podnadpis).toBeVisible({ timeout: 30_000 });
    // Číslo zakázky z hlavičky detailu (nejbližší předek podnadpisu, který ho obsahuje).
    const cislo = await podnadpis.evaluate((el) => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const m = e.textContent?.match(/[A-Z]{1,4}\d{6,}/);
        if (m) return m[0];
      }
      return "";
    });

    // Diagnostika s fotkami: sbalitelná karta v detailu.
    const hlavicka = page.locator("button[aria-controls]", { hasText: /^Diagnostika/ }).first();
    await hlavicka.scrollIntoViewIfNeeded();
    if ((await hlavicka.getAttribute("aria-expanded")) !== "true") await hlavicka.click();
    const fotkyPred = page.getByText("Fotky před", { exact: true }).first().locator("xpath=..");
    await fotkyPred.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 120);
    await z.pauza(1200);
    const karta = page.locator("#detail-diagnostika");
    await z.znacka("start", karta);
    await z.znacka("fotky-pred", fotkyPred);

    // QR kód
    const odkaz = page.waitForResponse((r) => r.url().includes("/functions/v1/capture-create-token") && r.request().method() === "POST");
    await z.klik(fotkyPred.getByRole("button", { name: "Vyfotit z telefonu" }), "qr-otevrit");
    const data = (await (await odkaz).json()) as { url?: string };
    if (!data.url) throw new Error("Edge funkce nevrátila odkaz pro focení.");
    const okno = page.getByRole("dialog", { name: "Vyfotit z telefonu" });
    await expect(okno.locator("img").first()).toBeVisible();
    await z.pauza(500);
    await z.znacka("qr", okno.locator("img").first());
    await z.znacka("qr-okno", okno.locator("> div").first());

    // Telefon „naskenuje“ QR: otevře stejný odkaz jako QR kód.
    const tel = await z.zacniTelefon(browser);
    await z.znacka("telefon-start");
    await tel.page.goto(popisDoOdkazu(data.url, { cislo, servis: "Servis Novák" }));
    await expect(tel.page.locator("#screen-camera.active")).toBeVisible({ timeout: 30_000 });
    await tel.pauza(1500);
    await tel.znacka("telefon-kamera");

    // Na počítači se okno s QR zavře – fotka přijde rovnou do zakázky.
    await z.klik(okno.getByRole("button", { name: /^Zavřít/ }), "qr-zavrit");
    await z.pauza(300);
    // Po zavření okna stránka odskočí – fotky vrátit doprostřed, ať je vidět, jak fotka přibude.
    await fotkyPred.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await z.pauza(900);
    await z.znacka("ceka", fotkyPred);

    await tel.klik(tel.page.locator("#shutterBtn"), "spoust");
    await expect(tel.page.locator("#previewOverlay")).toBeVisible();
    await tel.pauza(900);
    await tel.znacka("nahled");
    await tel.klik(tel.page.locator("#uploadBtn"), "odeslat");
    await expect(tel.page.locator("#screen-success.active")).toBeVisible({ timeout: 45_000 });
    await tel.znacka("odeslano");

    const fotka = fotkyPred.locator('img[alt^="Fotka před"]').first();
    await expect(fotka).toBeVisible({ timeout: 45_000 });
    await z.pauza(300);
    await z.znacka("fotka", fotka);
    await z.znacka("fotka-blok", fotkyPred);
    await z.pauza(1500);

    // Fotka ve velkém i s popiskem zakázky.
    await z.klik(fotka, "fotka-otevrit");
    const lightbox = page.getByRole("dialog").filter({ has: page.locator('img[alt^="Diagnostika"]') }).first();
    await expect(lightbox.locator('img[alt^="Diagnostika"]')).toBeVisible({ timeout: 30_000 });
    await z.pauza(900);
    await z.znacka("lightbox", lightbox.locator('img[alt^="Diagnostika"]'));
    await z.pauza(1800);
    await z.znacka("konec");
    await tel.konec();
    // Úklid fotky (smaže ji i z úložiště); zakázku smaže uklidZakaznika.
    await page.keyboard.press("Escape");
    await fotka.locator("xpath=..").getByRole("button", { name: "×" }).click().catch(() => {});
    await z.pauza(1500);
    await z.konec();
  } finally {
    await uklidZakaznika(browser, stav, zakaznik);
  }
});
