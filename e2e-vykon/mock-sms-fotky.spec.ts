import { expect, test } from "@playwright/test";
import { pripojBackend, posliZmenu, vytvorData } from "./mock/backend";

/** Fotky z MMS v SMS chatu: text přijde první, fotka potom, kliknutím se zvětší. */
const KONV = "abababab-0000-4000-8000-000000000001";
const VETA = "[Příloha je v telefonu v aplikaci Jobi SMS]";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const svg = (barva: string, s: number, v: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${v}"><rect width="100%" height="100%" fill="${barva}"/><rect x="30%" y="15%" width="40%" height="70%" rx="40" fill="#222"/><path d="M${s * 0.35} ${v * 0.25} L${s * 0.6} ${v * 0.5} L${s * 0.42} ${v * 0.75}" stroke="#fff" stroke-width="8" fill="none"/></svg>`;

test("fotka od zákazníka se ukáže v chatu a jde zvětšit", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = data.services[0].id;
  const zprava = (n: number, body: string) => ({
    id: `cdcdcdcd-0000-4000-8000-00000000000${n}`, conversation_id: KONV, service_id, direction: "inbound", body,
    sent_at: new Date(Date.now() - (10 - n) * 60_000).toISOString(), read_at: new Date().toISOString(), status: null, chyba_kod: null,
  });
  const fotka = (id: string, n: number, sirka: number, vyska: number) => ({ id, message_id: zprava(n, "").id, cesta: `s/${n}/${id}.jpg`, sirka, vyska });
  let fotky = [fotka("prvni", 1, 1600, 1200), fotka("druha", 1, 1200, 1600)];
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id, active: true, phone_number: "+420700000000" }];
  data.sms_conversations = [{ id: KONV, service_id, customer_phone: "+420700111222", customer_name: "Jana Zkušební", ticket_id: null, archived: false, updated_at: new Date().toISOString() }];
  data.sms_messages = [zprava(1, "Takhle to vypadá po pádu, jde to opravit?"), zprava(2, VETA)];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/sms_prehled", (r) => r.fulfill({
    status: 200, headers: { ...cors, "content-type": "application/json" },
    body: JSON.stringify([{ ...data.sms_conversations[0], zobrazene_jmeno: "Jana Zkušební", customer_id: null, ticket_code: null, ticket_status: null, ticket_zarizeni: null, posledni_text: "[Fotka]", posledni_smer: "inbound", posledni_at: new Date().toISOString(), posledni_stav: null, posledni_chyba: null, neprectene: 0 }]),
  }));
  await page.route("**/rest/v1/sms_fotky*", (r) => r.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify([...fotky].reverse()) }));
  await page.route("**/storage/v1/object/sign/sms-fotky*", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const { paths } = r.request().postDataJSON() as { paths: string[] };
    return r.fulfill({ status: 200, headers: { ...cors, "content-type": "application/json" }, body: JSON.stringify(paths.map((path) => ({ path, error: null, signedURL: `/object/sign/sms-fotky/${path}?token=t` }))) });
  });
  await page.route("**/storage/v1/object/sign/sms-fotky/**", (r) => r.fulfill({ status: 200, headers: { ...cors, "content-type": "image/svg+xml" }, body: r.request().url().includes("druha") ? svg("#c9b38b", 1200, 1600) : svg("#8fa7b5", 1600, 1200) }));

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "sms" } })));
  await page.getByTestId("sms-konverzace").first().click();
  const stranka = page.locator('[data-tour="page-sms"]');
  const nahledy = stranka.getByRole("button", { name: /Zvětšit fotku od zákazníka/ });
  await expect(nahledy).toHaveCount(2);
  await expect(stranka.getByText(VETA)).toBeVisible();

  // iPhone nahrál fotku k druhé zprávě: objeví se bez obnovení a věta zmizí.
  fotky = [...fotky, fotka("treti", 2, 1600, 1200)];
  posliZmenu(data as never, "sms_messages", zprava(2, "[Fotka]"));
  await expect(nahledy).toHaveCount(3);
  await expect(stranka.getByText(VETA)).toHaveCount(0);
  await expect(stranka.getByTestId("sms-fotky").last().locator("..").getByText("[Fotka]")).toHaveCount(0);
  await expect.poll(() => nahledy.last().locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1600);
  await expect(nahledy.last()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: process.env.SNIMEK ?? "test-results/sms-fotky.png" });

  await nahledy.first().click();
  const okno = page.getByRole("dialog", { name: "Zvětšit fotku" });
  await expect(okno.getByRole("img")).toBeVisible();
  expect((await okno.getByRole("img").boundingBox())!.width).toBeGreaterThan(500);
  await page.keyboard.press("Escape");
  await expect(okno).toHaveCount(0);
  await expect(nahledy).toHaveCount(3);
});
