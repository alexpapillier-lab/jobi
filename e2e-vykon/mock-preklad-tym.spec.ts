import type { Locator, Page } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { TECHNIK2, den, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: Nastavení → Tým a oprávnění, Odměny za opravy a stránka Odměny (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-0000000000b2";
const PAVEL = "33333333-3333-4333-8333-333333333333";
const SPRAVCE = "44444444-4444-4444-8444-444444444444";
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

type Pomery = { vypadek: Set<string>; tym: Record<string, unknown>; prehled: Record<string, unknown>; mist: [number, number]; pozvani: Record<string, unknown> };
const pomery = new WeakMap<Page, Pomery>();

const clen = (user_id: string, email: string, role: string, zmena: Record<string, unknown> = {}) => ({ user_id, service_id: SERVIS, email, role, capabilities: {}, home_branch_id: null, ...zmena });
const pozvanka = (id: string, email: string, role: string, dni: number, zmena: Record<string, unknown> = {}) => ({ id, email, role, created_at: den(-3, 9), expires_at: den(dni, 9), invited_by: UZIVATEL, email_stav: "odeslano", email_odeslan_at: den(-3, 9), pocet_odeslani: 1, ...zmena });
const POZVANKY = [
  pozvanka("i1", "petra@example.test", "member", 11),
  pozvanka("i2", "tomas@example.test", "admin", 1, { email_odeslan_at: den(-1, 9), pocet_odeslani: 3 }),
  pozvanka("i3", "lenka@example.test", "member", 4, { email_stav: "neodeslano", email_odeslan_at: null, invited_by: null }),
  pozvanka("i4", "ota@example.test", "member", -2, { email_odeslan_at: den(0, 8) }),
];
const TYM = {
  members: [
    clen(UZIVATEL, "vykon@jobi.test", "admin"),
    clen(SPRAVCE, "spravce@example.test", "admin"),
    clen(TECHNIK2, "eva@example.test", "member", { home_branch_id: POBOCKA, capabilities: { can_manage_tickets_basic: true, can_change_ticket_status: true } }),
    clen(PAVEL, "pavel@example.test", "member"),
  ],
  invites: POZVANKY,
};

const PRAVIDLA = [
  { id: "p1", nazev: "Ochranné sklo", hledat: "sklo", typ: "castka", hodnota: 50, komu: "pridal", aktivni: true },
  { id: "p2", nazev: "", hledat: "čištění", typ: "procento", hodnota: 10, komu: "technik", aktivni: true },
  { id: "p3", nazev: "Pouzdro", hledat: "pouzdro", typ: "castka", hodnota: 30, komu: "pridal", aktivni: false },
];
const TED = "2026-12", MINULY = "2026-11", PREDMINULY = "2026-10";
const radek = (id: number, zmena: Record<string, unknown>) => ({
  ticketId: `t${id}`, kod: `ZK10000${id}`, zakaznik: "Pavel Novák", zarizeni: "iPhone 13", polozkaId: `o${id}`, oprava: "Ochranné sklo", cena: 500, pravidloId: "p1", pravidlo: "Ochranné sklo", komu: "pridal",
  userId: TECHNIK2, jmeno: "Eva Malá", castka: 50, vydanoAt: den(-1, 9), zapocteno: den(-1, 9), nabidnuto: true, ...zmena,
});
const rucni = (id: string, stav: string, zmena: Record<string, unknown> = {}) => ({
  id, userId: TECHNIK2, jmeno: "Eva Malá", pravidloId: "p1", pravidlo: "Ochranné sklo", castka: 50, zaklad: null, poznamka: "Sklo u pultu", obdobi: TED, stav, vytvoril: TECHNIK2, vytvorilJmeno: "Eva Malá", createdAt: den(-2, 9), ...zmena,
});
const soucet = (mesic: string, userId: string | null, jmeno: string, pocet: number, castka: number, zmena: Record<string, unknown> = {}) => ({ mesic, userId, jmeno, pocet, castka, ...zmena });
const PREHLED = {
  zapnuto: true, admin: true, verejny: true, ja: UZIVATEL, kdy: { rezim: "vydani" },
  pravidla: [{ id: "p1", nazev: "Ochranné sklo", hledat: "sklo", typ: "castka", hodnota: 50 }, { id: "p2", nazev: "Čištění", hledat: "čištění", typ: "procento", hodnota: 10 }],
  radky: [
    radek(1, {}),
    radek(2, { prepsano: true, userId: UZIVATEL, jmeno: "Karel Horák", castka: 80 }),
    radek(3, { nabidnuto: false }),
    radek(4, { vyrazeno: true }),
    radek(5, { komu: "technik", userId: "55555555-5555-4555-8555-555555555555", jmeno: null }),
    radek(6, { userId: null, jmeno: null }),
    radek(7, { uzavreno: true, userId: PAVEL, jmeno: "Pavel Dvořák" }),
    radek(8, { doplatek: true, userId: PAVEL, jmeno: "Pavel Dvořák", castka: 20 }),
  ],
  rucni: [
    rucni("r1", "schvaleno", { automaticky: true }),
    rucni("r2", "schvaleno", { schvalilJmeno: "Karel Horák", schvalenoAt: den(-1, 10), zaklad: 500, ticketId: "t1", kod: "ZK100001", zakaznik: "Pavel Novák", zarizeni: "iPhone 13" }),
    rucni("r3", "zamitnuto", { duvodZamitnuti: "Už je na zakázce", schvalilJmeno: "Karel Horák", schvalenoAt: den(-1, 11) }),
    rucni("r4", "schvaleno", { userId: PAVEL, jmeno: "Pavel Dvořák", uzavreno: true }),
  ],
  cekajici: [
    rucni("c1", "ceka", { zaklad: 900, castka: 90 }),
    rucni("c2", "ceka", { ticketId: "t1", kod: "ZK100001", zakaznik: "Pavel Novák", zarizeni: "iPhone 13", poznamka: "", obdobi: MINULY, vytvorilJmeno: null }),
  ],
  autoSchvaleni: [PAVEL],
  cekajiciNaZapocteni: [
    { ...radek(11, {}), stav: "in_repair", stavNazev: "V opravě", vyrazeno: false },
    { ...radek(12, { userId: null, jmeno: null }), stav: "ready", stavNazev: null, vyrazeno: true, poznamka: "Chtěl to sám" },
    { ...radek(13, { userId: UZIVATEL, jmeno: "Karel Horák" }), stav: "in_repair", stavNazev: "V opravě", vyrazeno: false },
  ],
  lide: [
    { userId: TECHNIK2, jmeno: "Eva Malá", pocet: 3, castka: 150, pocetRucnich: 2 },
    { userId: UZIVATEL, jmeno: "Karel Horák", pocet: 1, castka: 80, pocetRucnich: 1 },
    { userId: PAVEL, jmeno: "Pavel Dvořák", pocet: 5, castka: 120, pocetRucnich: 1, doplatek: 20, doplatekPocet: 1 },
    { userId: null, jmeno: "Nepřiřazeno", pocet: 1, castka: 50, pocetRucnich: 0 },
  ],
  mesice: [
    soucet(TED, TECHNIK2, "Eva Malá", 3, 150), soucet(TED, UZIVATEL, "Karel Horák", 1, 80), soucet(TED, PAVEL, "Pavel Dvořák", 5, 120, { doplatek: 20, doplatekPocet: 1 }), soucet(TED, null, "Nepřiřazeno", 1, 50),
    soucet(MINULY, TECHNIK2, "Eva Malá", 2, 100), soucet(MINULY, UZIVATEL, "Karel Horák", 2, 100),
    soucet(PREDMINULY, TECHNIK2, "Eva Malá", 4, 130, { doplatek: 30, doplatekPocet: 1 }), soucet(PREDMINULY, UZIVATEL, "Karel Horák", 1, 40),
  ],
};

function priprav(): Tabulky {
  const data = zakladniData();
  data.service_entitlements.push({ ...data.service_entitlements[0], id: "tym", module: "tym" }, { ...data.service_entitlements[0], id: "pokladna", module: "pokladna" });
  data.branches.push({ ...data.branches[0], id: BRNO, name: "Brno", is_default: false });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, odmeny: { pravidla: PRAVIDLA, zobrazit_v_navigaci: true, verejny_zebricek: true, kdy: { rezim: "vydani" } } } }];
  data.profiles = [
    { id: UZIVATEL, nickname: "Karel Horák", avatar_url: null },
    { id: TECHNIK2, nickname: "Eva Malá", avatar_url: null },
  ];
  const [clenstvi] = data.service_memberships;
  data.service_memberships = [clenstvi, ...([[SPRAVCE, "admin", null], [TECHNIK2, "member", [POBOCKA]], [PAVEL, "member", null]] as const).map(([user_id, role, branch_ids]) => ({ ...clenstvi, user_id, role, branch_ids }))];
  data.ticket_history = [[UZIVATEL, 0], [SPRAVCE, -1], [TECHNIK2, -5], [PAVEL, -60]].map(([changed_by, n], i) => ({ id: `h${i}`, service_id: SERVIS, changed_by, created_at: den(n as number, 9, 12) }));
  data.odmeny_vyplaty = [
    { service_id: SERVIS, user_id: PAVEL, obdobi: TED, castka: 100, vyplaceno_at: den(-1, 12), odepsano: 0, pokladna_pohyb_id: "x1" },
    { service_id: SERVIS, user_id: TECHNIK2, obdobi: PREDMINULY, castka: 130, vyplaceno_at: den(-30, 12), odepsano: 0, pokladna_pohyb_id: null },
  ];
  data.odmeny_auto_schvaleni = [{ service_id: SERVIS, user_id: PAVEL }];
  data.odmeny_rucni = [];
  data.odmeny_upravy = [];
  data.tickets[0].performed_repairs = [{ id: "o1", name: "Ochranné sklo", price: 500, nabidnuto: true }];
  return data;
}

