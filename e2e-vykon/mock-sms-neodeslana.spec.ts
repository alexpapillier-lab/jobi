import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Neodeslaná SMS se vrátí do pole a nepřepíše další zprávu, kterou mezitím někdo píše. */
const KONV = "abababab-0000-4000-8000-000000000001";
const TEL = "+420700111222";

/** Otevře konverzaci; `odpoved` je to, co na odeslání vrátí server. */
async function otevriKonverzaci(page: Page, odpoved: () => Promise<{ status: number; body: string }>, pred?: () => Promise<unknown>) {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = data.services[0].id;
  const zprava = (n: number, body: string) => ({
    id: `cdcdcdcd-0000-4000-8000-00000000000${n}`, conversation_id: KONV, service_id, direction: "inbound", body,
    sent_at: new Date().toISOString(), read_at: null as string | null, status: null, chyba_kod: null,
  });
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id, active: true, phone_number: "+420700000000" }];
  data.sms_conversations = [{ id: KONV, service_id, customer_phone: TEL, customer_name: "Jana Zkušební", ticket_id: null, archived: false, updated_at: new Date().toISOString() }];
  data.sms_messages = [{ ...zprava(1, "Dobrý den"), read_at: new Date().toISOString() }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/sms_prehled", (r) => r.fulfill({
    status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
    body: JSON.stringify([{ ...data.sms_conversations[0], zobrazene_jmeno: "Jana Zkušební", customer_id: null, ticket_code: null, ticket_status: null, ticket_zarizeni: null, posledni_text: "Dobrý den", posledni_smer: "inbound", posledni_at: new Date().toISOString(), posledni_stav: null, posledni_chyba: null, neprectene: 0 }]),
  }));
  await page.route("**/functions/v1/sms-send", async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    return r.fulfill({ ...(await odpoved()), headers: { "access-control-allow-origin": "*", "content-type": "application/json" } });
  });
  await pred?.();
  const prejdi = (kam: string) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: d } })), kam);

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await prejdi("sms");
  await page.getByTestId("sms-konverzace").first().click();
  const stranka = page.locator('[data-tour="page-sms"]');
  await expect(stranka.getByText("Dobrý den").last()).toBeVisible();
  return { stranka, pole: stranka.locator("textarea").last() };
}

test("neodeslaná SMS nepřepíše rozepsanou další zprávu", async ({ page }) => {
  let uvolni = () => {};
  const cekej = new Promise<void>((ok) => { uvolni = ok; });
  const { pole } = await otevriKonverzaci(page, async () => { await cekej; return { status: 502, body: '{"error":"Operátor neodpovídá."}' }; });
  await pole.fill("První zpráva");
  await page.keyboard.press("Enter");
  await expect(pole).toHaveValue("");
  await pole.fill("Druhá zpráva");
  uvolni();
  await expect(page.getByText("Operátor neodpovídá.").first()).toBeVisible();
  await expect(pole).toHaveValue("První zpráva\nDruhá zpráva");
});

test("SMS, která odešla a jen se neuložila, se do pole nevrací", async ({ page }) => {
  const hlaska = "SMS zákazníkovi odešla, jen se neuložila do chatu. Neposílejte ji znovu.";
  const { stranka, pole } = await otevriKonverzaci(page, async () => ({ status: 500, body: JSON.stringify({ error: hlaska, odeslano: true }) }));
  await pole.fill("Hotovo, přijďte");
  await page.keyboard.press("Enter");
  await expect(page.getByText(hlaska).first()).toBeVisible();
  await expect(pole).toHaveValue("");
  await expect(stranka.getByText(/^Hotovo, prijdte/).first()).toBeVisible();
});

/** Falešné odpovědi databáze pro souhlas a číslo, ze kterého zpráva odejde. */
async function souhlasACislo(page: Page, stav: { servisni: Record<string, unknown> | null }, druh: string) {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  await page.route(/\/rest\/v1\/rpc\/(sms_souhlas|sms_cislo_nahled|sms_zbyva)/, async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const fn = new URL(r.request().url()).pathname.split("/").pop()!;
    if (fn === "sms_souhlas_zapis") {
      const t = r.request().postDataJSON() as Record<string, unknown>;
      expect(t).toMatchObject({ p_telefon: TEL, p_druh: "servisni", p_udelen: true, p_zpusob: "karta_zakaznika" });
      stav.servisni = { udelen: true, at: new Date().toISOString(), zpusob: "karta_zakaznika" };
    }
    const telo = fn === "sms_souhlasy_stav" ? { aktualni: stav.servisni ? { servisni: stav.servisni } : {}, historie: [] }
      : fn === "sms_cislo_nahled" ? { cislo: "+420601000091", druh, iphone: druh === "iphone" }
      : fn === "sms_zbyva" ? { aktivni: true, limit: 200, spotrebovano: 80, zbyva: 120 } : null;
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(telo) });
  });
}

test("souhlas jde zapsat přímo v chatu a z iPhonu odejde text s diakritikou", async ({ page }) => {
  const stav = { servisni: null as Record<string, unknown> | null };
  const { stranka, pole } = await otevriKonverzaci(page, async () => ({ status: 200, body: "{}" }), () => souhlasACislo(page, stav, "iphone"));
  await stranka.getByRole("button", { name: "Zákazník souhlasí", exact: true }).click();
  expect(stav.servisni).toBeNull();
  await page.getByRole("dialog").getByRole("button", { name: "Zaznamenat souhlas" }).click();
  await expect(stranka.getByTestId("sms-souhlas-upozorneni")).toHaveCount(0);
  expect(stav.servisni).toMatchObject({ udelen: true });
  await pole.fill("Příliš žluťoučký kůň");
  await expect(stranka.getByTestId("sms-nahled-odeslani")).toContainText("Příliš žluťoučký kůň");
  await expect(stranka.getByTestId("sms-zbyva")).toHaveCount(0);
});

test("po STOP souhlas z chatu vrátit nejde a z čísla jobi se balíček ukazuje", async ({ page }) => {
  const stav = { servisni: { udelen: false, at: new Date().toISOString(), zpusob: "sms_stop" } };
  const { stranka, pole } = await otevriKonverzaci(page, async () => ({ status: 200, body: "{}" }), () => souhlasACislo(page, stav, "twilio"));
  await expect(stranka.getByTestId("sms-souhlas-upozorneni")).toBeVisible();
  await expect(stranka.getByRole("button", { name: "Zákazník souhlasí", exact: true })).toHaveCount(0);
  await pole.fill("Příliš žluťoučký kůň");
  await expect(stranka.getByTestId("sms-nahled-odeslani")).toContainText("Prilis zlutoucky kun");
  await expect(stranka.getByTestId("sms-zbyva")).toBeVisible();
});
