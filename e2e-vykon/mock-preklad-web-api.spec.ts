import type { Page, Route } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, klik, krokBezHlasek, potvrd, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: Nastavení → Jobi Web a API a Report statistik (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
/** Odpovědi serveru podle „METODA cesta“; co tu není, vyřídí falešný server. */
type Odpoved = { status?: number; telo: unknown };
const odpovedi = new WeakMap<Page, Map<string, Odpoved>>();

const token = (id: string, name: string, scopes: string[], zmena: Record<string, unknown> = {}) => ({ id, name, scopes, last_used_at: den(-1, 14), revoked_at: null, created_at: den(-20, 9), ...zmena });
const TOKENY = [
  token("k1", "Eshop 2", ["orders", "catalog:write"]),
  token("k2", "E-shop", ["inventory:write"], { last_used_at: null }),
  token("k3", "Ucto", ["invoices:read", "invoices:write"]),
  token("k4", "Old shop", ["orders"], { revoked_at: den(-3, 9) }),
];
const doruceni = (id: number, udalost: string, stav: string, zmena: Record<string, unknown> = {}) => ({
  id: `d${id}`, service_id: SERVIS, udalost, stav, pokusy: 1, http_status: stav === "odeslano" ? 200 : null, chyba: null, payload: { external_id: `SRV-${id}`, ticket_code: null, status: { label: "Hotovo" } },
  created_at: new Date(Date.parse(den(0, 9)) - id * 3_600_000).toISOString(), odeslano_at: null, dalsi_pokus_at: den(0, 11), ...zmena,
});
const WEB = { zverejneno: false, sablona: "dilna", akcent: "#0e7c86", rohy: 3, pismo: "sablona", obor: "Servis telefonů", nadpis: "Opravíme to", podtitul: "Bez čekání", onas: "Jsme malý servis", faq: [{ q: "Jak dlouho?", a: "Den." }, { q: "Kolik?", a: "Podle ceníku." }], sekce: { cenik: true, postup: true, onas: true, faq: false, kontakt: true }, poradi: ["cenik", "postup", "onas", "faq", "kontakt"] };

function zaklad(moduly: string[], servis: Record<string, unknown>, config: Record<string, unknown>): Tabulky {
  const data = zakladniData();
  Object.assign(data.services[0], { inventory_availability_mode: "boolean", public_slug: null, vat_payer: true, default_vat_rate: 21, prices_include_vat: true, ...servis });
  for (const module of moduly) data.service_entitlements.push({ ...data.service_entitlements[0], id: module, module });
  data.service_settings = [{ service_id: SERVIS, config }];
  Object.assign(data, { web_objednavky: [], api_webhooky: [], api_webhook_doruceni: [], api_read_hits: [], statistiky_report_odeslani: [] });
  return data;
}
const nic = () => zaklad(["web_cenik"], {}, {});
function plno(): Tabulky {
  const data = zaklad(["api_catalog", "api_inventory", "web_stranky"], { public_slug: "ukazka" }, {
    objednavky: { formular: { zapnuto: true, uvod: "Pošlete nám zařízení", podminkyUrl: "https://example.test/podminky", potvrzeni: true, akcent: "#0e7c86" } },
    rezervace: { zapnuto: true }, web: WEB,
  });
  data.web_objednavky = Array.from({ length: 3 }, (_, i) => ({ id: `w${i}`, service_id: SERVIS, created_at: den(-i, 9), stav: "nova" }));
  data.api_webhooky = [{ id: "wh", service_id: SERVIS, url: "https://example.test/hook", udalosti: ["order.converted", "ticket.completed", "catalog.changed"], aktivni: true, posledni_uspech_at: den(-1, 9), posledni_chyba: "Server neodpověděl do 10 s", posledni_chyba_at: den(0, 8) }];
  data.api_webhook_doruceni = [
    doruceni(1, "order.converted", "odeslano", { payload: { external_id: "SRV-1", ticket_code: "ZK100001", status: { label: "Přijato" } } }),
    doruceni(2, "ticket.status_changed", "ceka", { pokusy: 2, chyba: "HTTP 503: down", http_status: 503 }), doruceni(3, "ticket.completed", "odesila"),
    doruceni(4, "order.cancelled", "chyba", { pokusy: 4, chyba: "Server neodpověděl do 10 s" }), doruceni(5, "invoice.created", "zahozeno", { chyba: "Webhook není nastavený" }),
    doruceni(6, "invoice.paid", "zahozeno", { chyba: "Událost se už neodebírá" }), doruceni(7, "invoice.cancelled", "zahozeno", { chyba: "Webhook je vypnutý" }),
    doruceni(8, "catalog.changed", "zahozeno", { chyba: "Veřejné API není pro servis aktivní", payload: null }), doruceni(9, "ping", "chyba", { chyba: "Nepodařilo se ověřit předplatné servisu" }),
  ];
  data.api_read_hits = [["catalog", 3], ["inventory", 1200], ["booking", 4]].map(([endpoint, pocet], i) => ({ service_id: SERVIS, klic: "", minuta: den(i ? -2 : 0, 8), endpoint, pocet }));
  return data;
}
function report(): Tabulky {
  const data = zaklad(["pdf_reporty"], {}, { statistiky_report: { zapnuto: true, frekvence: "mesicne", emaily: ["majitel@example.test"], hodina: 7 } });
  const radek = (id: string, nazev_obdobi: string, zmena: Record<string, unknown> = {}) => ({ id, service_id: SERVIS, sent_at: den(-Number(id), 7), prijemci: ["majitel@example.test"], ok: true, chyba: null, nazev_obdobi, planovane: true, ...zmena });
  data.statistiky_report_odeslani = [
    radek("1", "Listopad 2026"), radek("2", "Prosinec 2026 (do 7. 12. 2026)", { planovane: false }), radek("3", "Týden 48 (23. 11. – 29. 11. 2026)"),
    radek("4", "Týden 49 (30. 11. 2026 – do 5. 12. 2026)", { planovane: false, ok: false, chyba: "Resend 500" }), radek("5", "Týden 53 (28. 12. 2025 – 3. 1. 2026)"),
  ];
  return data;
}

async function server(page: Page): Promise<void> {
  const o = new Map<string, Odpoved>([
    ["POST functions/v1/api-tokens-manage", { telo: { tokens: TOKENY } }],
    ["POST rest/v1/rpc/api_webhook_ulozit", { telo: { tajemstvi: "whsec_ukazka" } }],
    ["POST rest/v1/rpc/api_webhook_nove_tajemstvi", { telo: "whsec_novy" }],
  ]);
  odpovedi.set(page, o);
  const vyrid = (route: Route) => {
    const req = route.request(), klic = `${req.method()} ${new URL(req.url()).pathname.slice(1)}`, r = o.get(klic);
    if (!r || req.method() === "OPTIONS") return route.fallback();
    const pokyn = klic.endsWith("api-tokens-manage") ? (req.postDataJSON() as { action: string }).action : "";
    const telo = pokyn === "list" ? { tokens: TOKENY } : pokyn === "create" && !r.status ? { token: "jobi_ukazka" } : r.telo;
    return route.fulfill({ status: pokyn === "list" ? 200 : r.status ?? 200, headers: hlavicky, contentType: "application/json", body: JSON.stringify(telo) });
  };
  await page.route(/\/(rest|functions)\/v1\//, vyrid);
  // Písma náhledu webu jdou z internetu; bez nich je snímek pokaždé stejný.
  await page.route("https://appjobi.com/fonts/**", (route) => route.abort());
  await page.route("https://api.appjobi.com/**", (route) => route.fulfill({ status: 200, headers: { ...hlavicky, "x-jobi-cache": "HIT" }, contentType: "application/json", body: "{\"brands\":[]}" }));
}

/** Potvrzení prohlížeče: text se zapíše do snímku textů, odpověď je ano. */
function hlidejDotazy(s: Scena) {
  const seznam: string[] = [];
  s.page.on("dialog", (d) => { seznam.push(d.message()); void d.accept(); });
  return async () => {
    await s.page.evaluate((t) => { const e = document.createElement("p"); e.setAttribute("role", "status"); e.id = "dotaz"; e.textContent = t.join(" | "); document.body.append(e); }, seznam.splice(0));
    await s.krok(`dotaz-${++poradi}`);
    await s.page.evaluate(() => document.getElementById("dotaz")?.remove());
  };
}
let poradi = 0;

const PREVEDENO = ".settings-obsah, [role=dialog], [role=alertdialog], [role=alert], [role=status]";
/** Ukázky kódu pro programátora a příklady hodnot, které si píše servis sám. */
const VLASTNI = ["Jan Novák", "Prasklý displej", "Zásilkovna"];
const otevri = async (s: Scena, kam: string) => { await s.prejdi("settings", { subsection: "service_basic" }); await s.prejdi("settings", { subsection: kam }); await s.page.waitForTimeout(400); };
const zalozka = async (s: Scena, jmeno: string) => { await klik(s.page.locator(`[data-tour="api-zalozka-${jmeno}"]`).last()); await s.page.waitForTimeout(400); };
const cast = (page: Page, jmeno: string) => page.locator(`[data-tour="${jmeno}"]`).last();
const rozbal = async (page: Page) => { await page.evaluate(() => { for (const e of [...document.querySelectorAll<HTMLElement>(".settings-obsah details:not([open]) > summary, .settings-obsah button[aria-expanded=false]")]) e.click(); }); await page.waitForTimeout(200); };
/** Karta faktur přes API patří k fakturaci, ta zatím zůstává česky. */
const bezFaktur = (page: Page) => page.addStyleTag({ content: "[data-tour=api-faktury]{display:none!important}" });

prohlidka("web-api-nenastaveno", { data: nic, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 8 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), o = odpovedi.get(page)!;
  await otevri(s, "service_api"); await krok("prehled");
  const adresa = cast(page, "api-adresa"), pole = adresa.locator("input"), ulozit = adresa.locator("button");
  await pole.fill("špatná adresa"); await krok("adresa-spatne");
  await pole.fill("muj-servis"); o.set("PATCH rest/v1/services", { telo: [] }); await klik(ulozit); await krok("adresa-bez-prava");
  o.set("PATCH rest/v1/services", { status: 409, telo: { message: "duplicate" } }); await klik(ulozit); await krok("adresa-obsazena");
  await zalozka(s, "web"); await rozbal(page); await krok("na-web");
  await page.locator(".settings-obsah").last().evaluate((e) => { let p: HTMLElement | null = e as HTMLElement; while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement; p?.scrollBy(0, 900); }); await krok("na-web-dole");
  o.set("GET rest/v1/services", { status: 400, telo: { message: "x" } }); await otevri(s, "service_api"); await krok("adresa-nenactena"); o.delete("GET rest/v1/services");
  // Nenačtené nastavení servisu.
  data.service_entitlements.push({ ...data.service_entitlements[0], id: "w1", module: "web_formulare" }, { ...data.service_entitlements[0], id: "w2", module: "web_stranky" });
  o.set("GET rest/v1/service_settings", { status: 400, telo: { message: "x" } });
  await otevri(s, "service_api"); await zalozka(s, "web"); await krok("nastaveni-nenactene");
});

prohlidka("web-api", { data: plno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 24 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s), o = odpovedi.get(page)!, dotaz = hlidejDotazy(s);
  poradi = 0;
  await bezFaktur(page);
  await otevri(s, "service_api"); await krok("prehled");
  await cast(page, "api-stav").scrollIntoViewIfNeeded(); await krok("prehled-stav");
  const adresa = cast(page, "api-adresa");
  await adresa.locator("input").fill("jina-adresa"); await klik(adresa.locator("button")); await page.waitForTimeout(300); await dotaz(); await krok("adresa-ulozena");
  await adresa.locator("input").fill(""); await klik(adresa.locator("button")); await page.waitForTimeout(300); await dotaz();
  await adresa.locator("input").fill("ukazka"); await klik(adresa.locator("button")); await page.waitForTimeout(400); await krok("adresa-zpet");

  await zalozka(s, "web"); await rozbal(page); await krok("web-formular");
  const formular = cast(page, "api-objednavky-formular"), odkaz = formular.locator("input[maxlength='500']");
  await odkaz.fill("http://x"); await odkaz.blur(); await krok("web-odkaz-chyba"); await odkaz.fill("https://example.test/podminky"); await odkaz.blur();
  o.set("POST rest/v1/rpc/update_service_settings", { status: 400, telo: { message: "timeout" } });
  await klik(formular.locator("input[type=checkbox]").last()); await krok("web-formular-chyba"); o.delete("POST rest/v1/rpc/update_service_settings");
  await klik(formular.locator("input[type=checkbox]").first()); await krok("web-formular-vypnuty");
  await cast(page, "api-rezervace").scrollIntoViewIfNeeded(); await krok("web-rezervace");
  const cenik = cast(page, "api-cenik"); await klik(cenik.locator("pre + div button").nth(1)); await page.waitForTimeout(300); await cenik.scrollIntoViewIfNeeded(); await krok("web-cenik-zkouska");
  const sklad = cast(page, "api-sklad"); await sklad.scrollIntoViewIfNeeded();
  await page.route("https://api.appjobi.com/**", (route) => route.fulfill({ status: 404, headers: hlavicky, body: "{}" }));
  await klik(sklad.locator("pre + div button").nth(1)); await page.waitForTimeout(300); await krok("web-sklad-nejde");
  o.set("PATCH rest/v1/services", { telo: [] }); await klik(sklad.locator("input[type=radio]").nth(1)); await krok("web-sklad-bez-prava");
  o.set("PATCH rest/v1/services", { status: 400, telo: { message: "timeout" } }); await klik(sklad.locator("input[type=radio]").nth(1)); await krok("web-sklad-chyba");
  o.delete("PATCH rest/v1/services"); await klik(sklad.locator("input[type=radio]").nth(1)); await krok("web-sklad-ulozeno");

  await zalozka(s, "napojeni"); await rozbal(page); await krok("napojeni");
  const novy = cast(page, "api-token"); await novy.scrollIntoViewIfNeeded(); await krok("klice");
  await novy.locator("input.ui-input").fill("Pokus"); await novy.locator("input[type=checkbox]").first().check();
  for (const [i, error] of ["Servis má už 10 platných tokenů. Nepoužívané odvolej.", "Tokeny smí spravovat jen majitel nebo admin servisu", "Veřejné API – ceník není pro tento servis aktivní."].entries()) {
    o.set("POST functions/v1/api-tokens-manage", { status: 400, telo: { error } }); await klik(novy.locator("button")); await krok(`klic-chyba-${i}`);
  }
  o.set("POST functions/v1/api-tokens-manage", { status: 500, telo: {} }); await klik(novy.locator("button")); await krok("klic-chyba-bez-textu");
  await klik(page.locator("[data-token-radek] button").first()); await krok("odvolat-chyba");
  o.set("POST functions/v1/api-tokens-manage", { telo: {} }); await klik(novy.locator("button")); await page.waitForTimeout(300); await krok("klic-vytvoren");
  await page.locator(".settings-obsah pre").first().scrollIntoViewIfNeeded(); await krok("klic-ukazka");
  await klik(page.locator("[data-token-radek] button").first()); await krok("odvolano");
  await cast(page, "api-objednavky").scrollIntoViewIfNeeded(); await krok("objednavky-api");
  await page.locator(".settings-obsah pre").last().scrollIntoViewIfNeeded(); await krok("cteni-zapis");
});