async function server(page: Page, data: Tabulky): Promise<void> {
  const p: Pomery = {
    vypadek: new Set(), tym: structuredClone(TYM), prehled: structuredClone(PREHLED), mist: [8, 20],
    pozvani: { invite: { email: "nova@example.test" }, odkaz: "https://appjobi.com/pozvanka#abc", opakovana: false, email_sent: true, platny: true },
  };
  pomery.set(page, p);
  // Druhá čekající odměna patří ke skutečné zakázce s označenou opravou (dvojí odměna).
  for (const r of p.prehled.cekajici as { ticketId?: string; kod?: string }[]) if (r.ticketId) { r.ticketId = String(data.tickets[0].id); r.kod = String(data.tickets[0].code); }
  // Otázka v okně prohlížeče není v textech stránky, vypíše se proto dolů.
  await page.addInitScript(() => {
    window.confirm = (otazka) => {
      let e = document.getElementById("test-dotaz");
      if (!e) { e = document.createElement("div"); e.id = "test-dotaz"; e.style.cssText = "position:fixed;left:0;bottom:0;z-index:99999;background:#fff;color:#000;pointer-events:none"; document.body.append(e); }
      e.textContent = otazka ?? "";
      return true;
    };
  });
  await page.route(/\/(rest\/v1|functions\/v1)\//, (route) => {
    const req = route.request(), co = new URL(req.url()).pathname.replace(/^.*\/v1\//, "");
    if (req.method() === "OPTIONS") return route.fallback();
    const vrat = (telo: unknown, status = 200) => route.fulfill({ status, headers: hlavicky, contentType: "application/json", body: JSON.stringify(telo) });
    if (p.vypadek.has(co) || (p.vypadek.has("zapis") && req.method() !== "GET" && !/list|prehled|technici|clenove|members_allowed|seat_count|povolene/.test(co))) return vrat({ message: "service unavailable", error: "service unavailable" }, 400);
    if (co === "team-list") return vrat(p.tym);
    if (co === "team-remove-member" || co === "team-update-role" || co === "invite-delete") return vrat({ ok: true });
    if (co === "invite_create" || co === "invite-resend" || co === "invite-get-token") return vrat(p.pozvani);
    if (co === "rpc/service_seat_count") return vrat(p.mist[0]);
    if (co === "rpc/members_allowed") return vrat(p.mist[1]);
    if (co === "rpc/povolene_capability") return vrat(["can_manage_tickets_basic", "can_change_ticket_status", "can_delete_tickets", "can_manage_ticket_archive", "can_manage_customers", "can_manage_statuses", "can_manage_documents", "can_print_export", "can_edit_devices", "can_edit_inventory", "can_adjust_inventory_quantity", "can_edit_service_settings", "can_view_statistics", "can_use_pokladna"]);
    if (co === "rpc/statistiky_technici") return vrat([{ userId: UZIVATEL, name: "Karel Horák", prijato: 12, dokonceno: 9, odpracovanoHodin: 41.2 }, { userId: TECHNIK2, name: "Eva Malá", prijato: 4, dokonceno: 11, odpracovanoHodin: 2.5 }, { userId: null, name: "—", prijato: 3, dokonceno: 0, odpracovanoHodin: 0 }]);
    if (co === "rpc/odmeny_prehled") return vrat(p.prehled);
    if (co === "rpc/odmeny_rucni_pridat") return vrat({ id: "novy", castka: 50, stav: p.prehled.admin ? "schvaleno" : "ceka" });
    if (co === "rpc/odmeny_vyplatit" || co === "rpc/odmeny_vyplatu_zrusit") return vrat(true);
    return route.fallback();
  });
}

