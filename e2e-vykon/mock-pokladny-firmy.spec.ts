import { expect, test, type Page } from "@playwright/test";
import { POBOCKA, pripojBackend, SERVIS, vytvorData } from "./mock/backend";

/**
 * Pokladny podle firem: kam se platba zapíše, určuje server. Obsluha to musí
 * vidět před zaplacením i po něm, jinak peníze skončí v jiném šuplíku.
 *
 * SNIMKY=/slozka uloží snímky oken.
 */
const HLAVNI = "99999999-0000-4000-8000-000000000001";
const BETA = "99999999-0000-4000-8000-000000000002";
const FIRMA = "77777777-0000-4000-8000-000000000001";
const PLATBA = "99999999-0000-4000-8000-0000000000aa";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };

type Nastaveni = {
  /** Režim první pokladny a druhá pokladna firmy Beta. */
  rozdelene: boolean;
  /** Odpověď platba_firma; null = server firmu neřeší. */
  firma: Record<string, unknown> | null;
  /** Kam server platbu zapíše. */
  cil: string;
  /** Odpověď o firmě přijde až po uvolnění. */
  cekej?: Promise<void>;
};

async function priprav(page: Page, n: Nastaveni) {
  const data = vytvorData(3) as Record<string, Record<string, unknown>[]>;
  const pokladna = (id: string, nazev: string, poradi: number, dalsi: Record<string, unknown>) => ({ id, service_id: SERVIS, branch_id: POBOCKA, nazev, pocatecni_stav: 0, poradi, archivovana_at: null, ...dalsi });
  data.service_settings = [{ service_id: SERVIS, config: { pokladna: true, pokladna_stav_po_platbe: "" } }];
  data.pokladny = [
    pokladna(HLAVNI, "Pult", 0, n.rozdelene ? { firma_rezim: "hlavni", firma_id: null } : {}),
    pokladna(BETA, "Zadní", 1, n.rozdelene ? { firma_rezim: "firma", firma_id: FIRMA } : {}),
  ];
  data.firmy = [{ id: FIRMA, service_id: SERVIS, nazev: "Firma Beta", kod: "B", archivovana: false, poradi: 0 }];
  data.invoices = [];
  for (const t of data.tickets) Object.assign(t, { status: "done", ukazka: false, deleted_at: null, performed_repairs: [{ id: "r1", name: "Výměna displeje", type: "manual", price: 900 }] });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });

  const platby: Record<string, unknown>[] = [];
  const zapisy: Record<string, unknown>[] = [];
  const rpc = (nazev: string, odpoved: (telo: Record<string, unknown>) => unknown) =>
    page.route(`**/rest/v1/rpc/${nazev}`, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(await odpoved(route.request().postDataJSON())) });
    });
  const pohyb = (telo: Record<string, unknown>, id: string, kam: unknown) => ({ id, service_id: SERVIS, pokladna_id: kam, ticket_id: telo.p_ticket_id ?? null, smer: "prijem", druh: telo.p_druh, castka: telo.p_castka, zpusob: telo.p_zpusob, created_at: new Date().toISOString() });
  await rpc("platba_firma", async () => { await n.cekej; return n.firma; });
  await rpc("pokladna_zaplatit", (t) => { platby.push(t); return pohyb(t, PLATBA, n.cil); });
  await rpc("pokladna_zapis", (t) => { zapisy.push(t); return pohyb(t, crypto.randomUUID(), t.p_k_platbe ? n.cil : t.p_pokladna_id); });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  const seznam = page.locator('[data-tour="orders-list"]');
  await seznam.waitFor({ timeout: 30_000 });
  const kod = String(data.tickets[0].code);
  return {
    kod, platby, zapisy,
    okno: page.getByRole("dialog").filter({ hasText: "K zaplacení" }),
    zeZakazky: async () => {
      await seznam.getByText(kod).first().click();
      await page.getByRole("button", { name: /^Zaplatit/ }).click();
    },
    zPokladny: async () => {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "pokladna" } })));
      await expect(page.locator(".str-pokladna").getByText("V pokladně")).toBeVisible();
    },
  };
}

