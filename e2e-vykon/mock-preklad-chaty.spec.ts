import type { Page } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData, TECHNIK2 } from "./mock/preklad";

/** Překlad chatu týmu a SMS chatů se zákazníky (docs/PREKLAD.md). */
const id = (n: number) => `cccc0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Radek = Record<string, unknown>;

/** Konverzace v přehledu SMS: jedna od každého stavu a stáří. */
function prehledSms(data: Tabulky): Radek[] {
  const z = data.tickets.filter((t) => t.status !== "issued");
  const k = (n: number, dalsi: Radek): Radek => ({
    id: id(n), customer_phone: `+42070000010${n}`, customer_name: null, ticket_id: null, updated_at: den(-n, 9), archived: false, zobrazene_jmeno: null, customer_id: null,
    ticket_code: null, ticket_status: null, ticket_zarizeni: null, posledni_text: null, posledni_smer: null, posledni_at: null, posledni_stav: null, posledni_chyba: null, neprectene: 0, ...dalsi,
  });
  const zak = (i: number) => ({ ticket_id: z[i].id, ticket_code: z[i].code, ticket_status: z[i].status, ticket_zarizeni: z[i].title });
  return [
    k(1, { ...zak(0), zobrazene_jmeno: "Jana Králová", customer_id: data.customers[0].id, posledni_text: "Můžu si telefon vyzvednout zítra?", posledni_smer: "inbound", posledni_at: den(0, 9, 5), neprectene: 2 }),
    k(2, { ...zak(1), zobrazene_jmeno: "Tomáš Malý", posledni_text: "Zakázka je připravená", posledni_smer: "outbound", posledni_at: den(-1, 15), posledni_stav: "undelivered", posledni_chyba: "30003" }),
    k(3, { posledni_text: "Díky", posledni_smer: "outbound", posledni_at: den(-3, 11), posledni_stav: "delivered" }),
    k(4, { zobrazene_jmeno: "Petr Dlouhý", posledni_smer: "inbound", posledni_at: den(-20, 11) }),
    k(5, { zobrazene_jmeno: "Iva Krátká", posledni_text: "Ano", posledni_smer: "inbound", posledni_at: "2025-10-05T08:00:00Z" }),
  ];
}

const zprava = (n: number, konverzace: number, direction: string, body: string, sent_at: string, dalsi: Radek = {}) =>
  ({ id: id(n), conversation_id: id(konverzace), service_id: SERVIS, direction, body, sent_at, created_at: sent_at, read_at: direction === "inbound" ? sent_at : null, status: null, chyba_kod: null, ...dalsi });

function priprav(): Tabulky {
  const data = zakladniData();
  data.service_entitlements.push({ service_id: SERVIS, module: "tym", active: true, valid_until: null, quota: null });
  data.service_phone_numbers = [{ id: id(90), service_id: SERVIS, active: true, phone_number: "+420600000000" }];
  data.customers.slice(0, 5).forEach((c) => { c.phone_norm = String(c.phone).replace(/\s/g, ""); });
  data.sms_conversations = prehledSms(data).map((k) => ({ ...k, service_id: SERVIS }));
  data.sms_messages = [
    zprava(101, 1, "outbound", "Dobrý den, telefon jsme přijali.", "2025-11-03T09:00:00Z", { status: "delivered" }),
    zprava(102, 1, "outbound", "Díl je na cestě.", den(-20, 9), { status: "undelivered", chyba_kod: "30003" }),
    zprava(103, 1, "outbound", "Zkoušíme to znovu.", den(-4, 9), { status: "failed", chyba_kod: "99999" }),
    zprava(104, 1, "outbound", "Tohle už neplatí.", den(-3, 10), { status: "canceled" }),
    zprava(105, 1, "outbound", "Telefon je hotový.", den(-1, 9), { status: "delivered" }),
    zprava(106, 1, "inbound", "Dobrý den", den(0, 9, 4), { read_at: null }),
    zprava(107, 1, "inbound", "Můžu si telefon vyzvednout zítra?", den(0, 9, 5), { read_at: null }),
    zprava(111, 2, "outbound", "Zakázka je připravená", den(-1, 15), { status: "undelivered", chyba_kod: "21610" }),
    zprava(121, 3, "outbound", "Díky", den(-3, 11), { status: "sent" }),
    zprava(131, 4, "inbound", "Ahoj", den(-20, 11)),
    ...Array.from({ length: 205 }, (_, i) => zprava(1000 + i, 5, i % 2 ? "outbound" : "inbound", `Zpráva číslo ${i}`, new Date(Date.parse("2025-10-01T08:00:00Z") + i * 60_000).toISOString())),
  ];
  const zak = data.tickets.find((t) => t.status !== "issued")!;
  const chat = (n: number, sender_id: string, text: string, created_at: string, dalsi: Radek = {}) =>
    ({ id: id(n), service_id: SERVIS, branch_id: null, recipient_id: null, sender_id, text, mentions: [], attachments: [], pinned: false, created_at, edited_at: null, deleted_at: null, ...dalsi });
  const zminka = { typ: "zakazka", id: zak.id, popis: zak.code };
  data.chat_messages = [
    chat(200, TECHNIK2, "Loňský zápis z porady", "2025-12-01T09:00:00Z"),
    chat(201, TECHNIK2, "Připnuté: zavíráme v 17", den(-20, 9), { pinned: true }),
    chat(202, UZIVATEL, `Kdo si vezme #${zak.code}?`, den(-3, 9), { mentions: [zminka], edited_at: den(-3, 10) }),
    chat(203, TECHNIK2, `Já #${zak.code}`, den(-1, 9), { mentions: [zminka] }),
    chat(204, TECHNIK2, "pryč", den(-1, 9, 20), { deleted_at: den(-1, 10) }),
    chat(205, TECHNIK2, "", den(0, 8), { attachments: [{ path: "s/faktura.pdf", name: "faktura.pdf", type: "application/pdf", size: 24_000 }, { path: "s/foto.png", name: "foto.png", type: "image/png", size: 2_400_000 }] }),
    chat(206, TECHNIK2, "@Karel Horák mrkneš na to?", den(0, 9), { mentions: [{ typ: "clen", id: UZIVATEL, popis: "Karel Horák" }] }),
    chat(207, UZIVATEL, "Jasně, za chvíli", den(0, 9, 30)),
    chat(208, TECHNIK2, "Soukromě", den(0, 7), { recipient_id: UZIVATEL }),
    // Přes stránku zpráv, ať je vidět „Načíst starší“.
    ...Array.from({ length: 60 }, (_, i) => chat(300 + i, TECHNIK2, `Starší ${i}`, new Date(Date.parse("2025-06-01T08:00:00Z") + i * 60_000).toISOString())),
  ];
  data.chat_reactions = [
    { message_id: id(203), user_id: UZIVATEL, emoji: "👍", created_at: den(-1, 10) },
    { message_id: id(207), user_id: TECHNIK2, emoji: "👍", created_at: den(0, 9, 40) },
  ];
  data.automation_rules = [
    { id: id(401), service_id: SERVIS, name: "Hotovo k vyzvednutí", active: true, sort_order: 1, trigger: { type: "manual" }, action: { type: "sms", template: "Dobrý den, zakázka {{code}} je hotová, cena {{total_price}} Kč." } },
    { id: id(402), service_id: SERVIS, name: "Příjem", active: true, sort_order: 2, trigger: { type: "ticket_created" }, action: { type: "sms", template: "Přijali jsme {{device_label}}." } },
    { id: id(403), service_id: SERVIS, name: "Recenze", active: true, sort_order: 3, trigger: { type: "status_changed" }, action: { type: "review_request", template: "Ohodnoťte nás: {{review_url}}", review_url: "https://recenze.test" } },
  ];
  return data;
}