const OBSAH = ".settings-obsah";
const VLASTNI = ["Pavel Dvořák", "Chtěl to sám", "Už je na zakázce", "Čištění", "Zkušební", "zkušební sklo", "Výkonnostní servis"];
/** Klik i tam, kde na telefonu leží hláška z předchozího kroku nebo je tlačítko zašedlé. */
const klik = (co: Locator) => co.evaluate((e: HTMLElement) => e.click());
/** Hlášky mizí po čase, další snímky by se proto lišily běh od běhu. Po každém kroku se zavřou. */
const krokBezHlasek = (s: Scena) => async (jmeno: string) => {
  await s.krok(jmeno);
  for (let i = 0; i < 8; i++) {
    const zavrit = s.page.locator("[data-hlasky] .hl__x, [data-hlasky]:not(.hl-sloupec) div[title], [data-hlasky]:not(.hl-sloupec) button[aria-label]");
    if (!(await zavrit.count())) break;
    await klik(zavrit.first()).catch(() => {});
    await s.page.waitForTimeout(350);
  }
};
const potvrd = (s: Scena) => s.page.locator("[role=dialog] button, [role=alertdialog] button").filter({ visible: true }).last().click();
const znovu = async (s: Scena, stranka: string, detail: Record<string, unknown> = {}) => { await s.prejdi("orders"); await s.prejdi(stranka, detail); };
const posun = async (s: Scena, koren: string) => {
  await s.page.locator(koren).last().evaluate((e) => { let p: HTMLElement | null = e as HTMLElement; while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement; p?.scrollBy(0, 700); });
};

