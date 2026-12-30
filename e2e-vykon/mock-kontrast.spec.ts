import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, POBOCKA, SERVIS, type Tabulky } from "./mock/backend";
import { bezPohybu, den, prihlas, zakladniData } from "./mock/preklad";
import { zmerKontrast, type MaloCitelny } from "./mock/kontrast";

/**
 * Texty v tmavém režimu musí jít přečíst: 4,5 : 1, velké písmo 3 : 1.
 *
 * Každý test projde s jedním vzhledem lištu nové verze, hlavní obrazovky, detail
 * zakázky, okno platby, oznámení a hlášky. Podrobnější stavy (průvodce, dialogy,
 * prázdné obrazovky) změří průchody `mock-preklad-*` s proměnnou KONTRAST,
 * viz mock/preklad.ts.
 *
 * SNIMKY=/slozka uloží snímek každé obrazovky.
 */
test.describe.configure({ mode: "parallel" });

type Vzhled = { vzhled: "novy" | "stary"; motiv: string; radky: "plne" | "vyrazne" | "jemne" };
const VZHLEDY: Vzhled[] = [
  { vzhled: "novy", motiv: "dark", radky: "plne" },
  { vzhled: "novy", motiv: "dark", radky: "vyrazne" },
  { vzhled: "novy", motiv: "dark", radky: "jemne" },
  { vzhled: "stary", motiv: "dark", radky: "plne" },
  { vzhled: "stary", motiv: "dark", radky: "jemne" },
  ...["blue", "green", "orange", "purple", "pink"].map((motiv) => ({ vzhled: "stary" as const, motiv, radky: "plne" as const })),
];

/** Syté i světlé barvy stavů; na oranžové byly podružné texty vidět nejhůř. */
const BARVY_STAVU = ["#F97316", "#FB923C", "#EAB308", "#16A34A", "#2563EB"];
const id = (n: number) => `99999999-0000-4000-8000-${String(n).padStart(12, "0")}`;

function priprav(): Tabulky {
  const data = zakladniData();
  data.service_statuses.forEach((s, i) => { s.bg = BARVY_STAVU[i % BARVY_STAVU.length]; });
  data.tickets.forEach((t) => { t.ukazka = false; });
  data.service_settings = [{ service_id: SERVIS, config: { pokladna: true } }];
  data.pokladny = [{ id: id(1), service_id: SERVIS, branch_id: null, nazev: "Hlavní", pocatecni_stav: 1000, poradi: 0, archivovana_at: null }];
  const pohyb = (n: number, dalsi: Record<string, unknown>) => ({
    id: id(n), service_id: SERVIS, pokladna_id: id(1), ticket_id: null, invoice_id: null, smer: "prijem", druh: "vklad", puvodni_druh: null,
    castka: 500, zpusob: "cash", storno_id: null, poznamka: null, created_at: new Date().toISOString(), ...dalsi,
  });
  data.pokladna_pohyby = [
    pohyb(11, {}),
    pohyb(12, { druh: "zakazka", ticket_id: data.tickets[1].id, castka: 900, zpusob: "card" }),
    pohyb(13, { smer: "vydej", druh: "vyber", castka: 200, poznamka: "Drobný nákup" }),
  ];
  data.sms_conversations = [1, 2].map((n) => {
    const z = data.tickets.filter((t) => t.status !== "issued")[n];
    return {
      id: id(20 + n), service_id: SERVIS, customer_phone: `+42070000010${n}`, customer_name: null, zobrazene_jmeno: `Zákazník ${n}`, customer_id: null, archived: false,
      ticket_id: z.id, ticket_code: z.code, ticket_status: z.status, ticket_zarizeni: z.title, updated_at: den(-n, 9), posledni_text: "Dobrý den",
      posledni_smer: n === 1 ? "inbound" : "outbound", posledni_at: den(-n, 9), posledni_stav: n === 1 ? null : "undelivered", posledni_chyba: null, neprectene: n === 1 ? 2 : 0,
    };
  });
  data.service_phone_numbers = [{ id: id(30), service_id: SERVIS, branch_id: POBOCKA, active: true, phone_number: "+420600000000" }];
  return data;
}

async function start(page: Page, v: Vzhled) {
  await page.addInitScript((v) => {
    localStorage.setItem("jobsheet_theme", v.motiv);
    localStorage.setItem("jobsheet_vzhled_v1", v.vzhled);
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: v.vzhled, dnesVNavigaci: true }, orders: { zvyrazneniStavu: v.radky } }));
  }, v);
  const data = priprav();
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/version.json*", (r) => r.fulfill({ json: { build: "novejsi" } }));
  await page.goto("/");
  await prihlas(page);
  await page.locator('[data-tour="orders-list"]').locator("text=/^ZK\\d{6}$/").first().waitFor();
  await bezPohybu(page);
  return data;
}

const STRANKY = ["dnes", "calendar", "customers", "sms", "invoices", "pokladna", "inventory", "devices", "statistics", "settings"];

for (const v of VZHLEDY) {
  test(`texty jsou čitelné: ${v.vzhled} vzhled, motiv ${v.motiv}, řádky ${v.radky}`, async ({ page }) => {
    const data = await start(page, v);
    const nalezy: Record<string, MaloCitelny[]> = {};
    const zmer = async (obrazovka: string) => {
      const n = await zmerKontrast(page);
      if (n.length) nalezy[obrazovka] = n;
      if (process.env.SNIMKY) await page.screenshot({ path: `${process.env.SNIMKY}/${v.vzhled}-${v.motiv}-${v.radky}-${obrazovka}.png` });
    };
    const prejdi = (stranka: string, detail: Record<string, unknown> = {}) =>
      page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), { page: stranka, ...detail });

    // Lišta „Je připravená nová verze jobi.“ nad seznamem zakázek.
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(v.motiv);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const lista = page.locator("[data-lista-nove-verze]");
    await expect(lista).toBeVisible();
    await expect(lista.getByRole("button", { name: "Obnovit" })).toBeVisible();
    await zmer("zakazky-a-lista");

    for (const s of STRANKY) {
      await prejdi(s);
      await page.waitForLoadState("networkidle");
      // Stránky se dočítají po částech; měří se až ustálená obrazovka.
      let minule = -1;
      await expect.poll(async () => {
        const ted = await page.evaluate(() => document.body.innerText.length);
        const klid = ted === minule;
        minule = ted;
        return klid;
      }, { intervals: [150], timeout: 20_000 }).toBe(true);
      await zmer(s);
    }

    // Detail zakázky a okno platby.
    const zakazka = data.tickets.find((t) => t.status !== "issued")!;
    await prejdi("orders", { openTicketId: zakazka.id });
    const zaplatit = page.getByRole("button", { name: /^Zaplatit/ }).first();
    await expect(zaplatit).toBeVisible();
    await zmer("detail-zakazky");
    await zaplatit.click();
    const platba = page.getByRole("dialog").filter({ hasText: "K zaplacení" });
    await expect(platba).toBeVisible();
    await zmer("okno-platby");
    await platba.press("Escape");
    await expect(platba).toBeHidden();

    // Oznámení a hlášky.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobi:oznameni")));
    await expect(page.getByRole("dialog", { name: "Oznámení" })).toBeVisible();
    await zmer("oznameni");

    expect(nalezy, "málo čitelné texty podle obrazovek").toEqual({});
  });
}
