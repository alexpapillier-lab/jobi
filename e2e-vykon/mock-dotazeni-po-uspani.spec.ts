import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/**
 * Realtime neposílá, co se stalo, když spojení spalo. Po návratu sítě se
 * zmeškané změny musí dotáhnout samy – dřív je ukázalo až nové otevření.
 */
test.describe.configure({ mode: "parallel" });

type Data = ReturnType<typeof vytvorData>;
const CORS = { "access-control-allow-origin": "*" };
const KONV = "50000000-0000-4000-8000-000000000001";
const cas = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const zprava = (n: number, body: string, min: number) => ({ id: `60000000-0000-4000-8000-00000000000${n}`, service_id: SERVIS, conversation_id: KONV, direction: "inbound", body, sent_at: cas(min), created_at: cas(min), read_at: cas(min), status: "received", chyba_kod: null });

function dataSeSms(): Data {
  const data = vytvorData(20);
  data.service_phone_numbers = [{ id: "s0000000-0000-4000-8000-000000000001", service_id: SERVIS, phone_number: "+420777000001", active: true, created_at: cas(9999) }];
  data.sms_conversations = [{ id: KONV, service_id: SERVIS, customer_id: null, ticket_id: null, customer_phone: "+420777000010", customer_name: "Zákazník Zkušební", archived: false, created_at: cas(60), updated_at: cas(60) }];
  data.sms_messages = [zprava(1, "Dobrý den, první zpráva", 60)];
  return data;
}

async function start(page: Page, data: Data) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/sms_prehled", (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill({
    status: 200, headers: CORS, contentType: "application/json",
    body: JSON.stringify(r.request().postDataJSON().p_archiv ? [] : data.sms_conversations.map((k) => ({ ...k, zobrazene_jmeno: k.customer_name, neprectene: 0, posledni_text: "náhled", posledni_smer: "inbound", posledni_at: cas(60) }))),
  })));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}
const jdi = (page: Page, detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);
const navratSite = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));

test("Otevřený SMS chat dotáhne zmeškanou odpověď", async ({ page }) => {
  const data = dataSeSms();
  await start(page, data);
  await jdi(page, { page: "sms" });
  await page.locator(".sms-radek").first().click();
  await expect(page.getByText("Dobrý den, první zpráva")).toBeVisible();
  data.sms_messages.push(zprava(2, "Odpověď, která přišla při uspání", 1));
  await navratSite(page);
  await expect(page.getByText("Odpověď, která přišla při uspání")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Dobrý den, první zpráva")).toHaveCount(1);
});

test("Výpadek při otevření SMS chatu není „SMS nejsou aktivované“", async ({ page }) => {
  await start(page, dataSeSms());
  await jdi(page, { page: "sms" });
  let vypadek = true;
  await page.route("**/rest/v1/sms_messages*", (r) => (!vypadek || r.request().method() === "OPTIONS" ? r.fallback()
    : r.fulfill({ status: 500, headers: CORS, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "vypadek" }) })));
  await page.locator(".sms-radek").first().click();
  const chyba = page.getByText("Konverzaci se nepodařilo načíst");
  await expect(chyba).toBeVisible({ timeout: 15_000 });
  vypadek = false;
  await expect(page.getByText("Dobrý den, první zpráva")).toBeVisible({ timeout: 25_000 });
  await expect(chyba).toHaveCount(0);
});

test("Zákazníci a komentáře zakázky dotáhnou zmeškané změny", async ({ page }) => {
  const data = vytvorData(20);
  const t = data.tickets[0] as { id: string };
  data.ticket_comments = [];
  await start(page, data);
  await jdi(page, { page: "customers" });
  await expect(page.getByText(String(data.customers[0].name)).first()).toBeVisible();
  data.customers.unshift({ ...data.customers[0], id: crypto.randomUUID(), name: "Zmeškaný Zákazník", phone: null, phone_norm: null, created_at: cas(0) });
  await navratSite(page);
  await expect(page.getByText("Zmeškaný Zákazník").first()).toBeVisible({ timeout: 10_000 });

  await jdi(page, { page: "orders", openTicketId: t.id });
  await page.locator(".zk-detail").waitFor();
  await page.waitForTimeout(800);
  data.ticket_comments.push({ id: crypto.randomUUID(), ticket_id: t.id, service_id: SERVIS, author: "Kolega", author_id: null, author_nickname: "Kolega", author_avatar_url: null, content: "Zmeškaný komentář", pinned: false, created_at: cas(0) });
  await navratSite(page);
  await expect(page.locator(".zk-detail").getByText("Zmeškaný komentář")).toBeVisible({ timeout: 12_000 });
});
