import { expect, test } from "@playwright/test";
import { pripojBackend, posliZmenu, vytvorData } from "./mock/backend";

/** Zmeškaný hovor z iPhonu: řádek v SMS chatu a upozornění na stejných místech jako příchozí SMS. */
const KONV = "abababab-0000-4000-8000-000000000001";
const TEL = "+420700111222";
const SNIMKY = process.env.SNIMKY;

test("zmeškaný hovor upozorní u zakázky, v menu i v chatu a není to odpověď zákazníka", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = data.services[0].id;
  const zakazka = data.tickets[0];
  zakazka.customer_phone = TEL;
  const pred = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const zprava = (n: number, z: Record<string, unknown>) => ({
    id: `cdcdcdcd-0000-4000-8000-00000000000${n}`, conversation_id: KONV, service_id, direction: "inbound", druh: "sms",
    read_at: null as string | null, status: null, chyba_kod: null, nahrazuje_id: null, ...z,
  });
  const hovor = zprava(3, { druh: "hovor", body: "Zmeškaný hovor", sent_at: pred(30) });
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id, active: true, phone_number: "+420700000000" }];
  data.sms_conversations = [{ id: KONV, service_id, customer_phone: TEL, customer_name: "Jana Zkušební", ticket_id: zakazka.id, archived: false, updated_at: pred(60) }];
  data.sms_messages = [
    zprava(1, { body: "Kdy bude hotovo?", sent_at: pred(3000), read_at: pred(2900) }),
    zprava(2, { direction: "outbound", body: "Zítra odpoledne.", sent_at: pred(10), status: "delivered" }),
  ];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const json = { "access-control-allow-origin": "*", "content-type": "application/json" };
  const neprectene = () => data.sms_messages.filter((m) => m.direction === "inbound" && !m.read_at).length;
  await page.route("**/rest/v1/rpc/sms_neprectene_celkem", (r) => r.fulfill({ status: 200, headers: json, body: String(neprectene()) }));
  await page.route("**/rest/v1/rpc/sms_souhlasy_stav", (r) => r.fulfill({ status: 200, headers: json, body: JSON.stringify({ aktualni: {}, historie: [] }) }));
  await page.route("**/rest/v1/rpc/sms_prehled", (r) => r.fulfill({
    status: 200, headers: json,
    body: JSON.stringify([{ ...data.sms_conversations[0], zobrazene_jmeno: "Jana Zkušební", customer_id: null, ticket_code: zakazka.code, ticket_status: null, ticket_zarizeni: null, posledni_text: "Zmeškaný hovor", posledni_smer: "inbound", posledni_at: hovor.sent_at, posledni_stav: null, posledni_chyba: null, posledni_druh: "hovor", neprectene: neprectene() }]),
  }));

  let precteni = 0;
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/sms_messages")) precteni++; });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.waitForTimeout(800);

  posliZmenu(data as never, "sms_messages", hovor);
  await expect(page.getByText("Zmeškaný hovor · Jana Zkušební")).toBeVisible();
  await expect(page.getByText(/Nová SMS · /)).toHaveCount(0);
  // Odznak u zakázky v seznamu – stejný jako u nepřečtené SMS.
  await expect(page.locator('[data-tour="orders-list"]').getByLabel(/nepřečten/i).or(page.locator('[data-tour="orders-list"]').getByTitle(/nepřečten/i)).first()).toBeVisible();
  if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/web-zakazky.png` });

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "sms" } })));
  const radek = page.getByTestId("sms-konverzace").first();
  await expect(radek).toContainText("Zmeškaný hovor");
  await expect(radek.locator(".sms-odznak")).toHaveText("1");
  if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/web-seznam-chatu.png` });
  await radek.click();
  const stranka = page.locator('[data-tour="page-sms"]');
  const vChatu = stranka.getByTestId("sms-hovor");
  await expect(vChatu).toHaveText("Zmeškaný hovor");
  // Volal za poslední den, ale nenapsal: upozornění na chybějící souhlas zůstává.
  await expect(stranka.getByTestId("sms-souhlas-upozorneni")).toContainText("Zákazník nemá zaznamenaný souhlas");
  // Otevřením chatu je hovor přečtený, stejně jako SMS.
  await expect.poll(() => precteni).toBeGreaterThan(0);
  if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/web-chat.png` });

  // Hovor předaný se zpožděním se zařadí podle času, před novější odpověď.
  posliZmenu(data as never, "sms_messages", { ...hovor, id: "cdcdcdcd-0000-4000-8000-000000000004", sent_at: pred(20) });
  await expect(vChatu).toHaveCount(2);
  const y = async (t: ReturnType<typeof stranka.getByText>) => (await t.boundingBox())!.y;
  expect(await y(vChatu.nth(1))).toBeLessThan(await y(stranka.getByText("Zítra odpoledne.").last()));
});