prohlidka("tym", { data: priprav, server, vlastni: VLASTNI, prevedeno: `${OBSAH}, #test-dotaz, [role=dialog], [role=menu], [data-branch-menu], [role=alert], [role=status]`, nejmene: 18 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const p = pomery.get(page)!;
  const tym = () => s.prejdi("settings", { subsection: "service_team" });
  await tym(); await krok("tym");
  await posun(s, OBSAH); await krok("tym-dole");
  const obdobi = page.locator("[data-tour=settings-team-clenove] .ui-segmented button");
  for (const i of [0, 2]) { await obdobi.nth(i).click(); await krok(`obdobi-${i}`); }

  // Pobočky a oprávnění člena.
  const eva = page.locator(`[data-clen="${TECHNIK2}"]`);
  await eva.locator("button.tym-cip").click(); await krok("pobocky");
  // Snímek stránku posune a nabídka se tím na telefonu zavře.
  if (!(await page.locator("[data-branch-menu]").isVisible())) await eva.locator("button.tym-cip").click();
  await page.locator("[data-branch-menu] input").nth(1).click(); await krok("pobocka-posledni");
  await page.keyboard.press("Escape");
  await eva.locator("select").selectOption({ index: 0 }); await krok("domovska");
  await eva.locator(".tym-akce button").first().click(); await krok("opravneni");
  await page.locator("[data-testid=dialog-povoleni] input:disabled").first().scrollIntoViewIfNeeded(); await krok("opravneni-dole");
  await potvrd(s); await krok("opravneni-ulozeno");

  // Role a odebrání.
  await eva.locator("[aria-haspopup=menu]").click(); await krok("menu-clena");
  await page.locator("[role=menuitem]").first().click(); await krok("role-zmenit");
  await potvrd(s); await krok("role-zmenena");
  await page.locator(`[data-clen="${SPRAVCE}"] [aria-haspopup=menu]`).click(); await krok("menu-spravce");
  await page.locator("[role=menuitem]").first().click(); await krok("role-na-clena");
  p.vypadek.add("team-update-role"); await potvrd(s); await krok("role-chyba");
  await page.keyboard.press("Escape");
  await eva.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  await klik(eva.locator("[aria-haspopup=menu]")); await klik(page.locator("[role=menuitem]").last()); await krok("odebrat");
  await potvrd(s); await krok("odebran");

  // Servis bez kolegů, plný tarif, výpadky.
  p.mist = [1, 1]; p.tym = { members: [clen(UZIVATEL, "vykon@jobi.test", "admin")], invites: [] };
  p.vypadek.add("rpc/statistiky_technici");
  await page.reload(); await page.locator('[data-tour="orders-list"]').first().waitFor();
  await tym(); await krok("tym-jeden");
  await klik(page.locator("[data-tour=settings-team-pozvat]")); await krok("tarif-plny-jeden");
  p.mist = [5, 5]; p.tym = { members: [], invites: [] };
  await page.reload(); await page.locator('[data-tour="orders-list"]').first().waitFor();
  await tym(); await krok("tym-prazdny");
  await klik(page.locator("[data-tour=settings-team-pozvat]")); await krok("tarif-plny");
  p.vypadek.add("team-list").add("zapis");
  await page.reload(); await page.locator('[data-tour="orders-list"]').first().waitFor();
  await tym(); await page.locator("[data-tour=settings-team-pridelovani] input").click(); await krok("tym-chyba");
});

