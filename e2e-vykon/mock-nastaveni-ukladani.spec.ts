import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Ukládání v Nastavení: desetinná čárka, změny od kolegy a mazání s dotazem. */
async function otevri(page: Page, subsection: string, config: Record<string, unknown>) {
  const data = vytvorData(20) as Record<string, unknown[]>;
  const servis = (data.services[0] as { id: string }).id;
  const radek = { service_id: servis, config };
  data.service_settings = [radek];
  data.service_entitlements.push({ service_id: servis, module: "tym", active: true, valid_until: null, quota: null });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const ulozeno: Record<string, unknown>[] = [];
  await page.route("**/rest/v1/rpc/update_service_settings", (r) => {
    if (r.request().method() === "POST") ulozeno.push((r.request().postDataJSON() as { p_patch: { config: Record<string, unknown> } }).p_patch.config);
    return r.fallback();
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate((s) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: s } })), subsection);
  return { radek, ulozeno };
}

test("odměna 2,5 % se uloží jako 2,5, ne 25", async ({ page }) => {
  const { ulozeno } = await otevri(page, "service_odmeny", { odmeny: { pravidla: [{ id: "p1", nazev: "Čištění", hledat: "čištění", typ: "procento", hodnota: 10, komu: "pridal", aktivni: true }] } });
  const pole = page.getByLabel("Hodnota odměny");
  await pole.click();
  await pole.press("ControlOrMeta+a");
  await pole.pressSequentially("2,5");
  await expect(pole).toHaveValue("2,5");
  await pole.blur();
  await expect.poll(() => JSON.stringify(ulozeno.at(-1) ?? {})).toContain('"hodnota":2.5');
});

test("přepínač v rezervacích nevrátí otevírací dobu, kterou mezitím změnil kolega", async ({ page }) => {
  const rezervace = { zapnuto: true, dny: [1, 2, 3, 4, 5], od: "09:00", do: "17:00", krokMin: 30, svatky: false };
  const { radek, ulozeno } = await otevri(page, "orders_rezervace", { rezervace });
  await expect(page.locator('[data-tour="settings-rezervace-hodiny"] input').first()).toHaveValue("09:00");
  radek.config = { rezervace: { ...rezervace, od: "07:30" } };
  await page.locator('[data-tour="settings-rezervace-hodiny"] select').selectOption("60");
  await expect.poll(() => ulozeno.length).toBe(1);
  expect(ulozeno[0]).toMatchObject({ rezervace: { od: "07:30", krokMin: 60 } });
  await expect(page.locator('[data-tour="settings-rezervace-hodiny"] input').first()).toHaveValue("07:30");
});

test("šablona kontroly se smaže až po potvrzení", async ({ page }) => {
  const sablony = [{ id: "a", nazev: "Naše kola", klicovaSlova: [], polozky: ["Brzdy"] }, { id: "b", nazev: "Naše telefony", klicovaSlova: ["iphone"], polozky: ["Displej"] }];
  const { ulozeno } = await otevri(page, "orders_kontrola", { kontrolniSeznamy: sablony });
  await page.getByRole("button", { name: "Smazat", exact: true }).first().click();
  const okno = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await expect(page.getByText("Smazat šablonu?")).toBeVisible();
  expect(ulozeno).toHaveLength(0);
  await okno.getByRole("button", { name: "Smazat", exact: true }).click();
  await expect.poll(() => ulozeno.length).toBe(1);
  expect((ulozeno[0].kontrolniSeznamy as unknown[]).length).toBe(1);
});
