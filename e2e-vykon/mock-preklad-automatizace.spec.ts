import type { Page } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, klik, krokBezHlasek, potvrd, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: Nastavení → Automatizace – pravidla, rychlé odpovědi, žádost o recenzi a historie (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
const vypadky = new WeakMap<Page, Set<string>>();

const pravidlo = (id: string, sort_order: number, name: string, trigger: unknown, action: unknown, zmena: Record<string, unknown> = {}) => ({ id, service_id: SERVIS, name, active: true, sort_order, trigger, action, conditions: {}, created_at: den(-30, 9), updated_at: den(-30, 9), ...zmena });
const sms = { type: "sms", template: "Dobrý den, zakázka {{code}} je hotová." };

function prazdno(): Tabulky {
  const data = zakladniData();
  data.automation_rules = []; data.automation_runs = []; data.automation_schedule = []; data.zadosti_o_recenzi = [];
  return data;
}
function plno(): Tabulky {
  const data = prazdno();
  data.automation_rules = [
    // Název doplněný jobi (česky, jak se ukládá) a vlastní název.
    pravidlo("r1", 0, "Zakázka se přepne do stavu „Hotovo“ → Poslat SMS zákazníkovi", { type: "status_change", status_key: "done" }, sms),
    pravidlo("r2", 1, "Moje připomínka", { type: "status_age", status_key: "done", after_hours: 72, repeat_hours: 24 }, sms, { conditions: { once_per_ticket: false, handoff_kind: ["osobne", "kuryr"] } }),
    pravidlo("r3", 2, "Skladné po týdnu", { type: "status_age", status_key: "done", after_hours: 168 }, { type: "add_fee", name: "Skladné", amount: 50, per_day: true }),
    pravidlo("r4", 3, "Jednorázový poplatek", { type: "status_age", status_key: "waiting_parts", after_hours: 5, repeat_hours: 1 }, { type: "add_fee", name: "Poplatek", amount: 200 }, { active: false }),
    pravidlo("r5", 4, "Schváleno", { type: "event", event: "quote_approved" }, { type: "set_status", status_key: "in_progress" }),
    pravidlo("r6", 5, "Zamítnuto", { type: "event", event: "quote_rejected" }, { type: "notify", message: "Zákazník odmítl." }),
    pravidlo("r7", 6, "Podpis", { type: "event", event: "signed" }, { type: "email", subject: "Děkujeme", body: "Dobrý den {{customer_name}}" }, { conditions: { handoff_kind: ["posta"] } }),
    pravidlo("r8", 7, "Portál", { type: "event", event: "portal_opened" }, { type: "notify", message: "Otevřel odkaz." }),
    pravidlo("r9", 8, "Nová", { type: "ticket_created" }, sms),
    pravidlo("q1", 9, "Hotovo k vyzvednutí", { type: "manual" }, sms),
    pravidlo("q2", 10, "Kde jsme", { type: "manual" }, { type: "sms", template: "Najdete nás v centru." }, { active: false }),
    pravidlo("z1", 11, "Žádost o recenzi", { type: "ticket_issued", after_hours: 6, status_keys: ["issued"] }, { type: "review_request", review_url: "https://g.page/r/abc/review", template: "Ohodnoťte nás: {{review_url}}", email_subject: "Jak jsme si vedli?", email_body: "Dobrý den, {{review_url}}" }, { conditions: { send_from_hour: 9, send_to_hour: 20, customer_cooldown_days: 90 } }),
  ];
  const detaily: [string, string | null][] = [
    ["ok", "SMS na +420700000001 (SM1)"], ["ok", "E-mail na zakaznik@example.test (e1)"], ["ok", "Stav „Přijato“ → „V opravě“"], ["ok", "Připsáno „Skladné“ 50 Kč"],
    ["ok", "Poznámka: Zákazník odmítl."], ["ok", "SMS už odešla dřív, znovu se neposílá"], ["ok", "Žádost o recenzi – SMS na +420700000001 (SM2)"],
    ["skipped", "Zákazník nemá telefon"], ["skipped", "Zákazník nemá e-mail"], ["skipped", "Pravidlo už na této zakázce proběhlo"], ["skipped", "Zakázka je v koncovém stavu „Vydáno“"],
    ["skipped", "Zakázka už je ve stavu „Hotovo“"], ["skipped", "Modul SMS není pro servis aktivní"], ["skipped", "Zákazník nemá souhlas se SMS (marketing)."],
    ["skipped", "Způsob předání nevyplněný – pravidlo platí jen pro: poštou / zásilkou"], ["skipped", "Zákazník dostal žádost před 3 dny (limit 90 dní)"], ["skipped", "event:12 Poplatek už byl připsán"],
    ["error", "Změna stavu selhala: timeout"], ["error", "Stav „smazany“ v servisu neexistuje"], ["error", "Twilio (21211): Invalid number"], ["skipped", null],
  ];
  data.automation_runs = detaily.map(([result, detail], i) => ({ id: `b${i}`, rule_id: i === 3 ? "smazane" : `r${(i % 9) + 1}`, ticket_id: i % 5 === 4 ? null : data.tickets[i].id, service_id: SERVIS, ran_at: new Date(Date.parse(den(0, 9)) - i * 5_400_000).toISOString(), result, detail }));
  data.automation_schedule = [{ id: "s1", service_id: SERVIS, rule_id: "z1", status: "pending" }, { id: "s2", service_id: SERVIS, rule_id: "z1", status: "pending" }];
  data.zadosti_o_recenzi = [1, 2, 3].map((i) => ({ id: `o${i}`, service_id: SERVIS, odeslano_at: den(-i, 10) }));
  return data;
}

async function server(page: Page): Promise<void> {
  const v = new Set<string>();
  vypadky.set(page, v);
  await page.route(/\/rest\/v1\/automation_/, (route) => {
    const req = route.request(), co = new URL(req.url()).pathname.replace(/^.*\/v1\//, "");
    if (v.has(`${req.method()} ${co}`)) return route.fulfill({ status: 400, headers: hlavicky, contentType: "application/json", body: JSON.stringify({ message: "service unavailable" }) });
    return route.fallback();
  });
}

const PREVEDENO = ".settings-obsah, [role=dialog], [role=alertdialog], [role=alert], [role=status]";
/** Texty zpráv pro zákazníky a názvy, které se ukládají: řídí se zemí servisu, ne jazykem člověka. */
const VLASTNI = [
  "Připomínka vyzvednutí", "Nabídka bez odpovědi", "Hotovo k vyzvednutí", "Cena opravy", "Kde nás najdete", "Skladné", "Moje připomínka (kopie)", "Kde jsme (kopie)",
  "Jan Novák", "Připraveno k vyzvednutí", "Výměna displeje", "Ukázkový servis Praha", "Dlouhá 12, 110 00 Praha", "“Osobně”", "“Poštou”",
  // Vzory zpráv a jejich začátky, podle kterých se pojmenuje rychlá odpověď.
  "Dobrý den, zakázka {{code}} ({{device_label}}) je připravena k vyzvednutí už {{days}} dní", "Čekáme na vaše schválení nabídky k zakázce", "Dobrý den, zakázka {{code}} ({{device_label}}) je hotová k vyzvednutí",
  "Dobrý den, oprava zařízení {{device_label}} (zakázka {{code}}) vyjde na", "Dejte nám prosím vědět, zda ji máme provést", "Najdete nás na adrese", "Dobrý den, zakázka {{code}} ({{device_l…",
  "Dobrý den, zakázka {{code}} je hotová", "Dobrý den, zakázka {{code}} je ve stavu", "Zakázka {{code}} – {{status}}", "Vaše zakázka {{code}} čeká", "Dobrý den",
  "děkujeme, že jste opravu svěřili", "Budeme moc rádi za krátké hodnocení", "děkujeme, že jste opravu zařízení", "svěřili nám. Pokud jste byli spokojeni, moc nám pomůže krátké hodnocení", "Děkujeme",
];
const otevri = async (s: Scena) => { await s.prejdi("settings", { subsection: "service_basic" }); await s.prejdi("settings", { subsection: "communication_automations" }); await s.page.waitForTimeout(400); };
const karta = (page: Page, jmeno: string) => page.locator(`[data-tour="${jmeno}"]`).last();
const PRAVIDLA = "settings-automations-pravidla", ODPOVEDI = "settings-automations-rychle-odpovedi", RECENZE = "automatizace-recenze", HISTORIE = "settings-automations-historie";

prohlidka("automatizace-nove", { data: prazdno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 24 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s), v = vypadky.get(page)!;
  await otevri(s); await krok("prazdne");
  await karta(page, ODPOVEDI).scrollIntoViewIfNeeded(); await krok("prazdne-odpovedi");
  await karta(page, HISTORIE).scrollIntoViewIfNeeded(); await krok("prazdna-historie");
  const okno = page.locator("[role=dialog]").first(), vyber = okno.locator("select"), ulozit = okno.locator(".ui-btn--primary"), zavrit = okno.locator("button[aria-label]").first();
  const dole = async (jmeno: string) => { await okno.evaluate((e) => { for (const x of e.querySelectorAll("div")) if (getComputedStyle(x).overflowY === "auto") x.scrollTop = 9999; }); await krok(jmeno); };
  // Šablony pravidel.
  await klik(karta(page, PRAVIDLA).locator("div[style*=grid] > button").nth(0)); await krok("sablona-vyzvednuti"); await dole("sablona-vyzvednuti-dole"); await klik(zavrit);
  await klik(karta(page, PRAVIDLA).locator("div[style*=grid] > button").nth(1)); await krok("sablona-nabidka"); await dole("sablona-nabidka-dole"); await klik(zavrit);
  // Nové pravidlo: všechny spouštěče a akce.
  await klik(page.locator("[data-tour=settings-automations-nove]").last()); await krok("nove"); await ulozit.click(); await dole("nove-chyby");
  await vyber.nth(0).selectOption("status_age"); await krok("spoustec-doba");
  await okno.locator("input[type=number]").nth(0).fill("0"); await okno.locator("input[type=number]").nth(1).fill("0"); await dole("doba-chyby");
  await vyber.nth(0).selectOption("event"); await krok("spoustec-udalost");
  await vyber.nth(0).selectOption("ticket_created");
  for (const akce of ["email", "set_status", "add_fee", "notify"]) { await vyber.nth(1).selectOption(akce); await krok(`akce-${akce}`); await dole(`akce-${akce}-dole`); }
  await vyber.nth(1).selectOption("sms"); await okno.locator("textarea").fill("Vaše zakázka {{code}} čeká. ".repeat(12)); await krok("sms-dlouha");
  await okno.locator("textarea").fill("Hotovo 👍 {{status}}"); await krok("sms-emoji");
  await okno.locator("textarea").fill("x".repeat(1700)); await krok("sms-prilis");
  await okno.locator("textarea").fill("Hotovo {{code}}");
  await vyber.nth(2).selectOption("marketing"); await krok("sms-marketing");
  await okno.locator("input[type=checkbox]").nth(4).check(); await dole("predani");
  await okno.locator("input[type=checkbox]").nth(5).uncheck(); await ulozit.click(); await dole("predani-chyba");
  await okno.locator("input[type=checkbox]").nth(5).check(); await klik(zavrit); await krok("zahodit");
  await page.locator("[role=dialog] [role=dialog], [role=dialog]").last().locator("button").first().click(); await krok("zpet");
  v.add("POST automation_rules"); await ulozit.click(); await krok("ulozit-chyba");
  v.clear(); await ulozit.click(); await krok("vytvoreno");
  // Rychlá odpověď ze šablony a nová.
  await klik(karta(page, ODPOVEDI).locator("div[style*=grid] > button").nth(0)); await krok("odpoved-sablona"); await klik(zavrit);
  await klik(page.locator("[data-tour=settings-automations-nova-odpoved]").last()); await krok("odpoved-nova"); await ulozit.click(); await krok("odpoved-chyby");
  await okno.locator("textarea").fill("Najdete nás na adrese {{service_address}}."); await krok("odpoved-text"); await ulozit.click(); await krok("odpoved-pridana");
});

prohlidka("automatizace", { data: plno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 20 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s), v = vypadky.get(page)!;
  await otevri(s); await krok("pravidla");
  const pravidla = karta(page, PRAVIDLA), odpovedi = karta(page, ODPOVEDI), okno = page.locator("[role=dialog]").first();
  const nabidka = (kde: typeof pravidla, i: number) => kde.locator("button[aria-expanded]").nth(i);
  await pravidla.locator("button[aria-expanded]").nth(5).scrollIntoViewIfNeeded(); await krok("pravidla-dole");
  // Přesun, zapnutí, kopie, smazání.
  await klik(pravidla.locator("button[aria-label]").nth(1)); await krok("presunuto");
  v.add("PATCH automation_rules"); await klik(pravidla.locator("button[aria-label]").nth(1)); await krok("presun-chyba");
  await klik(pravidla.locator("input[type=checkbox]").first()); await krok("zapnout-chyba"); v.clear();
  await klik(nabidka(pravidla, 1)); await krok("nabidka");
  v.add("POST automation_rules"); await klik(nabidka(pravidla, 1).locator("xpath=following-sibling::div//button").first()); await krok("kopie-chyba"); v.clear();
  await klik(nabidka(pravidla, 1)); await klik(nabidka(pravidla, 1).locator("xpath=following-sibling::div//button").first()); await krok("kopie");
  await klik(nabidka(pravidla, 1)); await klik(nabidka(pravidla, 1).locator("xpath=following-sibling::div//button").last()); await krok("smazat"); await potvrd(s); await krok("smazano");
  await klik(pravidla.locator("button:not([aria-label]):not([data-tour])").nth(1)); await krok("upravit"); await okno.locator(".ui-btn--primary").click(); await krok("ulozeno");
  // Rychlé odpovědi.
  await odpovedi.scrollIntoViewIfNeeded(); await krok("odpovedi");
  await klik(odpovedi.locator("button:not([aria-label]):not([data-tour])").first()); await krok("odpoved-upravit"); await okno.locator(".ui-btn--primary").click(); await krok("odpoved-ulozena");
  await klik(nabidka(odpovedi, 0)); await klik(nabidka(odpovedi, 0).locator("xpath=following-sibling::div//button").last()); await krok("odpoved-smazat"); await potvrd(s); await krok("odpoved-smazana");
  // Historie.
  await karta(page, HISTORIE).scrollIntoViewIfNeeded(); await krok("historie");
  v.add("GET automation_runs"); await klik(karta(page, HISTORIE).locator("button").first()); await page.waitForTimeout(300); await krok("historie-nejde"); v.clear();
  v.add("GET automation_rules"); await otevri(s); await krok("vypnuto-na-serveru");
});

