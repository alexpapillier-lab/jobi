import { expect, test, type Locator, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nastavení → SMS: spárování iPhonu, přes který servis posílá SMS z vlastního čísla. */
async function otevri(page: Page, adresa: string, stav: () => unknown, uprav?: (d: Record<string, Record<string, unknown>[]>) => void, dalsi?: () => Promise<void>) {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  uprav?.(data);
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const volani: string[] = [];
  await page.route(/\/rest\/v1\/rpc\/sms_(bran|telefony_stav)/, async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const fn = new URL(r.request().url()).pathname.split("/").pop()!;
    const cteni = fn === "sms_brany_prehled" || fn === "sms_telefony_stav" || fn === "sms_brana_zkouska_stav";
    if (!cteni) volani.push(`${fn} ${JSON.stringify(r.request().postDataJSON())}`);
    const telo = fn === "sms_brana_zkouska_stav" ? null : cteni ? [stav()].flat().filter(Boolean) : fn === "sms_brana_zaloz" ? "ABCDE-FGH23" : null;
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(telo) });
  });
  await dalsi?.();
  await page.goto(adresa);
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  return volani;
}
const telefon = (z: Record<string, unknown> = {}) => ({ branch_id: null, cislo: "+420601000091", sparovano: true, zarizeni: "iPhone", naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0, ...z });

/** Průvodce až ke QR kódu (kroky samotné hlídá mock-iphone-pruvodce). */
async function keKodu(k: Locator, cislo: string) {
  await k.getByRole("button", { name: "Zapojit iPhone" }).click();
  await k.getByRole("button", { name: "Všechno mám" }).click();
  await k.getByRole("button", { name: "Aplikace je nainstalovaná" }).click();
  await k.getByLabel("Číslo SIM karty v iPhonu").fill(cislo);
  await k.getByRole("button", { name: "Zobrazit QR kód" }).click();
}

test("bez zapnutí zkoušky se párování nenabízí", async ({ page }) => {
  await otevri(page, "/", () => null);
  await expect(page.getByTestId("sms-doplnky")).toBeVisible();
  await expect(page.getByTestId("sms-iphone")).toHaveCount(0);
});