prohlidka("web-upozorneni", { data: plno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 14 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), o = odpovedi.get(page)!, dotaz = hlidejDotazy(s);
  poradi = 0;
  await otevri(s, "service_api"); await zalozka(s, "upozorneni"); await rozbal(page); await krok("webhook");
  const webhook = cast(page, "api-webhook"), url = webhook.locator("input.ui-input"), tlacitka = webhook.locator("button");
  const uloz = tlacitka.nth(0), zkouska = tlacitka.nth(1), klic = tlacitka.nth(2), smaz = tlacitka.nth(3);
  await cast(page, "api-objednavky-log").scrollIntoViewIfNeeded(); await krok("log");
  for (const [i, telo] of [{ ok: true, status: 200 }, { status: 500 }, { error: "Webhook není nastavený" }, { error: "Zkušební webhook posílá jen majitel nebo správce" }].entries()) {
    o.set("POST functions/v1/api-webhooks", { telo }); await klik(zkouska); await page.waitForTimeout(300); await krok(`zkouska-${i}`);
  }
  await url.fill("http://spatne"); await klik(uloz); await krok("adresa-chyba");
  await url.fill("https://example.test/jiny");
  for (const [i, message] of ["Webhook smí nastavit jen majitel nebo správce servisu", "timeout"].entries()) {
    o.set("POST rest/v1/rpc/api_webhook_ulozit", { status: 400, telo: { message } }); await klik(uloz); await krok(`ulozit-chyba-${i}`);
  }
  o.set("POST rest/v1/rpc/api_webhook_ulozit", { telo: { tajemstvi: "whsec_ukazka" } }); await klik(uloz); await page.waitForTimeout(300); await krok("ulozeno");
  await klik(klic); await page.waitForTimeout(300); await dotaz();
  o.set("POST rest/v1/rpc/api_webhook_nove_tajemstvi", { status: 400, telo: { message: "Webhook ještě není nastavený" } }); await klik(klic); await page.waitForTimeout(300); await krok("klic-chyba"); await dotaz();
  data.api_webhooky = []; data.api_webhook_doruceni = [];
  await klik(smaz); await page.waitForTimeout(400); await krok("smazano"); await dotaz();
  data.api_webhooky = [{ ...plno().api_webhooky[0], aktivni: false, posledni_uspech_at: null, posledni_chyba: null }];
  await otevri(s, "service_api"); await krok("pozastaveno-prehled"); await zalozka(s, "upozorneni"); await krok("pozastaveno");
});

