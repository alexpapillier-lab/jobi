import { POBOCKA, SERVIS, type Tabulky } from "./mock/backend";
import { prohlidka, zakladniData, TECHNIK2, type Scena } from "./mock/preklad";
import { PODSEKCE } from "../src/pages/Settings/strukturaNastaveni";

/** Překlad Nastavení: menu, hledání, hlavičky stránek a Začínáme (docs/PREKLAD.md). */
const firma = { name: "Výkonnostní servis", ico: "12345678", addressStreet: "Ulice 1", addressCity: "Praha", addressZip: "11000", defaultPhonePrefix: "+420", phone: "+420777000111", email: "servis@example.test" };

function priprav(config: Record<string, unknown>, uprav?: (d: Tabulky) => void): Tabulky {
  const data = zakladniData();
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, ...config } }];
  data.branches.push({ id: "bbbbbbbb-0000-4000-8000-000000000002", service_id: SERVIS, name: "Brno", is_default: false, active: true, address_city: "Brno", created_at: "2025-02-01T00:00:00Z" });
  uprav?.(data);
  return data;
}

const MENU = ".settings-nav, .settings-nav__mobil > summary, .settings-hlavicka, .str-nadpis, [data-tour=settings-zaciname], .zaciname-mapa, .zaciname-souhrn__popis";
const otevri = async (s: Scena, sekce: string) => { await s.prejdi("settings", { subsection: sekce }); };
/** Na telefonu je menu sbalené pod názvem stránky. */
const rozbal = async (s: Scena, otevrit = true) => {
  const menu = s.page.locator(".settings-nav__mobil");
  if (s.zarizeni === "telefon" && (await menu.evaluate((e) => (e as HTMLDetailsElement).open)) !== otevrit) await menu.locator("> summary").click();
};
const prehled = async (s: Scena, nazev: string) => {
  await otevri(s, "start_overview");
  await s.page.locator(".zaciname-mapa").waitFor();
  await s.krok(nazev);
  for (const [i, co] of [".zaciname-seznam", ".zaciname-mapa"].entries()) {
    const l = s.page.locator(co).last();
    if (await l.count()) { await l.evaluate((e) => e.scrollIntoView({ block: "end" })); await s.krok(`${nazev}-dole-${i}`); }
  }
};

prohlidka("nastaveni-menu", { data: () => priprav({}), prevedeno: `${MENU}, [aria-labelledby=unsaved-dialog-title]`, nejmene: 50 }, async (s) => {
  const { page, krok } = s;
  await prehled(s, "prehled");
  await rozbal(s);
  await krok("menu");
  await page.locator("[data-tour=settings-cat-advanced]").evaluate((e) => e.scrollIntoView({ block: "end" }));
  await krok("menu-dole");
  const hledani = page.locator(".settings-nav__hledani input");
  await hledani.fill("sms"); await krok("hledani");
  await hledani.fill("gdpr"); await krok("hledani-jedno");
  await hledani.fill("qqq"); await krok("hledani-nic");
  await hledani.fill("");
  await rozbal(s, false);
  for (const p of PODSEKCE) {
    await otevri(s, p);
    await krok(`stranka-${p}`);
  }
  // Rozepsaná změna a odchod na jinou stránku.
  await otevri(s, "service_basic");
  const pole = page.locator(".settings-obsah input[type=text], .settings-obsah input:not([type])").first();
  await pole.fill("Zkouška");
  await rozbal(s);
  await page.locator("[data-tour=settings-sub-orders_slevy]").click();
  await krok("neulozeno");
  await page.keyboard.press("Escape");
});

prohlidka("nastaveni-menu-hotovo", {
  data: () => priprav({ abbreviation: "SRV", companyData: { ...firma, bankAccount: "123/0100" }, hodinova_sazba: 600 }, (d) => {
    d.service_memberships.push({ service_id: SERVIS, user_id: TECHNIK2, role: "member", capabilities: {}, skryty: false, created_at: "2025-01-02T00:00:00Z", branch_id: POBOCKA });
  }),
  prevedeno: MENU, nejmene: 3,
}, async (s) => { await prehled(s, "prehled"); });

prohlidka("nastaveni-menu-technik", {
  data: () => priprav({ abbreviation: "SRV", companyData: firma }, (d) => { d.service_memberships[0].role = "member"; }),
  // Role přichází i ze seznamu servisů.
  server: async (page) => { await page.route("**/functions/v1/services-list", (r) => r.fulfill({ headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json: { services: [{ service_id: SERVIS, service_name: "Výkonnostní servis", role: "member" }] } })); },
  prevedeno: MENU, nejmene: 3,
}, async (s) => { await prehled(s, "prehled"); await rozbal(s); await s.krok("menu"); });