prohlidka("automatizace-recenze", { data: plno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 9 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), v = vypadky.get(page)!, recenze = karta(page, RECENZE);
  const ulozit = recenze.locator(".ui-btn--primary"), cisla = recenze.locator("input[type=number]");
  await otevri(s); await recenze.scrollIntoViewIfNeeded(); await krok("recenze");
  await recenze.locator("summary").click(); await recenze.locator("summary").scrollIntoViewIfNeeded(); await krok("recenze-email");
  await cisla.nth(0).fill("99"); await cisla.nth(1).fill("-1"); await recenze.locator("input[inputmode=url]").fill(""); await recenze.locator("select").nth(0).selectOption("days");
  await recenze.locator("select").nth(1).selectOption("22"); await recenze.locator("select").nth(2).selectOption("5"); await recenze.locator("input[type=checkbox]").nth(2).uncheck();
  for (const t of [0, 1]) await recenze.locator("textarea").nth(t).fill("");
  await klik(ulozit); await recenze.locator("[role=alert]").scrollIntoViewIfNeeded(); await krok("recenze-chyby");
  await klik(ulozit.locator("xpath=preceding-sibling::button")); await krok("recenze-zahozeno");
  for (const [n, jednotka] of [["1", "days"], ["3", "days"], ["7", "days"]] as const) { await cisla.nth(0).fill(n); await recenze.locator("select").nth(0).selectOption(jednotka); await krok(`recenze-po-${n}`); }
  await recenze.locator("input[type=checkbox]").nth(0).check(); await recenze.locator("input[type=checkbox]").nth(1).check(); await recenze.scrollIntoViewIfNeeded(); await krok("recenze-jen-jednou");
  v.add("PATCH automation_rules"); await klik(ulozit); await krok("recenze-chyba"); v.clear();
  await klik(ulozit); await krok("recenze-ulozena");
  await recenze.locator("input[type=checkbox]").last().uncheck(); await klik(ulozit); await krok("recenze-vypnuta");
  // Servis bez pravidla, bez SMS a bez koncového stavu.
  data.automation_rules = data.automation_rules.filter((r) => r.id !== "z1");
  data.service_entitlements = data.service_entitlements.filter((e) => e.module !== "sms");
  await otevri(s); await recenze.scrollIntoViewIfNeeded(); await krok("recenze-nenastavena");
});