type Rizeni = { souhlas: "udelen" | "zadny" | "stop" | "odvolano"; zbyva: number; vypadek: Set<string>; prazdno: boolean };

/** Čím průchod za běhu mění odpovědi serveru. */
const rizeni = new WeakMap<Page, Rizeni>();

/** Funkce databáze, které falešný server nezná. */
async function server(page: Page, data: Tabulky): Promise<void> {
  const r: Rizeni = { souhlas: "zadny", zbyva: 120, vypadek: new Set(), prazdno: false };
  rizeni.set(page, r);
  const odpovedi: Record<string, (telo: Radek) => unknown> = {
    sms_prehled: (t) => (r.prazdno ? [] : data.sms_conversations.filter((k) => !!k.archived === !!t.p_archiv)),
    sms_neprectene_celkem: () => 2,
    sms_souhlasy_stav: () => ({ aktualni: r.souhlas === "zadny" ? {} : { servisni: { udelen: r.souhlas === "udelen", at: den(-1, 8), zpusob: r.souhlas === "stop" ? "sms_stop" : "karta_zakaznika" } }, historie: [] }),
    sms_zbyva: () => ({ aktivni: true, limit: 200, spotrebovano: 200 - r.zbyva, zbyva: r.zbyva }),
    chat_kanaly: () => [{ kanal: "servis", nazev: "Servis" }, { kanal: `pobocka:${POBOCKA}`, nazev: "Hlavní pobočka" }, { kanal: `dm:${TECHNIK2}`, nazev: "Eva Malá" }],
    chat_prehled: () => ({
      servis: { neprectene: 5, zminky: 1, posledni: { id: id(207), sender_id: UZIVATEL, text: "Jasně, za chvíli", priloh: 0, created_at: den(0, 9, 30), smazana: false } },
      [`dm:${TECHNIK2}`]: { neprectene: 1, zminky: 0, posledni: { id: id(208), sender_id: TECHNIK2, text: "", priloh: 1, created_at: den(-1, 7), smazana: false } },
    }),
    chat_hledej: (t) => (String(t.p_dotaz).startsWith("nic") ? [] : data.chat_messages.filter((z) => [id(202), id(205), id(200)].includes(String(z.id)))),
  };
  await page.route("**/rest/v1/rpc/*", (route) => {
    const jmeno = new URL(route.request().url()).pathname.split("/").pop()!;
    if (route.request().method() === "OPTIONS" || !odpovedi[jmeno]) return route.fallback();
    const chyba = r.vypadek.has(jmeno);
    return route.fulfill({
      status: chyba ? 500 : 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json",
      body: JSON.stringify(chyba ? { message: "canceling statement due to statement timeout" } : odpovedi[jmeno](route.request().postDataJSON() ?? {})),
    });
  });
  await page.route(/\/rest\/v1\/(sms_messages|chat_messages|sms_conversations|customers)\?/, (route) => {
    const tabulka = new URL(route.request().url()).pathname.split("/").pop()!;
    if (!r.vypadek.has(`${route.request().method()} ${tabulka}`)) return route.fallback();
    return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ message: "canceling statement due to statement timeout" }) });
  });
}

