import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nastavení → SMS: průvodce zapojením iPhonu od přípravy po odpověď na zkušební SMS. */
type Zk = Record<string, unknown> | null;
type Svet = { brany: Record<string, unknown>[]; zkouska: Zk; kody: number; odeslano: Record<string, unknown>[] };
const brana = (z: Record<string, unknown> = {}) => ({ branch_id: null, cislo: "+420601000691", sparovano: true, zarizeni: "iPhone", naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0, ...z });
const zkouska = (z: Record<string, unknown> = {}) => ({ telefon: "+420601000611", status: "accepted", chyba_kod: null, kdy: new Date().toISOString(), stari_s: 2, vyzvednuto: false, odpoved: false, ...z });

async function otevri(page: Page, svet: Partial<Svet> = {}, adresa = "/?iphone-sms=1") {
  const s: Svet = { brany: [], zkouska: null, kody: 0, odeslano: [], ...svet };
  await pripojBackend(page, vytvorData(5) as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route(/\/rest\/v1\/rpc\/sms_bran(y_prehled|a_zaloz|a_zkouska|a_zkouska_stav)(\?|$)/, async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const co = new URL(r.request().url()).pathname.split("/").pop();
    const telo = r.request().postDataJSON() as Record<string, unknown>;
    let odpoved: unknown = null;
    if (co === "sms_brany_prehled") odpoved = s.brany;
    if (co === "sms_brana_zkouska_stav") odpoved = s.zkouska;
    if (co === "sms_brana_zaloz") { s.kody++; s.brany = [brana({ sparovano: false, online: false, pripraveno: false, zarizeni: null, naposledy_at: null })]; odpoved = `ABCDE-FGH2${s.kody}`; }
    if (co === "sms_brana_zkouska") { s.odeslano.push(telo); s.zkouska = zkouska(); odpoved = { vysledek: "ok" }; }
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(odpoved) });
  });
  await page.goto(adresa);
  await prihlas(page);
  return s;
}
async function prihlas(page: Page) {
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await nastaveni(page);
}
const nastaveni = (page: Page, cast = "service_sms") => page.evaluate((c) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: c } })), cast);
const karta = (page: Page) => page.getByTestId("sms-iphone");
const snimek = async (page: Page, nazev: string) => { if (process.env.SNIMKY) await karta(page).screenshot({ path: `${process.env.SNIMKY}/${nazev}.png` }); };

test("bez zkušebního odkazu a bez telefonu se průvodce nenabízí", async ({ page }) => {
  await otevri(page, {}, "/");
  await expect(page.getByText("Automatické zprávy", { exact: true })).toBeVisible();
  await expect(karta(page)).toHaveCount(0);
});