test("spárování ukáže kód, potom stav, a telefon jde odpojit", async ({ page }) => {
  let stav: unknown = null;
  const volani = await otevri(page, "/?iphone-sms=1", () => stav);
  const karta = page.getByTestId("sms-iphone");
  await keKodu(karta, "601 000 091");
  await expect(karta.getByText("ABCDE-FGH23")).toBeVisible();
  await expect(karta.getByRole("img", { name: "QR kód pro spárování telefonu" })).toHaveAttribute("src", /^data:image\//);
  stav = telefon();
  await expect(karta.getByText("Telefon je připravený")).toBeVisible({ timeout: 10_000 });
  await expect(karta.getByText("+420 601 000 091")).toBeVisible();
  await karta.getByRole("button", { name: "Odpojit telefon" }).click();
  stav = null;
  await page.getByRole("dialog").getByRole("button", { name: "Odpojit telefon" }).click();
  await expect.poll(() => volani.map((v) => v.split(" ")[0])).toEqual(["sms_brana_zaloz", "sms_brana_odpoj"]);
});

test("telefon, který se neozývá, je vidět i s počtem čekajících SMS", async ({ page }) => {
  await otevri(page, "/", () => telefon({ online: false, pripraveno: false, ceka: 2 }));
  const karta = page.getByTestId("sms-iphone");
  await expect(karta.getByText("Telefon se neozývá")).toBeVisible();
  await expect(karta.getByText("Čeká na odeslání: 2")).toBeVisible();
});

test("servis s pobočkami páruje telefon u každé zvlášť", async ({ page }) => {
  const BRNO = "b2b2b2b2-0000-4000-8000-000000000001";
  const volani = await otevri(page, "/?iphone-sms=1", () => telefon({ branch_id: BRNO }), (d) => {
    d.branches = [...d.branches, { ...d.branches[0], id: BRNO, name: "Brno", is_default: false }];
  });
  const brno = page.getByTestId(`sms-iphone-${BRNO}`);
  await expect(brno.getByText("Brno")).toBeVisible();
  await expect(brno.getByText("Telefon je připravený")).toBeVisible();
  const praha = page.getByTestId("sms-iphone").locator("section").filter({ hasText: "Hlavní pobočka" });
  await keKodu(praha, "601 000 092");
  await expect(praha.getByText("ABCDE-FGH23")).toBeVisible();
  expect(volani[0]).toMatch(/^sms_brana_zaloz .*"p_branch_id":"(?!b2b2)[0-9a-f-]{36}"/);
});

test("kondice telefonu: varování a údaje v Nastavení", async ({ page }) => {
  await otevri(page, "/", () => telefon({ zdravi: { rezim: "zvuk", baterie: 85, nabijeni: true, usporny: false, oznameni: true, zvuk_chyba: true, duvod: null, verze: "1.0 (4)" } }));
  const stav = page.getByTestId("sms-iphone-stav");
  await expect(stav).toContainText("Telefon posílá, ale brzy nemusí");
  await expect(stav).toContainText("Zvuk na pozadí se nepodařilo spustit.");
  await expect(stav).toContainText("Verze aplikace: 1.0 (4)");
  await stav.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/pozor-nastaveni.png" });
});

test("zmeškané hovory: dva samostatné přepínače, oba výchozí vypnuto", async ({ page }) => {
  let n: Record<string, unknown> = { zobrazovat: false, zapnuto: false, text: "Volali jste nám, ozveme se. Můžete nám napsat i sem.", od: "08:00", do: "18:00", vikend: false, telefon_vidi: false, poslano: 0, odejde: "Volali jste nám, ozveme se. Můžete nám napsat i sem.\n- Servis\nPro odhlášení odpovězte STOP." };
  let ulozeno: Record<string, unknown> | null = null;
  const hovory = () => page.route("**/rest/v1/rpc/sms_hovory_*", async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith("sms_hovory_uloz")) {
      ulozeno = r.request().postDataJSON() as Record<string, unknown>;
      n = { ...n, zapnuto: ulozeno.p_zapnuto, zobrazovat: ulozeno.p_zobrazovat, text: ulozeno.p_text, od: ulozeno.p_od };
      return r.fulfill({ status: 200, headers: cors, body: "null" });
    }
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(n) });
  });
  await otevri(page, "/", () => telefon(), undefined, hovory);
  const karta = page.getByTestId("sms-hovory");
  const prepinac = karta.getByRole("switch", { name: "Posílat SMS po zmeškaném hovoru" });
  const chaty = karta.getByRole("switch", { name: "Zobrazovat zmeškané hovory v SMS chatech" });
  await expect(prepinac).not.toBeChecked();
  await expect(chaty).not.toBeChecked();
  // Jen zobrazování: žádný text SMS ani její náhled.
  await chaty.click();
  await expect(karta.getByLabel("Zjišťovat od")).toBeVisible();
  await expect(karta.getByLabel("Text SMS")).toHaveCount(0);
  await karta.getByRole("button", { name: "Uložit" }).click();
  await expect(karta.getByText("Telefon zatím hovory nehlásí")).toBeVisible();
  await expect(karta.getByText("Zákazníkovi přijde:")).toHaveCount(0);
  expect(ulozeno).toMatchObject({ p_zapnuto: false, p_zobrazovat: true });
  await expect(karta.getByLabel("Text SMS")).toHaveCount(0);
  await prepinac.click();
  await karta.getByLabel("Text SMS").fill("krátké");
  await expect(karta.getByRole("button", { name: "Uložit" })).toBeDisabled();
  await karta.getByLabel("Text SMS").fill("Promiňte, nestihli jsme to zvednout. Ozveme se.");
  await karta.getByLabel("Posílat od").fill("09:00");
  await karta.getByRole("button", { name: "Uložit" }).click();
  await expect(karta.getByText("Zákazníkovi přijde:")).toBeVisible();
  expect(ulozeno).toMatchObject({ p_zapnuto: true, p_zobrazovat: true, p_text: "Promiňte, nestihli jsme to zvednout. Ozveme se.", p_od: "09:00", p_do: "18:00", p_vikend: false });
  if (process.env.SNIMEK) await karta.screenshot({ path: process.env.SNIMEK });
});

for (const vzhled of ["novy", "stary"] as const) test(`chaty a zakázky v iPhonu (${vzhled} vzhled): výchozí vypnuto, uloží se hned a chyba přepínač vrátí`, async ({ page }) => {
  if (vzhled === "stary") await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
  const ulozeno: unknown[] = [];
  let spadni = false;
  await otevri(page, "/", () => telefon(), undefined, () => page.route("**/rest/v1/rpc/sms_app_*", async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (!r.request().url().endsWith("sms_app_nastav")) return r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ cteni: false }) });
    if (spadni) return r.fulfill({ status: 500, headers: cors, body: "{}" });
    ulozeno.push((r.request().postDataJSON() as { p_cteni: boolean }).p_cteni);
    return r.fulfill({ status: 200, headers: cors, body: "null" });
  }));
  const karta = page.getByTestId("sms-aplikace");
  const prepinac = karta.getByRole("switch", { name: "Zobrazit SMS chaty a aktivní zakázky v aplikaci Jobi SMS" });
  await expect(prepinac).not.toBeChecked();
  const ui = await page.evaluate(() => document.documentElement.getAttribute("data-ui"));
  if (vzhled === "stary") expect(ui).toBeNull(); else expect(ui).not.toBeNull();
  await prepinac.click();
  await expect(prepinac).toBeChecked();
  await expect.poll(() => ulozeno).toEqual([true]);
  if (process.env.SNIMEK_APP) await karta.screenshot({ path: `${process.env.SNIMEK_APP}-${vzhled}.png` });
  spadni = true;
  await prepinac.click();
  await expect(prepinac).toBeChecked();
  await expect(page.getByText("Nastavení se nepodařilo uložit")).toBeVisible();
});