prohlidka("web-servisu", { data: plno, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 14 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), o = odpovedi.get(page)!;
  await otevri(s, "service_api"); await zalozka(s, "stranky"); await page.waitForTimeout(500); await krok("web");
  const obsah = page.locator(".settings-obsah").last(), sablony = obsah.locator(".ui-segmented").nth(1).locator("button");
  const ulozit = obsah.locator("div[style*='bottom: 0'] button").first();
  for (const i of [1, 2]) { await klik(sablony.nth(i)); await page.waitForTimeout(400); await sablony.nth(i).scrollIntoViewIfNeeded(); await krok(`sablona-${i}`); }
  await obsah.locator("select").first().selectOption("patkove"); await krok("pismo");
  await obsah.locator("textarea").nth(1).scrollIntoViewIfNeeded(); await krok("texty");
  await obsah.locator("textarea").nth(3).scrollIntoViewIfNeeded(); await krok("otazky");
  await obsah.locator("[aria-label]:not(button)").last().scrollIntoViewIfNeeded(); await krok("sekce");
  const barva = obsah.locator("input[type=text], input:not([type])").first();
  await barva.fill("#zz"); await klik(ulozit); await krok("barva-chyba");
  await barva.fill("#ff4f1a"); o.set("POST rest/v1/rpc/update_service_settings", { status: 400, telo: { message: "timeout" } });
  await klik(ulozit); await krok("ulozit-chyba"); o.delete("POST rest/v1/rpc/update_service_settings");
  await klik(ulozit); await page.waitForTimeout(400); await krok("ulozeno");
  await klik(obsah.locator("input[type=checkbox]").first()); await klik(ulozit); await page.waitForTimeout(400); await krok("zverejneno");
  // Vyhrazená a chybějící adresa, jiné způsoby objednání.
  for (const [jmeno, slug, config] of [
    ["adresa-vyhrazena", "admin", { web: { ...WEB, zverejneno: true }, rezervace: { zapnuto: true } }], ["adresa-chybi", null, { web: WEB, objednavky: { formular: { zapnuto: true } } }], ["adresa-nejde", "a--", { web: WEB }],
  ] as const) {
    data.services[0].public_slug = slug; data.service_settings = [{ service_id: SERVIS, config }];
    await otevri(s, "service_api"); await zalozka(s, "stranky"); await page.waitForTimeout(400); await krok(jmeno);
    await obsah.locator("p").last().scrollIntoViewIfNeeded(); await krok(`${jmeno}-dole`);
  }
  o.set("GET rest/v1/repairs", { status: 400, telo: { message: "x" } }); await otevri(s, "service_api"); await zalozka(s, "stranky"); await page.waitForTimeout(400); await krok("cenik-nenacten");
});