prohlidka("tym-pozvanky", { data: priprav, server, vlastni: VLASTNI, prevedeno: `${OBSAH}, [role=dialog], [role=alert], [role=status]`, nejmene: 13 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const p = pomery.get(page)!;
  await s.prejdi("settings", { subsection: "service_team" });
  const pozvat = page.locator("[data-tour=settings-team-pozvat]");
  const okno = page.locator("[role=dialog]");
  await pozvat.click(); await krok("pozvat");
  await okno.locator(".ui-segmented button").nth(1).click(); await krok("pozvat-spravce");
  await okno.locator("input").fill("nova"); await okno.locator("button[type=submit]").click(); await krok("pozvat-spatny-email");
  await okno.locator("input").fill("nova@example.test"); await okno.locator("button[type=submit]").click(); await krok("pozvano");
  await okno.locator(".ui-btn").nth(1).click();
  p.pozvani = { ...p.pozvani, opakovana: true };
  await okno.locator("input").fill("nova@example.test"); await okno.locator("button[type=submit]").click(); await krok("pozvano-znovu");
  await okno.locator(".ui-btn").nth(1).click();
  p.pozvani = { ...p.pozvani, email_sent: false };
  await okno.locator("input").fill("nova@example.test"); await okno.locator("button[type=submit]").click(); await krok("pozvano-bez-emailu");
  await okno.locator(".ui-btn").last().click();

  const radek = (email: string) => page.locator(`[data-pozvanka="${email}"] button`);
  await radek("petra@example.test").first().click(); await krok("znovu-bez-emailu");
  p.pozvani = { ...p.pozvani, email_sent: true };
  await radek("petra@example.test").first().click(); await krok("znovu-odeslano");
  await radek("petra@example.test").nth(1).click(); await krok("odkaz");
  p.pozvani = { ...p.pozvani, platny: false };
  await radek("petra@example.test").nth(1).click(); await krok("odkaz-vyprsel");
  await radek("petra@example.test").last().click(); await krok("zrusit");
  await potvrd(s); await krok("zruseno");
  p.vypadek.add("invite-delete");
  await radek("lenka@example.test").last().click(); await potvrd(s); await krok("zrusit-chyba");
});

