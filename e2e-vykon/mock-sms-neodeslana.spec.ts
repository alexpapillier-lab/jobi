import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Neodeslaná SMS se vrátí do pole a nepřepíše další zprávu, kterou mezitím někdo píše. */
const KONV = "abababab-0000-4000-8000-000000000001";
const TEL = "+420700111222";

test("neodeslaná SMS nepřepíše rozepsanou další zprávu", async ({ page }) => {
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
  let uvolni = () => {};
  const cekej = new Promise<void>((ok) => { uvolni = ok; });
  await page.route("**/functions/v1/sms-send", async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    await cekej;
    return r.fulfill({ status: 502, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: '{"error":"Operátor neodpovídá."}' });
  });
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
  const pole = stranka.locator("textarea").last();
  await pole.fill("První zpráva");
  await page.keyboard.press("Enter");
  await expect(pole).toHaveValue("");
  await pole.fill("Druhá zpráva");
  uvolni();
  await expect(page.getByText("Operátor neodpovídá.").first()).toBeVisible();
  await expect(pole).toHaveValue("První zpráva\nDruhá zpráva");
});
