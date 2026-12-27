import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nastavení → SMS: spárování iPhonu, přes který servis posílá SMS z vlastního čísla. */
async function otevri(page: Page, adresa: string, stav: () => unknown) {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const volani: string[] = [];
  await page.route("**/rest/v1/rpc/sms_brana_*", async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const fn = new URL(r.request().url()).pathname.split("/").pop()!;
    if (fn !== "sms_brana_stav") volani.push(`${fn} ${JSON.stringify(r.request().postDataJSON())}`);
    const telo = fn === "sms_brana_stav" ? stav() : fn === "sms_brana_zaloz" ? "ABCDE-FGH23" : null;
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(telo) });
  });
  await page.goto(adresa);
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  return volani;
}
const telefon = (z: Record<string, unknown> = {}) => ({ cislo: "+420601000091", sparovano: true, zarizeni: "iPhone", naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0, ...z });

test("bez zapnutí zkoušky se párování nenabízí", async ({ page }) => {
  await otevri(page, "/", () => null);
  await expect(page.getByTestId("sms-doplnky")).toBeVisible();
  await expect(page.getByTestId("sms-iphone")).toHaveCount(0);
});

test("spárování ukáže kód, potom stav, a telefon jde odpojit", async ({ page }) => {
  let stav: unknown = null;
  const volani = await otevri(page, "/?iphone-sms=1", () => stav);
  const karta = page.getByTestId("sms-iphone");
  await karta.getByLabel("Číslo SIM karty v iPhonu").fill("601 000 091");
  await karta.getByRole("button", { name: "Spárovat telefon" }).click();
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
