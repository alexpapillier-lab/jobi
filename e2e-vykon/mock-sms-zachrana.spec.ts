import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Neodeslaná SMS z iPhonu: poslat znovu, poslat z čísla jobi, stáhnout z fronty. Nic samo. */
const KONV = "abababab-0000-4000-8000-000000000002";
const TEL = "+420700111333";
const PUVODNI = "cdcdcdcd-0000-4000-8000-000000000001";
const NOVA = "cdcdcdcd-0000-4000-8000-000000000002";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };

type Volby = { status: string; chyba_kod: string | null; cisloJobi?: string | null; stazeni?: "stazeno" | "nejde"; odpoved?: { status: number; body: string } };

async function otevri(page: Page, v: Volby) {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = data.services[0].id;
  const ted = new Date().toISOString();
  const zprava = { id: PUVODNI, conversation_id: KONV, service_id, direction: "outbound", body: "Dobrý den, telefon je hotový.\n- Servis", sent_at: ted, read_at: null, status: v.status, chyba_kod: v.chyba_kod, nahrazuje_id: null };
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id, active: true, phone_number: "+420601000091" }];
  data.sms_conversations = [{ id: KONV, service_id, customer_phone: TEL, customer_name: "Jana Zkušební", ticket_id: null, archived: false, updated_at: ted }];
  data.sms_messages = [zprava];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route(/\/rest\/v1\/rpc\/sms_/, (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const fn = new URL(r.request().url()).pathname.split("/").pop()!;
    const telo: Record<string, unknown> = {
      sms_prehled: [{ ...data.sms_conversations[0], zobrazene_jmeno: "Jana Zkušební", customer_id: null, ticket_code: null, ticket_status: null, ticket_zarizeni: null, posledni_text: zprava.body, posledni_smer: "outbound", posledni_at: ted, posledni_stav: v.status, posledni_chyba: v.chyba_kod, neprectene: 0 }],
      sms_souhlasy_stav: { aktualni: { servisni: { udelen: true, at: ted, zpusob: "karta_zakaznika" } }, historie: [] },
      sms_cislo_nahled: { cislo: "+420601000091", druh: "iphone", iphone: true },
      sms_zbyva: { aktivni: true, limit: 200, spotrebovano: 80, zbyva: 120 },
      sms_cislo_jobi: v.cisloJobi === undefined ? "+420700000092" : v.cisloJobi,
      sms_brana_stahni: v.stazeni ?? "stazeno",
    };
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(telo[fn] ?? null) });
  });
  const odeslano: Record<string, unknown>[] = [];
  await page.route("**/functions/v1/sms-send", async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    odeslano.push(r.request().postDataJSON());
    if (v.odpoved) return r.fulfill({ ...v.odpoved, headers: cors });
    data.sms_messages.push({ ...zprava, id: NOVA, sent_at: new Date().toISOString(), status: "queued", chyba_kod: null, nahrazuje_id: PUVODNI });
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify({ message_id: NOVA, conversation_id: KONV, status: "queued" }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "sms" } })));
  await page.getByTestId("sms-konverzace").first().click();
  const chat = page.locator('[data-tour="page-sms"]');
  await expect(chat.getByText("Dobrý den, telefon je hotový.").last()).toBeVisible();
  return { chat, odeslano, tlacitko: (name: string) => chat.getByRole("button", { name, exact: true }) };
}

test("neodeslaná: dvojklik na Poslat znovu pošle jednu náhradu a původní je označená", async ({ page }) => {
  const { chat, odeslano, tlacitko } = await otevri(page, { status: "failed", chyba_kod: "iphone_offline" });
  await expect(tlacitko("Poslat z čísla jobi")).toBeVisible();
  expect(odeslano).toEqual([]);
  await page.screenshot({ path: "test-results/sms-zachrana-1.png" });
  await tlacitko("Poslat znovu").evaluate((b: HTMLButtonElement) => { b.click(); b.click(); });
  await expect(chat.getByTestId("sms-nahrazena")).toHaveText("Neodešla, nahrazena novou zprávou");
  await expect(chat.getByTestId("sms-je-nahrada")).toBeVisible();
  await expect(chat.getByTestId("sms-nahrada")).toHaveCount(0);
  await page.screenshot({ path: "test-results/sms-zachrana-3.png" });
  expect(odeslano).toHaveLength(1);
  expect(odeslano[0]).toMatchObject({ nahrada: { id: PUVODNI, cesta: "iphone", potvrzeno: false } });
});

