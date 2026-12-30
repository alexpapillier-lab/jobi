import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Konec platnosti zkušební verze Jobi SMS (TestFlight) v Nastavení a ve zvonku, doporučený provoz na pobočce. */
const za = (dni: number) => new Date(Date.now() + dni * 86_400_000).toISOString();
const zdravi = { rezim: "server", baterie: 100, nabijeni: true, usporny: false, oznameni: true, zvuk_chyba: false, duvod: null, verze: "1.0 (10)" };

async function otevri(page: Page, vzhled: "novy" | "stary", telefon: Record<string, unknown>, z: Record<string, unknown> = zdravi) {
  if (vzhled === "stary") await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id: data.tickets[0].service_id, active: true, twilio_number: "+420700000000" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  const odpovez = (rpc: string, telo: unknown) => page.route(`**/rest/v1/rpc/${rpc}*`, (r) =>
    r.fulfill(r.request().method() === "OPTIONS" ? { status: 204, headers: cors } : { status: 200, headers: cors, body: JSON.stringify(telo) }));
  const t = { branch_id: null, pobocka: null, naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0, ...telefon };
  await odpovez("sms_telefony_stav", [{ ...t, zdravi: z }]);
  await odpovez("sms_brany_prehled", [{ ...t, cislo: "+420601000091", sparovano: true, zarizeni: "iPhone" }]);
  await odpovez("sms_brana_zkouska_stav", null);
  await odpovez("sms_vypadky_oznameni", []);
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
}
const nastaveni = (page: Page) => page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
/** Jednorázová bublina o novém vzhledu by na snímku zakrývala zvonek. */
const zavriNovinku = async (page: Page) => {
  const x = page.locator("div").filter({ hasText: /^iJobi má nový vzhled/ }).getByRole("button", { name: /Zavřít/ }).first();
  if (await x.isVisible()) await x.click();
};
const snimek = async (page: Page, nazev: string) => {
  if (!process.env.SNIMKY) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${process.env.SNIMKY}/${nazev}.png` });
};

for (const vzhled of ["novy", "stary"] as const) {
  test(`${vzhled} vzhled: varování 14 dní předem v Nastavení i ve zvonku`, async ({ page }) => {
    await otevri(page, vzhled, { sestaveni: "10", testflight_do: za(9) });
    const zvonek = page.locator("[data-oznameni-tlacitko]").filter({ visible: true }).first();
    await expect(zvonek).toHaveAccessibleName(/nepřečten/);
    if (process.env.SNIMKY) await zavriNovinku(page);
    await zvonek.click();
    const okno = page.getByRole("dialog", { name: "Oznámení" });
    await expect(okno).toContainText("Aktualizujte Jobi SMS v iPhonu");
    await expect(okno).toContainText("Nová pozvánka není potřeba.");
    await snimek(page, `testflight-zvonek-${vzhled}`);
    await page.keyboard.press("Escape");
    await expect(zvonek).toHaveAccessibleName("Oznámení");
    await nastaveni(page);
    const stav = page.getByTestId("sms-iphone-stav");
    await expect(stav).toContainText("Telefon posílá, ale brzy nemusí");
    await expect(stav).toContainText("platí přibližně do");
    await expect(page.getByTestId("sms-iphone-provoz")).toContainText("telefon na nabíječce");
    await stav.scrollIntoViewIfNeeded();
    await snimek(page, `testflight-brzy-${vzhled}`);
  });

  test(`${vzhled} vzhled: po vypršení řekne, že aplikace nejde otevřít a co udělat`, async ({ page }) => {
    await otevri(page, vzhled, { online: false, ceka: 2, naposledy_at: za(-2), testflight_do: za(-1) });
    await nastaveni(page);
    const stav = page.getByTestId("sms-iphone-stav");
    await expect(stav).toContainText("Aplikace Jobi SMS vypršela");
    await expect(stav).toContainText("už nejde otevřít");
    await expect(stav).toContainText("klepněte na Aktualizovat");
    await expect(stav).not.toContainText("Otevřete v něm aplikaci Jobi SMS");
    await stav.scrollIntoViewIfNeeded();
    await snimek(page, `testflight-vyprselo-${vzhled}`);
  });
}

test("dlouho platná verze jen ukáže datum a starý telefon s neslyšitelným zvukem se zobrazí dál", async ({ page }) => {
  await otevri(page, "novy", { testflight_do: za(60) }, { ...zdravi, rezim: "zvuk" });
  await nastaveni(page);
  const stav = page.getByTestId("sms-iphone-stav");
  await expect(stav).toContainText("Telefon je připravený");
  await expect(stav).toContainText("Zkušební verze aplikace platí přibližně do:");
  await expect(stav).toContainText("Neslyšitelný zvuk");
  await stav.scrollIntoViewIfNeeded();
  await snimek(page, "testflight-ok");
});

test("telefon, který platnost nehlásí, vypadá jako dosud", async ({ page }) => {
  await otevri(page, "novy", {});
  await nastaveni(page);
  await expect(page.getByTestId("sms-iphone-stav")).toContainText("Telefon je připravený");
  await expect(page.getByTestId("sms-iphone-stav")).not.toContainText("Zkušební verze");
});