async function snimek(page: Page, nazev: string) {
  if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/${nazev}.png` });
}

const FIRMA_BETA = { nazev: "Firma Beta", kod: "B", eet: true };

test("ze zakázky: platba jde do pokladny firmy a okno i hláška ji pojmenují", async ({ page }) => {
  let uvolni = () => {};
  const t = await priprav(page, { rozdelene: true, cil: BETA, firma: { ...FIRMA_BETA, pokladna_id: BETA, pokladna_nazev: "Zadní", pokladna_sedi: true }, cekej: new Promise((r) => { uvolni = r; }) });
  await t.zeZakazky();
  await expect(t.okno).toBeVisible();
  // Než server odpoví, okno o pokladně nic netvrdí.
  await expect(t.okno).not.toContainText("do pokladny");
  uvolni();
  const cil = t.okno.locator("[data-cilova-pokladna]");
  await expect(cil).toHaveText("Zapíše se do pokladny Zadní");
  await expect(t.okno).toContainText("· do pokladny Zadní");
  await expect(t.okno).not.toContainText("Pult");
  await snimek(page, "okno-jina-pokladna");
  await t.okno.getByLabel("Dýško", { exact: true }).fill("50");
  await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zaplaceno 900\sKč \+ dýško 50\sKč do pokladny Zadní · /).first()).toBeVisible();
  expect(t.platby).toHaveLength(1);
  expect(t.platby[0].p_pokladna_id, "klient směrování neduplikuje").toBe(HLAVNI);
  expect(t.zapisy[0]).toMatchObject({ p_kategorie: "Dýško", p_k_platbe: PLATBA });
});

test("ze stránky Pokladna: hláška pojmenuje pokladnu a u výběru je vidět firma", async ({ page }) => {
  const t = await priprav(page, { rozdelene: true, cil: BETA, firma: { ...FIRMA_BETA, pokladna_id: BETA, pokladna_nazev: "Zadní", pokladna_sedi: true } });
  await t.zPokladny();
  const vyber = page.getByRole("group", { name: "Pokladna", exact: true });
  await expect(vyber.getByRole("button", { name: "Zadní · Firma Beta" })).toBeVisible();
  await expect(vyber.getByRole("button", { name: /^Pult · / })).toHaveAttribute("aria-pressed", "true");
  await snimek(page, "stranka-pokladna");
  await page.getByRole("button", { name: "Hotově", exact: true }).first().click();
  await expect(t.okno.locator("[data-cilova-pokladna]")).toHaveText("Zapíše se do pokladny Zadní");
  await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zaplaceno 900\sKč do pokladny Zadní · /).first()).toBeVisible();
});

test("firma bez vlastní pokladny: okno upozorní, platba projde", async ({ page }) => {
  const t = await priprav(page, { rozdelene: true, cil: HLAVNI, firma: { nazev: "Firma Gama", kod: "G", eet: true, pokladna_id: HLAVNI, pokladna_nazev: "Pult", pokladna_sedi: false } });
  await t.zeZakazky();
  const cil = t.okno.locator("[data-cilova-pokladna]");
  await expect(cil).toContainText("Zapíše se do pokladny Pult");
  await expect(cil).toContainText("Firma Gama nemá na této pobočce vlastní pokladnu, peníze proto půjdou sem.");
  await snimek(page, "okno-chybi-pokladna");
  await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zaplaceno 900\sKč · /).first()).toBeVisible();
  expect(t.platby).toHaveLength(1);
});

test("příjem do pokladny firmy patří jen té firmě", async ({ page }) => {
  const t = await priprav(page, { rozdelene: true, cil: BETA, firma: null });
  await t.zPokladny();
  const prijem = page.getByRole("dialog").filter({ hasText: "Příjem do pokladny" });
  const zapis = async () => {
    await page.getByRole("button", { name: "Příjem", exact: true }).click();
    await expect(prijem.locator("[data-firma-prijmu]")).toBeVisible();
    await expect(prijem.getByLabel("Firma příjmu")).toHaveCount(0);
  };
  await zapis();
  await expect(prijem).not.toContainText("Firma Beta");
  await prijem.getByLabel("Částka").fill("100");
  await prijem.getByRole("button", { name: "Zapsat" }).click();
  await expect(prijem).toBeHidden();
  await page.getByRole("button", { name: "Zadní · Firma Beta" }).click();
  await zapis();
  await expect(prijem.locator("[data-firma-prijmu]")).toContainText("Firma Beta");
  await snimek(page, "prijem-firma");
  await prijem.getByLabel("Částka").fill("200");
  await prijem.getByRole("button", { name: "Zapsat" }).click();
  await expect(prijem).toBeHidden();
  expect(t.zapisy.map((z) => [z.p_pokladna_id, z.p_firma_id])).toEqual([[HLAVNI, null], [BETA, FIRMA]]);
});

test("servis bez rozdělení: okno, hláška, výběr ani příjem se nemění", async ({ page }) => {
  const t = await priprav(page, { rozdelene: false, cil: HLAVNI, firma: { ...FIRMA_BETA, pokladna_id: HLAVNI, pokladna_nazev: "Pult", pokladna_sedi: true } });
  await t.zeZakazky();
  await expect(t.okno.locator("[data-firma-platby]")).toContainText("Firma Beta (B)");
  await expect(t.okno).toContainText("· do pokladny Pult");
  await expect(t.okno.locator("[data-cilova-pokladna]")).toHaveCount(0);
  await t.okno.getByRole("button", { name: /^Zaplaceno/ }).click();
  await expect(page.getByText(/Zaplaceno 900\sKč · /).first()).toBeVisible();
  await t.zPokladny();
  const vyber = page.getByRole("group", { name: "Pokladna", exact: true });
  await expect(vyber.getByRole("button")).toHaveText(["Pult", "Zadní"]);
  await page.getByRole("button", { name: "Příjem", exact: true }).click();
  await expect(page.getByLabel("Firma příjmu").locator("option")).toHaveText(["Hlavní firma (podle pobočky)", "Firma Beta"]);
});
