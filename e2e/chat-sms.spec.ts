import { test, expect, type Page, type Route } from "@playwright/test";
import { prihlasSe, SERVIS } from "./pomocnici";

/**
 * Chat týmu – sekce „Zákazníci – SMS“.
 *
 * PROČ TENHLE TEST EXISTUJE
 * SMS zákazníkům jsou placené a nesmí se plést s týmovými kanály. Test
 * hlídá, že se SMS ukážou jen v jejich části (přepínač „Tým / Zákazníci –
 * SMS“), že konverzace s novou odpovědí je nahoře, že vlákno má hlavičku se
 * zakázkou a viditelné upozornění „Placená SMS zákazníkovi“ a že tlačítko
 * odeslání jasně říká „Odeslat SMS“.
 *
 * ODSUD NEODEJDE ANI JEDNA SMS. Testovací servis SMS zřízené nemá, takže se
 * číslo, nárok i seznam konverzací předstírají v prohlížeči (stejně jako
 * v sms.spec.ts) a `sms-send` i poskytovatelé jsou zablokovaní – kdyby se
 * na ně cokoli pokusilo sáhnout, test spadne.
 */

const NOVA = "aaaaaaaa-0000-4000-8000-000000000001";
const STARA = "aaaaaaaa-0000-4000-8000-000000000002";
const ZAKAZKA = "bbbbbbbb-0000-4000-8000-000000000001";

async function odpovez(route: Route, radky: unknown[]): Promise<void> {
  const jeden = (route.request().headers()["accept"] ?? "").includes("pgrst.object");
  await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(jeden ? radky[0] ?? null : radky) });
}

const radek = (id: string, jmeno: string, neprectene: number, hodinZpet: number, extra: Record<string, unknown> = {}) => ({
  id,
  customer_phone: id === NOVA ? "+420777000111" : "+420777000222",
  customer_name: jmeno,
  ticket_id: null,
  updated_at: new Date(Date.now() - hodinZpet * 3_600_000).toISOString(),
  archived: false,
  zobrazene_jmeno: jmeno,
  customer_id: null,
  ticket_code: null,
  ticket_status: null,
  ticket_zarizeni: null,
  posledni_text: "Dobry den",
  posledni_smer: "inbound",
  posledni_at: new Date(Date.now() - hodinZpet * 3_600_000).toISOString(),
  posledni_stav: null,
  posledni_chyba: null,
  neprectene,
  ...extra,
});

async function predstirejSms(page: Page, poruseni: string[]): Promise<void> {
  for (const vzor of ["**://api.twilio.com/**", "**://api.resend.com/**", "**/functions/v1/sms-send"]) {
    await page.route(vzor, async (route) => {
      poruseni.push(route.request().url());
      await route.abort();
    });
  }
  await page.route(/\/rest\/v1\/service_phone_numbers/, (route) =>
    odpovez(route, [{ id: "e2e-sms", service_id: SERVIS.id, twilio_number: "+420700000000", active: true }]),
  );
  await page.route(/\/rest\/v1\/service_entitlements/, async (route) => {
    const odpoved = await route.fetch();
    let telo: unknown = [];
    try {
      telo = await odpoved.json();
    } catch {
      /* prázdné */
    }
    const radky = Array.isArray(telo) ? [...telo] : [];
    if (!radky.some((r) => (r as { module?: string }).module === "sms")) radky.push({ module: "sms", active: true, valid_until: null, quota: 300 });
    await route.fulfill({ response: odpoved, body: JSON.stringify(radky) });
  });
  await page.route(/\/rest\/v1\/rpc\/sms_neprectene_celkem/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "2" }),
  );
  await page.route(/\/rest\/v1\/rpc\/sms_prehled/, async (route) => {
    const archiv = (route.request().postDataJSON() as { p_archiv?: boolean } | null)?.p_archiv === true;
    await odpovez(route, archiv ? [] : [
      radek(STARA, "E2E Starší zákazník", 0, 1),
      radek(NOVA, "E2E Nová odpověď", 2, 5, { ticket_id: ZAKAZKA, ticket_code: "E2E000123", ticket_zarizeni: "iPhone 13" }),
    ]);
  });
  await page.route(/\/rest\/v1\/sms_conversations/, async (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    await odpovez(route, [{ id: NOVA, service_id: SERVIS.id, customer_phone: "+420777000111", customer_name: "E2E Nová odpověď", ticket_id: ZAKAZKA, updated_at: new Date().toISOString(), archived: false }]);
  });
  await page.route(/\/rest\/v1\/sms_messages/, async (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" });
    await odpovez(route, [
      { id: "11111111-1111-4111-8111-111111111111", conversation_id: NOVA, direction: "inbound", body: "Muzu si to vyzvednout zitra?", sent_at: new Date(Date.now() - 5 * 3_600_000).toISOString(), read_at: new Date().toISOString(), status: null },
    ]);
  });
}

