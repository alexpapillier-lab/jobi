import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Výpadek iPhonu pro SMS ve zvonku Oznámení a přepínač e-mailu v nastavení. */
test("výpadek je ve zvonku, po přečtení a obnovení už nesvítí jako nový, e-mail jde vypnout", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id: data.tickets[0].service_id, active: true, twilio_number: "+420700000000" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  const odpovez = (rpc: string, telo: () => unknown) => page.route(`**/rest/v1/rpc/${rpc}*`, (r) =>
    r.fulfill(r.request().method() === "OPTIONS" ? { status: 204, headers: cors } : { status: 200, headers: cors, body: JSON.stringify(telo()) }));
  const pred = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const telefon = { branch_id: null, pobocka: null, naposledy_at: pred(20), pripraveno: true, online: false, ceka: 2 };
  let vypadky: unknown[] = [{ id: "v1", pobocka: "Praha", druh: "neozyva", ohlaseno_at: pred(3), konec_at: null, ceka: 2, propadlo: 0 }];
  await odpovez("sms_telefony_stav", () => [telefon]);
  await odpovez("sms_brany_prehled", () => [{ ...telefon, cislo: "+420601000000", sparovano: true, zarizeni: "iPhone" }]);
  await odpovez("sms_vypadky_oznameni", () => vypadky);

  const pady: string[] = [];
  page.on("pageerror", (e) => pady.push(String(e)));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });

  const zvonek = page.locator("[data-oznameni-tlacitko]").filter({ visible: true }).first();
  // Jednorázová zpráva o novém vzhledu se do zvonku počítá taky.
  await page.getByText("Jobi má nový vzhled").waitFor();
  await expect(zvonek).toHaveAccessibleName("Oznámení, 2 nepřečtených");
  await zvonek.click();
  const okno = page.getByRole("dialog", { name: "Oznámení" });
  await expect(okno).toContainText("iPhone pobočky Praha neposílá SMS");
  await expect(okno).toContainText("Čeká na odeslání: 2");
  await page.keyboard.press("Escape");
  await expect(zvonek).toHaveAccessibleName("Oznámení");

  await page.reload();
  await page.getByTestId("iphone-stav").waitFor({ timeout: 20_000 });
  await expect(zvonek).toHaveAccessibleName("Oznámení");
  await zvonek.click();
  await expect(okno).toContainText("iPhone pobočky Praha neposílá SMS");
  await page.waitForTimeout(400); // doběhne animace panelu
  await page.screenshot({ path: process.env.SNIMEK ?? "test-results/vypadek.png" });
  await page.keyboard.press("Escape");
  await expect(zvonek).toHaveAccessibleName("Oznámení");

  vypadky = [{ ...(vypadky[0] as object), konec_at: pred(0), propadlo: 1 }];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(zvonek).toHaveAccessibleName("Oznámení, 1 nepřečtených");
  await zvonek.click();
  await expect(okno).toContainText("iPhone pobočky Praha zase posílá SMS");
  await page.waitForTimeout(400); // doběhne animace panelu
  await page.screenshot({ path: (process.env.SNIMEK ?? "test-results/vypadek.png").replace(".png", "-konec.png") });
  await okno.getByRole("button", { name: "Vymazat hlášky" }).click();
  const znovu = page.waitForResponse("**/rpc/sms_vypadky_oznameni*");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await znovu;
  await expect(okno).toContainText("Nic nového");
  await page.keyboard.press("Escape");

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  const prepinac = page.getByRole("switch", { name: "Poslat e-mail, když telefon přestane posílat SMS" });
  await expect(prepinac, pady.join("; ")).toBeChecked();
  const ulozeni = page.waitForRequest((r) => r.url().includes("/rpc/update_service_settings") && r.method() === "POST");
  await prepinac.click();
  expect((await ulozeni).postData()).toContain('"sms_iphone_vypadek":{"email":false}');
  await expect(prepinac).not.toBeChecked();
  await page.waitForTimeout(400);
  await page.screenshot({ path: (process.env.SNIMEK ?? "test-results/vypadek.png").replace(".png", "-nastaveni.png") });
  expect(pady).toEqual([]);
});