prohlidka("odmeny-nastaveni", { data: priprav, server, vlastni: VLASTNI, prevedeno: `${OBSAH}, #test-dotaz, [role=alert], [role=status]`, nejmene: 13 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const p = pomery.get(page)!;
  await s.prejdi("settings", { subsection: "service_odmeny" });
  await krok("odmeny"); await posun(s, OBSAH); await krok("odmeny-dole");
  const zkouska = page.locator("[data-tour=odmeny-vyzkouset] input");
  for (const [i, t] of ["Ochranné sklo na displej", "Čištění konektoru", "Zkušební"].entries()) { await zkouska.fill(t); await krok(`zkouska-${i}`); }
  await page.locator("button[data-tour=odmeny-pridat-pravidlo]").click(); await krok("nove-pravidlo");
  const pridat = page.locator("button[data-tour=odmeny-pridat-pravidlo]").last();
  await pridat.click(); await krok("pravidlo-bez-textu");
  const pole = page.locator("div[data-tour=odmeny-nove-pravidlo] input");
  await pole.nth(1).fill("zkušební sklo"); await pridat.click(); await krok("pravidlo-bez-castky");
  await pole.nth(2).fill("40"); await pridat.click(); await krok("pravidlo-pridane");
  await page.locator(`${OBSAH} tbody tr`).last().locator("button").last().click(); await krok("pravidlo-smazat");
  const kdy = page.locator("[data-tour=settings-odmeny-kdy] input[type=radio]");
  await kdy.nth(1).click(); await krok("kdy-pridani");
  await kdy.nth(2).click(); await krok("kdy-stav");
  await klik(page.locator(`${OBSAH} details > summary`).last()); await krok("jak-se-pocita");
  p.vypadek.add("zapis");
  await page.locator("[data-tour=odmeny-auto-schvaleni] input").first().click(); await krok("schvalovani-chyba");
  await page.locator("[data-tour=odmeny-v-navigaci] input").click(); await krok("ulozeni-chyba");
});

const STRANKA = "[data-tour=page-odmeny], #test-dotaz, [role=dialog], [role=alertdialog], [role=alert], [role=status]";
prohlidka("odmeny", { data: priprav, server, vlastni: VLASTNI, prevedeno: STRANKA, nejmene: 25 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const p = pomery.get(page)!;
  await s.prejdi("odmeny"); await krok("minuly-mesic");
  const mesic = page.locator("[data-tour=odmeny-mesic] button");
  await mesic.last().click(); await krok("odmeny");
  await page.locator("[data-tour=page-odmeny] button[aria-expanded].ui-dotyk").click(); await krok("jak-funguji");
  const vyplaceni = page.locator("[data-tour=odmeny-vyplaceni]"), radky = vyplaceni.getByTestId("vyplaceni-radek");
  for (let i = 0; i < 3; i++) { await radky.nth(i).locator("button[aria-expanded]").click(); await krok(`clovek-${i}`); }
  await vyplaceni.locator("[data-vyplaceno=ano] .ui-btn--ghost").first().click(); await krok("vyplaceni-zrusit");
  await vyplaceni.getByTestId("vyplaceni-prevod").locator("button").first().click(); await krok("prevod-smazat");
  await vyplaceni.locator("[data-vyplaceno=ne] .ui-btn--primary").first().click(); await krok("vyplatit");
  await potvrd(s); await krok("vyplaceno");
  await vyplaceni.locator("section > div .ui-btn--primary, .ui-btn--primary").first().click(); await krok("vyplatit-vsem");
  await potvrd(s); await krok("vyplaceno-vsem");

  // Ke schválení.
  const schvaleni = page.locator("[data-tour=odmeny-ke-schvaleni]");
  await schvaleni.locator(".ui-btn--soft").last().click(); await krok("zamitnout");
  await schvaleni.locator(".ui-btn--danger").click(); await krok("zamitnuto");
  await schvaleni.locator(".ui-btn--primary").first().click(); await krok("schvaleno");
  await schvaleni.locator("button[style*=underline]").first().click(); await krok("automaticky");

  // Sbalené oddíly.
  for (const o of ["rozpis", "ceka", "zebricek"]) {
    const h = page.locator(`[data-tour=odmeny-hlavicka-${o}]`);
    await h.click(); await h.scrollIntoViewIfNeeded(); await krok(`oddil-${o}`);
  }
  await page.locator("[data-tour=odmeny-filtr] input").click(); await krok("nenabidnute");
  await page.locator("[data-tour=odmeny-rucni] tbody tr").first().locator("button").last().click(); await krok("rucni-smazat");
  const ceka = page.locator("[data-tour=odmeny-ceka]");
  await ceka.locator("tbody .ui-btn--soft").first().click(); await krok("ceka-zamitnout");
  await ceka.locator(".ui-btn--danger").click(); await krok("ceka-zamitnuto");
  await ceka.locator("[data-zamitnuto=ano] .ui-btn").click(); await krok("ceka-vraceno");

  // Přidání odměny.
  const okno = page.locator("[role=dialog]").first();
  await page.locator("[data-tour=odmeny-pridat]").click(); await krok("pridat");
  await okno.locator("input[aria-label]").fill("ZK1000"); await page.waitForTimeout(500); await krok("pridat-hledat");
  await okno.locator("div[style*=absolute] button").first().click(); await page.waitForTimeout(300); await krok("pridat-dvoji");
  await okno.locator("select").first().selectOption({ index: 1 });
  await okno.locator(".ui-btn--primary").click(); await krok("pridat-bez-ceny");
  await page.keyboard.press("Escape"); await krok("pridat-zahodit");
  await potvrd(s);

  // Jiné časy započtení, vybraná pobočka, výpadek.
  Object.assign(p.prehled, { kdy: { rezim: "stav", stav: "ready", stavNazev: "Hotovo" }, pobocka: BRNO, cekajiciJinde: 3 });
  await page.evaluate((id) => localStorage.setItem(`jobsheet_active_branch__${id}`, ""), SERVIS);
  await page.locator("[data-tour=odmeny-obnovit]").click(); await krok("kdy-stav");
  Object.assign(p.prehled, { kdy: { rezim: "pridani" }, radky: [], rucni: [], lide: [], mesice: [], cekajici: [], cekajiciNaZapocteni: [], cekajiciJinde: 1 });
  await page.locator("[data-tour=odmeny-obnovit]").click(); await krok("prazdne");
  p.prehled.zapnuto = false; p.prehled.pravidla = [];
  await page.locator("[data-tour=odmeny-obnovit]").click(); await krok("bez-pravidel");
  p.vypadek.add("rpc/odmeny_prehled");
  await page.locator("[data-tour=odmeny-obnovit]").click(); await krok("chyba");
});