test.describe("Chat – Zákazníci SMS", () => {
  test("SMS jsou v samostatné části, nová odpověď nahoře, vlákno je označené jako placené", async ({ page }) => {
    const poruseni: string[] = [];
    await predstirejSms(page, poruseni);
    await prihlasSe(page);

    const panel = page.getByRole("complementary", { name: "Chat týmu" });
    if (!(await panel.isVisible().catch(() => false))) await page.getByRole("button", { name: /^Chat/ }).first().click();
    await expect(panel).toBeVisible({ timeout: 15_000 });

    // Na úzkém panelu je přepínač v seznamu konverzací.
    const prepinacSms = panel.getByRole("tab", { name: /Zákazníci – SMS/ });
    if (!(await prepinacSms.isVisible().catch(() => false))) await panel.getByRole("button", { name: /Přepnout kanál/ }).click();
    await expect(prepinacSms).toBeVisible();

    // Týmové kanály SMS neobsahují.
    await expect(panel.getByRole("listbox", { name: "Kanály" })).not.toContainText("E2E Nová odpověď");

    await prepinacSms.click();
    const seznam = panel.getByRole("listbox", { name: "SMS konverzace se zákazníky" });
    await expect(seznam).toBeVisible();
    const polozky = seznam.getByRole("option");
    await expect(polozky.first()).toContainText("E2E Nová odpověď");
    await expect(polozky.first()).toContainText("#E2E000123 · iPhone 13");
    await expect(seznam.getByRole("group", { name: "Nová odpověď" })).toBeVisible();
    await expect(seznam.getByRole("group", { name: "Ostatní" })).toContainText("E2E Starší zákazník");

    await polozky.first().click();
    const vlakno = panel.locator("[data-chat-sms-vlakno]");
    await expect(vlakno).toBeVisible();
    await expect(vlakno.locator("[data-chat-sms-placena]")).toContainText("Placená SMS zákazníkovi");
    await expect(vlakno.getByText("Muzu si to vyzvednout zitra?")).toBeVisible();
    await expect(vlakno.getByPlaceholder("Napište SMS zákazníkovi…")).toBeVisible();
    await expect(vlakno.getByRole("button", { name: "Odeslat SMS" })).toBeDisabled();

    // „Otevřít zakázku“ jde stejnou cestou jako zmínka zakázky v chatu.
    await page.evaluate(() => {
      window.addEventListener("jobsheet:navigate", (e) => {
        (window as unknown as { __e2eNavigace?: unknown }).__e2eNavigace = (e as CustomEvent).detail;
      }, { once: true });
    });
    await vlakno.getByRole("button", { name: /Otevřít zakázku|Zakázka/ }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __e2eNavigace?: unknown }).__e2eNavigace)).toEqual({ page: "orders", openTicketId: ZAKAZKA });

    expect(poruseni, "nic nesmí jít na sms-send ani k poskytovateli").toEqual([]);
  });
});
