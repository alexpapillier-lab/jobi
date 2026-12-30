import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Kdo poslal SMS: jméno v SMS chatu a v historii zakázky, starší zprávy beze změny. */
const KONV = "abababab-0000-4000-8000-000000000009";
const TEL = "+420700111222";
const KOLEGA = "dededede-0000-4000-8000-000000000001";
const SNIMKY = process.env.SNIMKY;

for (const vzhled of ["novy", "stary"] as const) {
  test(`v chatu i v historii zakázky je vidět, kdo SMS poslal (${vzhled})`, async ({ page }) => {
    const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
    const service_id = data.services[0].id;
    const zakazka = data.tickets[0];
    zakazka.customer_phone = TEL;
    const pred = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const zprava = (n: number, body: string, min: number, z: Record<string, unknown> = {}) => ({
      id: `cdcdcdcd-0000-4000-8000-00000000001${n}`, conversation_id: KONV, service_id, direction: "outbound", druh: "sms", body, sent_at: pred(min),
      read_at: null, status: "delivered", chyba_kod: null, nahrazuje_id: null, poslal: null, poslal_jak: null, poslal_telefon: null, zakazka_id: zakazka.id, ...z,
    });
    data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000009", service_id, active: true, phone_number: "+420700000000" }];
    data.sms_conversations = [{ id: KONV, service_id, customer_phone: TEL, customer_name: "Jana Zkušební", ticket_id: zakazka.id, archived: false, updated_at: pred(1) }];
    data.sms_messages = [
      zprava(1, "Stará zpráva bez autora.", 50, { zakazka_id: null }),
      zprava(2, "Displej je na cestě.", 40, { poslal: KOLEGA, poslal_jak: "clovek" }),
      // Ve stejnou minutu jiný autor: jméno se ukáže, i když by se čas neopakoval.
      zprava(3, "Volali jste nám, ozveme se.", 39.999, { poslal_jak: "automaticky" }),
      zprava(4, "Je hotovo.", 20, { poslal_jak: "telefon", poslal_telefon: "Brno" }),
      zprava(5, "Děkuji", 10, { direction: "inbound", read_at: pred(9), status: null }),
    ];
    await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
    const json = { "access-control-allow-origin": "*", "content-type": "application/json" };
    await page.route("**/rest/v1/rpc/clenove_servisu", (r) => r.fulfill({ status: 200, headers: json, body: JSON.stringify([{ user_id: KOLEGA, nickname: "Arman", avatar_url: null }]) }));
    await page.route("**/rest/v1/rpc/sms_neprectene_celkem", (r) => r.fulfill({ status: 200, headers: json, body: "0" }));
    await page.route("**/rest/v1/rpc/sms_souhlasy_stav", (r) => r.fulfill({ status: 200, headers: json, body: JSON.stringify({ aktualni: {}, historie: [] }) }));
    await page.route("**/rest/v1/rpc/sms_prehled", (r) => r.fulfill({
      status: 200, headers: json,
      body: JSON.stringify([{ ...data.sms_conversations[0], zobrazene_jmeno: "Jana Zkušební", customer_id: null, ticket_code: zakazka.code, ticket_status: null, ticket_zarizeni: null, posledni_text: "Děkuji", posledni_smer: "inbound", posledni_at: pred(10), posledni_stav: null, posledni_chyba: null, neprectene: 0 }]),
    }));
    if (vzhled === "stary") await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });

    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "sms" } })));
    await page.getByTestId("sms-konverzace").first().click();
    const autori = page.locator('[data-tour="page-sms"]').getByTestId("sms-autor");
    await expect(autori).toHaveText(["Arman", "Automaticky", "Z telefonu Brno"]);
    if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/autor-chat-${vzhled}.png` });

    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
    await page.locator('[data-tour="orders-list"]').getByText(String(zakazka.code), { exact: true }).first().click();
    await page.getByRole("button", { name: "Další akce" }).first().click();
    await page.getByRole("menuitem", { name: "Historie", exact: true }).click();
    const radek = (text: string) => page.locator("li").filter({ hasText: text });
    await expect(radek("Displej je na cestě.")).toContainText(/SMS zákazníkovi.*Arman/s);
    await expect(radek("Volali jste nám, ozveme se.")).toContainText("Automaticky");
    await expect(radek("Je hotovo.")).toContainText("Z telefonu Brno");
    // Bez zakázky a příchozí zprávy do historie nepatří.
    await expect(radek("Stará zpráva bez autora.")).toHaveCount(0);
    await expect(radek("Děkuji")).toHaveCount(0);
    if (SNIMKY) await page.screenshot({ path: `${SNIMKY}/autor-historie-${vzhled}.png` });
  });
}