test("z čísla jobi až po potvrzení s číslem, balíčkem a skutečným textem", async ({ page }) => {
  const { odeslano, tlacitko } = await otevri(page, { status: "failed", chyba_kod: "iphone_odmitnuto" });
  await tlacitko("Poslat z čísla jobi").click();
  const okno = page.getByRole("dialog", { name: "Poslat z čísla jobi?" });
  await expect(okno).toContainText("+420 700 000 092");
  await expect(okno).toContainText("Počítá se do balíčku: 1 SMS (zbývá 120 z 200 SMS tento měsíc).");
  await expect(okno).toContainText("Dobry den, telefon je hotovy.");
  await page.screenshot({ path: "test-results/sms-zachrana-2.png" });
  await okno.getByRole("button", { name: "Zrušit" }).click();
  expect(odeslano).toEqual([]);
  await tlacitko("Poslat z čísla jobi").click();
  await okno.getByRole("button", { name: "Poslat", exact: true }).click();
  await expect.poll(() => odeslano.length).toBe(1);
  expect(odeslano[0]).toMatchObject({ nahrada: { cesta: "jobi", potvrzeno: false } });
});

test("nejistá: bez výslovného potvrzení neodejde nic", async ({ page }) => {
  const { chat, odeslano, tlacitko } = await otevri(page, { status: "failed", chyba_kod: "iphone_nejiste" });
  await tlacitko("Poslat znovu").click();
  const okno = page.getByRole("dialog", { name: "Opravdu poslat znovu?" });
  await expect(okno).toContainText("může ji zákazník dostat dvakrát");
  expect(odeslano).toEqual([]);
  await okno.getByRole("button", { name: "Přesto poslat" }).click();
  await expect(chat.getByTestId("sms-nahrazena")).toHaveText("Odeslání nepotvrzené, nahrazena novou zprávou");
  expect(odeslano[0]).toMatchObject({ nahrada: { cesta: "iphone", potvrzeno: true } });
});

test("čekající: nejdřív stáhnout z fronty, teprve potom jiná cesta", async ({ page }) => {
  const { chat, odeslano, tlacitko } = await otevri(page, { status: "accepted", chyba_kod: null });
  await expect(tlacitko("Poslat z čísla jobi")).toHaveCount(0);
  await tlacitko("Stáhnout z fronty").click();
  await expect(tlacitko("Poslat z čísla jobi")).toBeVisible();
  await expect(chat.getByTestId("sms-stav-nedoruceno")).toContainText("Zrušeno");
  expect(odeslano).toEqual([]);
});

test("čekající, kterou si telefon mezitím vzal, jinou cestu nedostane", async ({ page }) => {
  const { tlacitko } = await otevri(page, { status: "accepted", chyba_kod: null, stazeni: "nejde" });
  await tlacitko("Stáhnout z fronty").click();
  await expect(page.getByText(/Telefon si zprávu už vyzvedl/).first()).toBeVisible();
  await expect(tlacitko("Poslat z čísla jobi")).toHaveCount(0);
});

test("bez čísla jobi se nenabízí a odmítnutí serveru je vidět", async ({ page }) => {
  const { chat, tlacitko } = await otevri(page, { status: "failed", chyba_kod: "iphone_offline", cisloJobi: null, odpoved: { status: 409, body: '{"error":"Tahle zpráva se právě odesílá."}' } });
  await expect(tlacitko("Poslat z čísla jobi")).toHaveCount(0);
  await tlacitko("Poslat znovu").click();
  await expect(page.getByText("Tahle zpráva se právě odesílá.").first()).toBeVisible();
  await expect(chat.getByTestId("sms-nahrazena")).toHaveCount(0);
});