prohlidka("report-statistik", { data: report, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 16 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), o = odpovedi.get(page)!, F = "POST functions/v1/statistics-report-send";
  await otevri(s, "communication_report"); await krok("report");
  const prijemci = cast(page, "report-prijemci"), zkus = cast(page, "report-vyzkouset"), tl = zkus.locator(".ui-btn");
  await zkus.scrollIntoViewIfNeeded(); await krok("vyzkouset");
  const novy = prijemci.locator("input");
  for (const [jmeno, adresa] of [["neplatny", "nesmysl@x"], ["pridany", "druhy@example.test"]]) { await novy.fill(adresa); await klik(prijemci.locator("button[type=submit]")); await page.waitForTimeout(300); await krok(`prijemce-${jmeno}`); }
  await page.waitForTimeout(2500); // „Uloženo“ u nadpisu zmizí po čase
  await klik(tl.nth(0)); await krok("ukazka-prazdna");
  o.set(F, { telo: { ok: true, pdf_base64: "JVBERi0=", filename: "r.pdf", obdobi: "Listopad 2026" } }); await klik(tl.nth(0)); await krok("ukazka");
  o.set(F, { telo: { ok: true, sent_to: ["vykon@jobi.test"], obdobi: "Listopad 2026" } }); await klik(tl.nth(1)); await krok("zkusebni");
  for (const [i, error] of ["Report statistik může posílat jen majitel nebo správce servisu.", "Automatické PDF reporty jsou součástí tarifu Business a Enterprise.", "Váš účet nemá e-mail.", "Nejsou nastavení žádní příjemci.", "Odeslání selhalo.", "Report se teď nepodařilo sestavit. Zkuste to prosím za chvíli."].entries()) {
    o.set(F, { status: 400, telo: { error } }); await klik(tl.nth(1)); await krok(`chyba-${i}`);
  }
  o.set(F, { status: 503, telo: {} }); await klik(tl.nth(1)); await krok("chyba-cislo");
  await klik(tl.nth(2)); await krok("poslat-dotaz");
  o.set(F, { telo: { ok: true, sent_to: ["a@example.test", "b@example.test"], obdobi: "Týden 48 (23. 11. – 29. 11. 2026)" } }); await potvrd(s); await page.waitForTimeout(300); await krok("poslano");
  const volby = page.locator(".settings-obsah [data-tour=report-frekvence]").locator("button");
  await klik(volby.last()); await page.waitForTimeout(300); await krok("tydne");
  await klik(zkus.locator(".ui-segmented button").last()); await klik(tl.nth(2)); await krok("poslat-dotaz-tyden");
  await page.locator("[role=dialog] button, [role=alertdialog] button").filter({ visible: true }).first().click();
  await page.waitForTimeout(2500);
  o.set("POST rest/v1/rpc/update_service_settings", { status: 400, telo: { message: "timeout" } }); await klik(volby.first()); await page.waitForTimeout(300); await krok("ulozit-chyba"); o.delete("POST rest/v1/rpc/update_service_settings");
  data.statistiky_report_odeslani = [];
  for (const [jmeno, r] of [["bez-prijemcu", { zapnuto: true, frekvence: "tydne", emaily: [], hodina: 6 }], ["vypnuto", { zapnuto: false, emaily: Array.from({ length: 10 }, (_, i) => `p${i}@example.test`) }]] as const) {
    data.service_settings = [{ service_id: SERVIS, config: { statistiky_report: r } }]; await otevri(s, "communication_report"); await krok(jmeno);
  }
  await novy.fill("jedenacty@example.test"); await klik(prijemci.locator("button[type=submit]")); await krok("prijemcu-moc");
  o.set("GET rest/v1/service_settings", { status: 400, telo: { message: "x" } }); await otevri(s, "communication_report"); await krok("nenacteno");
});