prohlidka("odmeny-clen", { data: priprav, server: async (page, data) => { await server(page, data); pomery.get(page)!.prehled.admin = false; }, vlastni: VLASTNI, prevedeno: STRANKA, nejmene: 9 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const p = pomery.get(page)!;
  // Čeká na schválení: jedna odměna je přihlášeného, tu jde smazat.
  Object.assign((p.prehled.cekajici as Record<string, unknown>[])[0], { userId: UZIVATEL, jmeno: "Karel Horák", vytvoril: UZIVATEL, vytvorilJmeno: "Karel Horák" });
  Object.assign((p.prehled.rucni as Record<string, unknown>[])[2], { userId: UZIVATEL, jmeno: "Karel Horák" });
  await s.prejdi("odmeny"); await krok("moje");
  await page.locator("[data-tour=odmeny-mesic] button").first().click(); await krok("moje-minuly");
  await page.locator("[data-tour=odmeny-mesic] button").last().click();
  await page.locator("[data-tour=odmeny-hlavicka-rozpis]").click(); await krok("rozpis");
  const rychle = page.locator("[data-tour=odmeny-rychle] .ui-btn");
  await rychle.first().click(); await krok("pridano-rychle");
  await rychle.nth(1).click(); await krok("procenta");
  await page.locator("[role=dialog] input[inputmode=decimal]").fill("900"); await krok("procenta-castka");
  await klik(page.locator("[role=dialog] .ui-btn--primary")); await krok("odeslano");
  await page.locator("[data-tour=odmeny-ke-schvaleni] .ui-btn--ghost").first().click(); await krok("smazat");
  p.vypadek.add("rpc/odmeny_rucni_pridat");
  await rychle.first().click(); await krok("pridani-chyba");
  p.prehled.rucni = []; p.prehled.lide = []; p.prehled.mesice = [];
  await znovu(s, "odmeny"); await krok("nic");
});