const bezHlasek = async (page: Page, zkus: (co: string) => Promise<boolean>) => {
  while (await zkus("[data-hlasky] [title]")) await page.waitForTimeout(400);
};
/** Co si píše servis sám: texty SMS a proměnné v nich, dokud je nepřekládá Nastavení. */
const vlastni = ["Servis", "[Číslo zakázky]", "[Celková cena]", "[Zařízení]", "Číslo zakázky", "Celková cena", "Zařízení", "faktura.pdf", "foto.png", "Výkonnostní servis", "nic takového", "Odpověď zákazníkovi",
  "Dobrý den, zakázka", "je hotová", "Přijali jsme", "Ohodnoťte nás", "Ano, přijďte.", "mrkneš na to?", "Já"];

prohlidka("chaty-sms", { data: priprav, server, prevedeno: "[data-tour=page-sms], [data-hlasky]", vlastni, nejmene: 18 }, async ({ page, zarizeni, krok, zkus, prejdi }) => {
  const r = rizeni.get(page)!;
  const pole = page.locator("[data-tour=sms-zprava]").filter({ visible: true });
  const seznam = async () => { if (zarizeni === "telefon") await zkus("[data-tour=page-sms] [data-zpet]"); await page.waitForTimeout(200); };
  await prejdi("sms");
  await krok("seznam");
  await zkus("[data-testid=sms-konverzace]", 0);
  await page.waitForTimeout(600);
  await krok("konverzace-bez-souhlasu-odpoved");
  await zkus(".sms-souhlasy summary");
  await krok("souhlasy");
  await zkus(".sms-souhlasy summary");
  await pole.fill("Ano, přijďte.");
  await krok("rozepsana-zprava");
  await pole.fill("Dobrý den 🙂 ".repeat(9));
  await krok("vic-sms-mimo-gsm");
  r.zbyva = 0;
  await pole.fill("x".repeat(1700));
  await krok("prilis-dlouha");
  await pole.fill("");
  await zkus("[data-testid=sms-rychle-odpovedi]");
  await page.waitForTimeout(400);
  await krok("rychle-odpovedi");
  await page.locator("[data-testid=sms-rychle-odpovedi-nabidka] [role=menuitem]").first().click();
  await page.waitForTimeout(500);
  await krok("vlozena-odpoved");
  await pole.fill("");
  await seznam();

  // Souhlas odvolaný, STOP, žádný; vyčerpaný balíček; nedoručená s kódem.
  for (const [i, souhlas] of (["odvolano", "stop", "zadny"] as const).entries()) {
    r.souhlas = souhlas;
    await zkus("[data-testid=sms-konverzace]", i + 1);
    await page.waitForTimeout(500);
    await pole.fill("Odpověď zákazníkovi");
    await krok(`souhlas-${souhlas}`);
    await pole.fill("");
    await seznam();
  }
  r.souhlas = "udelen";
  r.zbyva = 9;
  await zkus("[data-testid=sms-konverzace]", 4);
  await page.waitForTimeout(500);
  await page.locator("[data-testid=sms-starsi]").scrollIntoViewIfNeeded();
  await krok("starsi-zpravy");
  r.vypadek.add("GET sms_messages");
  await zkus("[data-testid=sms-starsi]");
  await page.waitForTimeout(400);
  await krok("starsi-nenactene");
  await bezHlasek(page, zkus);
  await seznam();
  await zkus("[data-testid=sms-konverzace]", 2);
  await page.waitForTimeout(500);
  await krok("konverzace-nenactena");
  r.vypadek.clear();
  await zkus("[data-tour=page-sms] [role=alert] button");
  await page.waitForTimeout(500);
  await pole.fill("Odpověď zákazníkovi");
  await page.route("**/functions/v1/sms-send", (route) => (route.request().method() === "OPTIONS" ? route.fallback() : new Promise<void>((hotovo) => setTimeout(() => { void route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" }).then(hotovo); }, 1200))));
  await zkus("[data-tour=sms-odeslat]");
  await krok("odesila-se");
  await page.waitForTimeout(1500);
  await krok("neodeslano");
  await bezHlasek(page, zkus);
  await pole.fill("");

  // Archivace a návrat.
  r.vypadek.add("PATCH sms_conversations");
  await zkus("[data-testid=sms-archivovat]");
  await page.waitForTimeout(300);
  await krok("archivace-selhala");
  r.vypadek.clear();
  await bezHlasek(page, zkus);
  await zkus("[data-testid=sms-archivovat]");
  await page.waitForTimeout(400);
  await krok("archivovano");
  await bezHlasek(page, zkus);
  await page.locator("[data-tour=sms-archivovane] button").nth(2).click();
  await page.waitForTimeout(400);
  await krok("archiv");
  await zkus("[data-testid=sms-konverzace]", 0);
  await page.waitForTimeout(400);
  await krok("archivovany-chat");
  await zkus("[data-testid=sms-archivovat]");
  await page.waitForTimeout(400);
  await krok("vraceno-z-archivu");
  await bezHlasek(page, zkus);
  await seznam();
  await krok("archiv-prazdny");

  // Hledání, nepřečtené, nová SMS.
  await page.locator("[data-tour=sms-archivovane] button").nth(1).click();
  await krok("neprectene");
  await page.locator("[data-tour=sms-archivovane] button").nth(0).click();
  await page.locator("[data-testid=sms-hledat]").fill("nic takového");
  await krok("nenalezeno");
  await page.locator("[data-testid=sms-hledat]").fill("");
  await zkus("[data-testid=sms-nova]");
  await krok("nova-sms");
  const komu = page.locator("[data-testid=sms-nova-hledat]");
  r.vypadek.add("GET customers");
  await komu.fill("nic takového");
  await page.waitForTimeout(500);
  await krok("nova-sms-vypadek");
  r.vypadek.clear();
  await komu.fill("nic takoveho");
  await page.waitForTimeout(500);
  await krok("nova-sms-nikdo");
  await komu.fill("700 000 999");
  await page.waitForTimeout(500);
  await krok("nova-sms-cislo");
  await zkus("[data-testid=sms-nova-cislo]");
  await page.waitForTimeout(500);
  await krok("novy-chat");
  await seznam();
});

prohlidka("chaty-sms-prazdne", { data: priprav, server, prevedeno: "[data-tour=page-sms], [data-hlasky]", vlastni, nejmene: 3 }, async ({ page, data, krok, zkus, prejdi }) => {
  const r = rizeni.get(page)!;
  r.vypadek.add("sms_prehled");
  await prejdi("sms");
  await krok("nenacteno");
  r.vypadek.clear();
  r.prazdno = true;
  await zkus("[data-tour=page-sms] [role=alert] button");
  await page.waitForTimeout(500);
  await krok("prazdno");
  await page.locator("[data-tour=sms-archivovane] button").nth(1).click();
  await krok("neprectene-prazdno");
  // Číslo servisu se odpojilo, chat z karty zákazníka to řekne.
  data.service_phone_numbers = [];
  await zkus("[data-testid=sms-nova]");
  await page.locator("[data-testid=sms-nova-hledat]").fill("700 000 999");
  await zkus("[data-testid=sms-nova-cislo]");
  await page.waitForTimeout(500);
  await krok("sms-neaktivni");
});

prohlidka("chat-tymu", { data: priprav, server, prevedeno: "[data-chat-panel], [data-chat-bublina], [data-hlasky]", vlastni, nejmene: 18 }, async ({ page, zarizeni, krok, zkus }) => {
  const r = rizeni.get(page)!;
  const panel = page.locator("[data-chat-panel]");
  const pole = panel.locator("textarea").filter({ visible: true });
  await krok("bublina");
  await zkus("[data-chat-bublina]");
  await page.waitForTimeout(600);
  await krok("panel");
  // Široký panel (počítač) ukazuje seznam i vlákno; na telefonu se přepíná.
  const doSeznamu = async () => { if (zarizeni === "telefon") await zkus(panel.locator("button[data-zpet]").filter({ hasText: "‹" })); await page.waitForTimeout(200); };
  await doSeznamu();
  await krok("konverzace");
  await zkus("[data-kanal=servis]");
  await page.waitForTimeout(600);
  await krok("vlakno");
  const log = panel.locator("[role=log]");
  await log.evaluate((e) => { e.scrollTop = 0; });
  await krok("vlakno-nahore");
  const bublinaZpravy = (text: string) => log.locator("div").filter({ hasText: text }).last();
  await bublinaZpravy("Jasně, za chvíli").hover();
  await krok("akce-zpravy");
  // Poslední čtyři tlačítka vlákna: reagovat, upravit, připnout, smazat.
  const akce = log.locator("button[title]");
  await akce.nth((await akce.count()) - 4).click();
  await krok("vyber-reakce");

  await page.mouse.move(5, 5);
  await pole.fill("");
  await pole.press("ArrowUp");
  await page.waitForTimeout(200);
  await krok("uprava");
  await pole.press("Escape");
  await pole.pressSequentially("#Ja");
  await page.waitForTimeout(500);
  await krok("navrhy-zminek");
  await pole.press("Escape");
  await pole.fill("");
  await pole.pressSequentially("@E");
  await page.waitForTimeout(300);
  await krok("navrhy-lidi");
  await pole.press("Enter");
  await panel.locator("input[type=file]").setInputFiles({ name: "faktura.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
  await page.waitForTimeout(400);
  await krok("priloha");
  await panel.locator("input[type=file]").setInputFiles({ name: "faktura.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(16 * 1024 * 1024) });
  await page.waitForTimeout(400);
  await krok("priloha-velka");
  await bezHlasek(page, zkus);
  await pole.fill("");
  r.vypadek.add("POST chat_messages");
  await pole.fill("Tohle neodejde");
  await pole.press("Enter");
  await page.waitForTimeout(700);
  await krok("neodeslano");
  r.vypadek.clear();

  // Hlavička: nová zpráva, hledání, upozornění.
  await zkus("[data-chat-panel] .chat-nova__tl");
  await krok("nova-zprava");
  await panel.locator(".chat-nova__okno input").fill("nic takového");
  await krok("nova-zprava-nikdo");
  await panel.locator(".chat-nova__okno input").press("Escape");
  const hlavicka = panel.locator("button[aria-pressed]").filter({ visible: true }).first();
  await hlavicka.click();
  await krok("hledani");
  const hledat = panel.locator("input.ui-input[type=search]");
  await hledat.fill("nic takového");
  await page.waitForTimeout(600);
  await krok("hledani-nic");
  await hledat.fill("faktura.pdf");
  await page.waitForTimeout(600);
  await krok("hledani-vysledky");
  await hlavicka.click();
  const zvonek = panel.locator("button[aria-haspopup=dialog][title]").filter({ visible: true }).last();
  await zvonek.click();
  await krok("upozorneni");
  await panel.locator("input[name=chat-rezim]").nth(1).click();
  await panel.locator("input[type=checkbox]").last().click();
  await krok("upozorneni-zminky");
  await panel.locator("input[name=chat-rezim]").nth(2).click();
  await zvonek.click();
  await krok("upozorneni-vypnuta");

  // Prázdný kanál, výpadek.
  await doSeznamu();
  await krok("konverzace-ztlumena");
  await zkus(`[data-kanal="pobocka:${POBOCKA}"]`);
  await page.waitForTimeout(500);
  await krok("prazdny-kanal");
  r.vypadek.add("GET chat_messages");
  await doSeznamu();
  await zkus(`[data-kanal="dm:${TECHNIK2}"]`);
  await page.waitForTimeout(500);
  await krok("kanal-nenacteny");
  r.vypadek.clear();
  if (zarizeni === "pocitac") {
    await panel.locator("button[title]").filter({ hasText: "⤡" }).click();
    await page.waitForTimeout(300);
    await krok("uzky-panel");
    await panel.locator("button[aria-expanded]").first().click();
    await page.waitForTimeout(300);
    await krok("uzky-seznam");
  } else await doSeznamu();

  // Zákazníci – SMS.
  await zkus("[data-chat-sekce=sms]");
  await page.waitForTimeout(600);
  await krok("sms-seznam");
  await zkus("[data-chat-sms-seznam] [role=option]", 0);
  await page.waitForTimeout(600);
  await krok("sms-vlakno");
  if (zarizeni === "pocitac") {
    await panel.locator("button[title]").filter({ hasText: "⤢" }).click();
    await page.waitForTimeout(400);
    await krok("sms-siroky");
  }
});
