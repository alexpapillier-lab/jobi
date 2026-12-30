import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Nastavení → SMS → Jména u hovorů a poznámky, v novém i starém vzhledu. */
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };

async function otevri(page: Page, stary: boolean, sparovano = true) {
  const s = { zapnuto: false, telefony: [{ pobocka: null, povoleno: null as boolean | null, pocet: 0, ozval_at: null as string | null }], ulozeno: [] as boolean[], zakazka: "" };
  if (stary) await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary", novyVzhled: false } })));
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.ticket_comments = [{ id: "c0000000-0000-4000-8000-0000000000c1", ticket_id: data.tickets[0].id, service_id: SERVIS, author: "Telefon servisu", author_id: null, author_nickname: null, author_avatar_url: null, content: "Po hovoru 30. 12. 2026 14:05: Přijde zítra odpoledne", pinned: false, created_at: "2026-12-30T13:07:00Z" }];
  s.zakazka = String(data.tickets[0].id);
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route(/\/rest\/v1\/rpc\/sms_(brany_prehled|telefony_stav|volajici_)/, async (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
    const fn = new URL(r.request().url()).pathname.split("/").pop()!;
    if (fn === "sms_volajici_uloz") {
      s.zapnuto = (r.request().postDataJSON() as { p_zapnuto: boolean }).p_zapnuto;
      s.ulozeno.push(s.zapnuto);
      return r.fulfill({ status: 200, headers: CORS, body: "null" });
    }
    const telo = fn === "sms_volajici_nastaveni" ? { zapnuto: s.zapnuto, telefony: s.telefony }
      : sparovano ? [{ branch_id: null, cislo: "+420601000091", sparovano: true, zarizeni: "iPhone", naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0 }] : [];
    return r.fulfill({ status: 200, headers: CORS, body: JSON.stringify(telo) });
  });
  await page.goto("/?iphone-sms=1");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_sms" } })));
  await page.getByTestId("sms-iphone").waitFor();
  const ui = await page.evaluate(() => document.documentElement.getAttribute("data-ui"));
  if (stary) expect(ui).toBeNull(); else expect(ui).not.toBeNull();
  return s;
}

for (const stary of [false, true]) {
  const vzhled = stary ? "stary" : "novy";
  test.describe(`${vzhled} vzhled`, () => {
    test("výchozí vypnuto, zapnutí se potvrzuje, vypnutí hlídá smazání", async ({ page }) => {
      const s = await otevri(page, stary);
      const karta = page.getByTestId("sms-volajici");
      const prepinac = karta.getByRole("switch", { name: "Zobrazovat jména zákazníků u hovorů" });
      const snimek = async (n: string) => { if (process.env.SNIMKY) await karta.screenshot({ path: `${process.env.SNIMKY}/web-${n}-${vzhled}.png` }); };
      await expect(prepinac).not.toBeChecked();
      await expect(page.getByTestId("sms-volajici-stav")).toHaveCount(0);
      await snimek("vypnuto");

      await prepinac.click();
      const okno = page.getByRole("dialog");
      await expect(okno).toContainText("i na zamčené obrazovce");
      if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/web-potvrzeni-${vzhled}.png` });
      await okno.getByRole("button", { name: "Zrušit" }).click();
      expect(s.ulozeno).toEqual([]);
      await expect(prepinac).not.toBeChecked();

      s.telefony[0] = { pobocka: null, povoleno: false, pocet: 12, ozval_at: new Date().toISOString() };
      await prepinac.click();
      await okno.getByRole("button", { name: "Zapnout" }).click();
      await expect(prepinac).toBeChecked();
      await expect(karta).toContainText("zbývá povolit zobrazování jmen");
      await snimek("zapnuto");

      await prepinac.click();
      await expect(prepinac).not.toBeChecked();
      await expect(karta).toContainText("Telefon čísla ještě nesmazal");
      expect(s.ulozeno).toEqual([true, false]);
    });

    test("bez spárovaného telefonu se karta nenabízí", async ({ page }) => {
      await otevri(page, stary, false);
      await expect(page.getByTestId("sms-volajici")).toHaveCount(0);
    });

    test("poznámka z telefonu je v komentářích zakázky", async ({ page }) => {
      const s = await otevri(page, stary);
      await page.evaluate((id) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: id } })), s.zakazka);
      const text = page.getByText("Přijde zítra odpoledne").first();
      await expect(text).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Telefon servisu").first()).toBeVisible();
      await text.scrollIntoViewIfNeeded();
      if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/web-komentar-${vzhled}.png` });
    });
  });
}
