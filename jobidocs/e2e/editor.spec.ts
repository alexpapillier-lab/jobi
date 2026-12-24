/**
 * Editor šablon ve skutečné aplikaci: přidání bloku, Zpět/Znovu, návrat
 * k výchozí šabloně a přepnutí ukázkových dat.
 *
 * Síť pod nohy před přestavbou editoru – tyhle cesty používá každý, kdo
 * šablonu upravuje, a žádný test je dřív neprošel od kliknutí po výsledek
 * v náhledu.
 */
import { test, expect } from "@playwright/test";
import { E2E_SERVICE_ID, pockejNaApi, poslikontext, spustAplikaci, ukonci, type SpustenaAplikace } from "./pomocnici";

let a: SpustenaAplikace;

test.beforeEach(async () => {
  a = await spustAplikaci();
  await pockejNaApi(a.api);
  await poslikontext(a.api);
  await expect(a.okno.frameLocator("iframe.cv-frame").locator("section.page[data-main]")).toBeVisible();
});

test.afterEach(async () => {
  if (a) await ukonci(a);
});

test("přidaný blok je v osnově i v náhledu; Zpět ho odebere, Znovu vrátí", async () => {
  const { okno } = a;
  const nahled = okno.frameLocator("iframe.cv-frame");
  const cary = nahled.locator(".blk-divider");
  const pred = await cary.count();
  const zpet = okno.locator('button[title^="Zpět"]');
  const znovu = okno.locator('button[title^="Znovu"]');
  await expect(zpet).toBeDisabled();

  await okno.getByRole("button", { name: "+ Přidat blok" }).click();
  await okno.locator(".dlg").locator(".ab-item", { hasText: "Oddělovací čára" }).click();
  await expect(okno.locator(".dlg")).toHaveCount(0);
  await expect(cary).toHaveCount(pred + 1);
  await expect(okno.getByText("● Neuložené změny")).toBeVisible();

  await zpet.click();
  await expect(cary).toHaveCount(pred);
  await znovu.click();
  await expect(cary).toHaveCount(pred + 1);

  expect(a.chyby, `chyby v konzoli okna:\n${a.chyby.join("\n")}`).toEqual([]);
});

test("Výchozí šablona vrátí úpravy dokladu a nechá se vzít zpět", async () => {
  const { okno } = a;
  const pismo = okno.locator(".in-row", { hasText: "Velikost písma" }).locator("input");
  const puvodni = await pismo.inputValue();
  const vychozi = okno.getByRole("button", { name: "Výchozí šablona" });
  // Neupravený doklad tlačítko nenabízí – není co vracet.
  await expect(vychozi).toHaveCount(0);

  await pismo.fill(puvodni === "12" ? "11" : "12");
  await expect(vychozi).toBeVisible();

  await vychozi.click();
  const dialog = okno.locator(".dlg");
  await expect(dialog).toContainText("Vrátit výchozí šablonu?");
  await dialog.getByRole("button", { name: "Zrušit" }).click();
  await expect(pismo).not.toHaveValue(puvodni);

  await vychozi.click();
  await okno.locator(".dlg").getByRole("button", { name: "Vrátit výchozí" }).click();
  await expect(pismo).toHaveValue(puvodni);
  await expect(vychozi).toHaveCount(0);

  await okno.locator('button[title^="Zpět"]').click();
  await expect(pismo).not.toHaveValue(puvodni);
});

test("dlouhá ukázková data ukážou víc stran než krátká", async () => {
  const { okno } = a;
  const stav = okno.locator(".ed-toolbar .ed-status", { hasText: /stran/ });
  await expect(stav).toContainText("1 strana");

  await okno.locator(".doc-type-tabs button", { hasText: "Diagnostika zařízení" }).click();
  const data = okno.locator('select[title="Jaká data se ukážou v náhledu"]');
  await data.selectOption("long");
  await expect(stav).toContainText(/[2-9] stran/);
  await expect(okno.frameLocator("iframe.cv-frame").locator("section.page")).not.toHaveCount(1);
});

test("úprava jednoho dokladu nezmění druhý", async () => {
  const { okno } = a;
  const pismo = okno.locator(".in-row", { hasText: "Velikost písma" }).locator("input");
  const puvodni = await pismo.inputValue();
  const nove = puvodni === "12" ? "11" : "12";
  await pismo.fill(nove);

  await okno.locator(".doc-type-tabs button", { hasText: "Záruční list" }).click();
  await expect(okno.locator(".doc-type-tabs button.active")).toHaveText(/Záruční list/);
  await expect(okno.locator(".doc-type-tabs button.active .tab-dot")).toHaveCount(0);

  await okno.locator(".doc-type-tabs button", { hasText: "Zakázkový list" }).click();
  await expect(pismo).toHaveValue(nove);
  await expect(okno.locator(".doc-type-tabs button.active .tab-dot")).toBeVisible();
});

test("Tiskárna: počet kopií podle dokladu se uloží a přežije znovunačtení", async () => {
  const { okno } = a;
  await okno.getByRole("button", { name: "Tiskárna" }).click();
  const kopie = okno.locator("#kopie-zakazkovy_list");
  await expect(kopie).toHaveValue("1");
  const ulozit = okno.getByRole("button", { name: "Uložit", exact: true });
  await expect(ulozit).toBeDisabled();

  await kopie.selectOption("2");
  await ulozit.click();
  await expect(okno.locator(".ed-status.ok")).toContainText("Uloženo");

  const ulozeno = (await (await fetch(`${a.api}/v1/settings?service_id=${E2E_SERVICE_ID}`)).json()) as { copies?: Record<string, number> };
  expect(ulozeno.copies).toEqual({ zakazkovy_list: 2 });

  await okno.reload();
  await okno.getByRole("button", { name: "Tiskárna" }).click();
  await expect(okno.locator("#kopie-zakazkovy_list")).toHaveValue("2");
  await expect(okno.locator("#kopie-faktura")).toHaveValue("1");
});