test("celé zapojení: příprava, QR kód, spárování, zkušební SMS, odpověď", async ({ page }) => {
  test.setTimeout(90_000);
  const s = await otevri(page);
  const k = karta(page);
  await k.getByRole("button", { name: "Zapojit iPhone" }).click();
  await expect(k).toContainText("Krok 1 z 5");
  await snimek(page, "1-priprava");
  await k.getByRole("button", { name: "Všechno mám" }).click();
  await expect(k).toContainText("TestFlight");
  await expect(k).not.toContainText("App Store");
  await snimek(page, "2-aplikace");
  await k.getByRole("button", { name: "Aplikace je nainstalovaná" }).click();
  await k.getByLabel("Číslo SIM karty v iPhonu").fill("601 000 691");
  await k.getByRole("button", { name: "Zobrazit QR kód" }).click();
  await expect(k.getByTestId("sms-iphone-kod")).toContainText("ABCDE-FGH21");
  await snimek(page, "4-qr");

  // Zavřené Nastavení kód nezahodí.
  await nastaveni(page, "orders_kontrola");
  await expect(k).toHaveCount(0);
  await nastaveni(page);
  await expect(k.getByTestId("sms-iphone-kod")).toContainText("ABCDE-FGH21");
  expect(s.kody).toBe(1);

  s.brany = [brana({ pripraveno: false })];
  await expect(k).toContainText("Krok 5 z 5", { timeout: 15_000 });
  const posli = k.getByRole("button", { name: "Poslat zkušební SMS" });
  await k.getByLabel("Váš vlastní mobil").fill("601 000 611");
  await k.getByRole("checkbox").check();
  await expect(posli).toBeDisabled();
  s.brany = [brana()];
  await expect(posli).toBeEnabled({ timeout: 15_000 });
  await snimek(page, "5-zkouska");
  await posli.click();
  const prubeh = k.getByTestId("sms-iphone-zkouska");
  await expect(prubeh).toHaveAttribute("data-faze", "ceka");
  expect(s.odeslano).toHaveLength(1);
  expect(s.odeslano[0]).toMatchObject({ p_telefon: "601 000 611", p_souhlas: true, p_branch_id: null });
  expect(Object.keys(s.odeslano[0]).sort()).toEqual(["p_branch_id", "p_klic", "p_service_id", "p_souhlas", "p_telefon"]);
  s.zkouska = zkouska({ status: "sent", vyzvednuto: true });
  await expect(prubeh).toHaveAttribute("data-faze", "odeslano", { timeout: 10_000 });
  await expect(k).toContainText("Odpovězte na ni teď slovem ANO");
  await snimek(page, "5-odeslano");
  s.zkouska = zkouska({ status: "sent", vyzvednuto: true, odpoved: true });
  await expect(k.getByTestId("sms-iphone-hotovo")).toContainText("SMS posílá i přijímá", { timeout: 10_000 });
  await snimek(page, "6-hotovo");
});

test("po obnovení stránky pokračuje v kroku se spárováním a vytvoří nový kód", async ({ page }) => {
  const s = await otevri(page, { brany: [brana({ sparovano: false, online: false })] });
  const k = karta(page);
  await k.getByRole("button", { name: "Pokračovat v zapojení (krok 4 z 5)" }).click();
  await expect(k).toContainText("QR kód pro číslo +420 601 000 691 už neplatí");
  await snimek(page, "4-vyprselo");
  await k.getByRole("button", { name: "Vytvořit nový QR kód" }).click();
  await expect(k.getByTestId("sms-iphone-kod")).toContainText("ABCDE-FGH21");
  expect(s.kody).toBe(1);
});

test("QR kód po 15 minutách sám zmizí a nabídne nový", async ({ page }) => {
  const s = await otevri(page);
  const k = karta(page);
  await page.evaluate(() => { for (const x of Object.keys(localStorage)) if (x.startsWith("jobi_iphone_pruvodce")) localStorage.removeItem(x); });
  await k.getByRole("button", { name: "Zapojit iPhone" }).click();
  await k.getByRole("button", { name: "Všechno mám" }).click();
  await k.getByRole("button", { name: "Aplikace je nainstalovaná" }).click();
  await k.getByLabel("Číslo SIM karty v iPhonu").fill("601000691");
  await k.getByRole("button", { name: "Zobrazit QR kód" }).click();
  await expect(k.getByTestId("sms-iphone-kod")).toBeVisible();
  await page.evaluate(() => { const ted = Date.now; Date.now = () => ted() + 15 * 60_000; });
  await expect(k.getByRole("button", { name: "Vytvořit nový QR kód" })).toBeVisible();
  await expect(k.getByTestId("sms-iphone-kod")).toHaveCount(0);
  expect(s.kody).toBe(1);
});

test("neúspěch řekne, co zkontrolovat, a na mobilu nic nepřetéká", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await otevri(page, { brany: [brana()], zkouska: zkouska({ status: "failed", chyba_kod: "iphone_odmitnuto", vyzvednuto: true }) });
  const k = karta(page);
  await expect(k.getByTestId("sms-iphone-zkouska")).toContainText("Zpráva neodešla");
  await expect(k.getByTestId("sms-iphone-rady")).toContainText("SIM karta v iPhonu smí posílat SMS");
  expect(await k.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await snimek(page, "7-neuspech-mobil");
  await k.getByRole("button", { name: "Poslat zkušební SMS znovu" }).click();
  await expect(k.getByLabel("Váš vlastní mobil")).toHaveValue("+420 601 000 611");
});
