/**
 * Katalog funkcí Jobi pro Product Adoption: u každé funkce, co znamená
 * nárok, aktivace, konfigurace a doložené použití – a z jaké tabulky to víme.
 *
 * Zásady:
 * - Každá funkce má vlastní jednotku použití (SMS ≠ skladová rezervace).
 * - Když nemáme data, je stav „nevíme“, nikdy „nepoužívá“.
 * - Žádná procenta využití; jen počty a časy, které jdou ověřit.
 * - Měří se jen čas a servis, nikdy obsah (texty zpráv, jména, zakázky).
 *
 * Čistý modul bez sítě – definice čte `zdroj.ts`, vyhodnocení testy.
 */
import type { Filtr } from "./cteni";

/** Ano / ne / nevíme (data nejsou). */
export type TriStav = boolean | null;

/** Co víme o nastavení jednoho servisu. `null` = nenačteno / nedostupné. */
export type Fakta = {
  /** Aktivní a platné nároky (moduly). `null` = nároky se nenačetly. */
  naroky: Set<string> | null;
  rezervaceZapnuto: TriStav;
  pokladnaZapnuto: TriStav;
  reportNastaven: TriStav;
  icoVyplneno: TriStav;
  produktu: number | null;
  pobocek: number | null;
  smsCislo: TriStav;
  smsAutomaci: number | null;
  apiTokenu: number | null;
  pravidelAutomatizaci: number | null;
  dpd: { zapnuto: boolean; maKlic: boolean } | null;
  /** Účetní integrace (Fakturoid ap.): aktivní a poslední chyba. */
  ucetni: { aktivni: boolean; chyba: string | null } | null;
};

export const PRAZDNA_FAKTA: Fakta = {
  naroky: null, rezervaceZapnuto: null, pokladnaZapnuto: null, reportNastaven: null, icoVyplneno: null,
  produktu: null, pobocek: null, smsCislo: null, smsAutomaci: null, apiTokenu: null, pravidelAutomatizaci: null, dpd: null, ucetni: null,
};

/** Jak se měří použití: tabulka, časový sloupec, filtry a jednotka. */
export type Mira = {
  id: string;
  tabulka: string;
  cas: string;
  filtry?: readonly Filtr[];
  /** Tabulka nemá service_id – servis se dohledá přes vazbu (SMS → konverzace). */
  pres?: { vazba: string; sloupec: string };
  /** Tabulka nemá sloupec id (řazení stránek jen podle času). */
  bezId?: boolean;
  /** Tvary jednotky: 1, 2–4, 5+. */
  jednotka: readonly [string, string, string];
  definice: string;
};

export type Funkce = {
  id: string;
  nazev: string;
  skupina: "Jádro" | "Komunikace" | "Provoz" | "Web a API" | "Peníze";
  /** Moduly, které dávají nárok (stačí jeden). `null` = součást základu. */
  narok: readonly string[] | null;
  aktivace: { popis: string; test: (f: Fakta) => TriStav } | null;
  konfigurace: { popis: string; test: (f: Fakta) => TriStav } | null;
  mira: Mira;
  /** Doplňkové míry ukázané v detailu funkce. */
  dalsi?: readonly Mira[];
};

export const ZAKAZKY_FILTR: readonly Filtr[] = [["ukazka", "eq", false], ["deleted_at", "is", null]];

const maNarok = (f: Fakta, moduly: readonly string[]): TriStav => (f.naroky ? moduly.some((m) => f.naroky!.has(m)) : null);
const kladne = (n: number | null, min = 1): TriStav => (n === null ? null : n >= min);

export const FUNKCE: readonly Funkce[] = [
  {
    id: "zakazky", nazev: "Zakázky", skupina: "Jádro", narok: null, aktivace: null, konfigurace: null,
    mira: { id: "zalozene", tabulka: "tickets", cas: "created_at", filtry: ZAKAZKY_FILTR, jednotka: ["zakázka", "zakázky", "zakázek"], definice: "Založené zakázky bez ukázkových a smazaných." },
    dalsi: [{ id: "dokoncene", tabulka: "tickets", cas: "completed_at", filtry: ZAKAZKY_FILTR, jednotka: ["dokončená", "dokončené", "dokončených"], definice: "Zakázky s vyplněným časem dokončení v období." }],
  },
  {
    id: "portal", nazev: "Zákaznický portál", skupina: "Komunikace", narok: null, aktivace: null, konfigurace: null,
    mira: { id: "otevreni", tabulka: "ticket_portal_events", cas: "created_at", filtry: [["type", "eq", "opened"]], jednotka: ["otevření", "otevření", "otevření"], definice: "Zákazník otevřel odkaz na stav zakázky." },
    dalsi: [
      { id: "schvaleni", tabulka: "ticket_portal_events", cas: "created_at", filtry: [["type", "eq", "quote_approved"]], jednotka: ["schválení", "schválení", "schválení"], definice: "Zákazník schválil nabídku v portálu." },
      { id: "podpisy", tabulka: "ticket_portal_events", cas: "created_at", filtry: [["type", "eq", "signed"]], jednotka: ["podpis", "podpisy", "podpisů"], definice: "Zákazník podepsal v portálu." },
    ],
  },
  {
    id: "sms", nazev: "SMS", skupina: "Komunikace", narok: ["sms"],
    aktivace: { popis: "Servis má aktivní SMS číslo.", test: (f) => f.smsCislo },
    konfigurace: { popis: "Automatické SMS podle stavu zakázky (volitelné).", test: (f) => kladne(f.smsAutomaci) },
    mira: { id: "odeslane", tabulka: "sms_messages", cas: "sent_at", filtry: [["direction", "eq", "outbound"]], pres: { vazba: "sms_conversations", sloupec: "service_id" }, jednotka: ["odeslaná SMS", "odeslané SMS", "odeslaných SMS"], definice: "Odchozí zprávy (bez textu a čísla)." },
  },
  {
    id: "recenze", nazev: "Žádosti o recenzi", skupina: "Komunikace", narok: null, aktivace: null, konfigurace: null,
    mira: { id: "zadosti", tabulka: "zadosti_o_recenzi", cas: "odeslano_at", jednotka: ["žádost", "žádosti", "žádostí"], definice: "Odeslané žádosti o recenzi." },
  },
  {
    id: "sklad", nazev: "Sklad", skupina: "Provoz", narok: null, aktivace: null,
    konfigurace: { popis: "Servis má ve skladu aspoň jeden produkt.", test: (f) => kladne(f.produktu) },
    mira: { id: "rezervace", tabulka: "inventory_reservations", cas: "created_at", jednotka: ["rezervace dílu", "rezervace dílů", "rezervací dílů"], definice: "Díly rezervované ze skladu na zakázku." },
    dalsi: [{ id: "objednavky", tabulka: "inventory_purchase_orders", cas: "created_at", jednotka: ["objednávka", "objednávky", "objednávek"], definice: "Objednávky u dodavatelů." }],
  },
  {
    id: "pobocky", nazev: "Pobočky", skupina: "Provoz", narok: ["branches"], aktivace: null,
    konfigurace: { popis: "Servis má víc než jednu pobočku.", test: (f) => kladne(f.pobocek, 2) },
    mira: { id: "presuny", tabulka: "ticket_shipments", cas: "created_at", jednotka: ["přesun", "přesuny", "přesunů"], definice: "Přesuny zakázek mezi pobočkami." },
  },
  {
    id: "reklamace", nazev: "Reklamace", skupina: "Provoz", narok: null, aktivace: null, konfigurace: null,
    mira: { id: "prijate", tabulka: "warranty_claims", cas: "created_at", jednotka: ["reklamace", "reklamace", "reklamací"], definice: "Přijaté reklamace." },
  },
  {
    id: "tym", nazev: "Týmové funkce", skupina: "Provoz", narok: ["tym"], aktivace: null, konfigurace: null,
    mira: { id: "mereni", tabulka: "ticket_work_sessions", cas: "started_at", jednotka: ["měření času", "měření času", "měření času"], definice: "Spuštěné měření práce na zakázce. Týmový chat se záměrně neměří." },
  },
  {
    id: "automatizace", nazev: "Automatizace", skupina: "Provoz", narok: null,
    aktivace: { popis: "Aspoň jedno zapnuté pravidlo.", test: (f) => kladne(f.pravidelAutomatizaci) },
    konfigurace: null,
    mira: { id: "behy", tabulka: "automation_runs", cas: "ran_at", jednotka: ["spuštění", "spuštění", "spuštění"], definice: "Spuštění pravidla automatizace." },
  },
  {
    id: "dokumenty", nazev: "PDF doklady", skupina: "Provoz", narok: null, aktivace: null, konfigurace: null,
    mira: { id: "ulozene", tabulka: "ticket_documents", cas: "updated_at", jednotka: ["uložený doklad", "uložené doklady", "uložených dokladů"], definice: "PDF doklady zakázek uložené v aplikaci (podle času poslední úpravy)." },
  },
  {
    id: "pdf_reporty", nazev: "Automatické PDF reporty", skupina: "Provoz", narok: ["pdf_reporty"],
    aktivace: { popis: "Pravidelný report je nastavený.", test: (f) => f.reportNastaven },
    konfigurace: null,
    mira: { id: "odeslane", tabulka: "statistiky_report_odeslani", cas: "sent_at", filtry: [["ok", "eq", true]], jednotka: ["odeslaný report", "odeslané reporty", "odeslaných reportů"], definice: "Úspěšně odeslané PDF reporty statistik." },
  },
  {
    id: "dpd", nazev: "Přeprava DPD", skupina: "Provoz", narok: null,
    aktivace: { popis: "Majitel Jobi DPD servisu zapnul.", test: (f) => (f.dpd ? f.dpd.zapnuto : f.dpd === null ? null : false) },
    konfigurace: { popis: "Servis má uložený klíč DPD.", test: (f) => (f.dpd ? f.dpd.maKlic : null) },
    mira: { id: "zasilky", tabulka: "ticket_shipment_dpd", cas: "created_at", filtry: [["testovaci", "eq", false]], jednotka: ["zásilka", "zásilky", "zásilek"], definice: "Ostré zásilky DPD (bez testovacích)." },
  },
  {
    id: "rezervace", nazev: "Online rezervace", skupina: "Web a API", narok: null,
    aktivace: { popis: "Rezervace jsou v nastavení zapnuté.", test: (f) => f.rezervaceZapnuto },
    konfigurace: null,
    mira: { id: "prijate", tabulka: "bookings", cas: "created_at", jednotka: ["rezervace", "rezervace", "rezervací"], definice: "Přijaté rezervace termínu." },
  },
  {
    id: "web_formular", nazev: "Jobi Web – formulář", skupina: "Web a API", narok: ["web_formulare"], aktivace: null, konfigurace: null,
    mira: { id: "objednavky", tabulka: "web_objednavky", cas: "created_at", jednotka: ["objednávka z webu", "objednávky z webu", "objednávek z webu"], definice: "Objednávky opravy přijaté z webu nebo API." },
  },
  {
    id: "api", nazev: "Veřejné API", skupina: "Web a API", narok: ["api_catalog", "api_inventory"],
    aktivace: { popis: "Servis má platný API klíč.", test: (f) => kladne(f.apiTokenu) },
    konfigurace: null,
    mira: { id: "minuty", tabulka: "api_read_hits", cas: "minuta", bezId: true, jednotka: ["minuta s voláním", "minuty s voláním", "minut s voláním"], definice: "Minuty, ve kterých přišlo aspoň jedno čtecí volání API (ne počet volání)." },
  },
  {
    id: "faktury", nazev: "Faktury", skupina: "Peníze", narok: ["invoices"], aktivace: null,
    konfigurace: { popis: "Vyplněné IČO servisu (dodavatel na faktuře).", test: (f) => f.icoVyplneno },
    mira: { id: "vystavene", tabulka: "invoices", cas: "created_at", filtry: [["kind", "eq", "invoice"], ["status", "neq", "draft"], ["deleted_at", "is", null]], jednotka: ["vystavená faktura", "vystavené faktury", "vystavených faktur"], definice: "Vystavené faktury (bez konceptů a smazaných)." },
  },
  {
    id: "ucetnictvi", nazev: "Napojení na účetnictví", skupina: "Peníze", narok: ["accounting"],
    aktivace: { popis: "Účetní integrace je zapnutá.", test: (f) => (f.ucetni ? f.ucetni.aktivni : f.ucetni === null ? null : false) },
    konfigurace: { popis: "Poslední přenos skončil bez chyby.", test: (f) => (f.ucetni ? f.ucetni.aktivni && !f.ucetni.chyba : null) },
    mira: { id: "exporty", tabulka: "invoices", cas: "exported_at", filtry: [["deleted_at", "is", null]], jednotka: ["přenesená faktura", "přenesené faktury", "přenesených faktur"], definice: "Faktury přenesené do účetního systému." },
  },
  {
    id: "pokladna", nazev: "Pokladna", skupina: "Peníze", narok: null,
    aktivace: { popis: "Pokladna je v nastavení zapnutá.", test: (f) => f.pokladnaZapnuto },
    konfigurace: null,
    mira: { id: "pohyby", tabulka: "pokladna_pohyby", cas: "created_at", jednotka: ["pohyb", "pohyby", "pohybů"], definice: "Pohyby v pokladně (příjmy, výdaje, storna)." },
  },
];

export const FUNKCE_PODLE_ID = Object.fromEntries(FUNKCE.map((f) => [f.id, f])) as Record<string, Funkce>;

export function tvar(n: number, j: readonly [string, string, string]): string {
  return n === 1 ? j[0] : n >= 2 && n <= 4 ? j[1] : j[2];
}

/** Použití jedné míry: počet v období a poslední výskyt kdykoli. */
export type Pouziti = { pocet: number; posledni: string | null } | { chyba: string };

/**
 * Stav funkce u servisu. Pořadí rozhodování:
 * doložené použití > chybí nárok > vypnuto > nenastaveno > bez použití > nevíme.
 */
export type StavFunkce = "pouziva" | "bez_naroku" | "vypnuto" | "nenastaveno" | "bez_pouziti" | "nevime";

export const NAZEV_STAVU: Record<StavFunkce, string> = {
  pouziva: "Používá",
  bez_naroku: "Bez nároku",
  vypnuto: "Nezapnuto",
  nenastaveno: "Nedokončené nastavení",
  bez_pouziti: "Bez použití v období",
  nevime: "Nedostupné",
};

export type FunkceServisu = {
  funkce: Funkce;
  /** null = funkce je součást základu (nárok se neřeší) nebo nároky nevíme. */
  narok: TriStav;
  aktivni: TriStav;
  nastaveno: TriStav;
  pouziti: Pouziti | null;
  stav: StavFunkce;
};

export function vyhodnot(funkce: Funkce, fakta: Fakta, pouziti: Pouziti | null): FunkceServisu {
  const narok = funkce.narok ? maNarok(fakta, funkce.narok) : true;
  const aktivni = funkce.aktivace ? funkce.aktivace.test(fakta) : narok;
  const nastaveno = funkce.konfigurace ? funkce.konfigurace.test(fakta) : null;
  let stav: StavFunkce;
  const pocet = pouziti && "pocet" in pouziti ? pouziti.pocet : null;
  if (pocet !== null && pocet > 0) stav = "pouziva";
  else if (narok === false) stav = "bez_naroku";
  else if (aktivni === false) stav = "vypnuto";
  // Nepovinná konfigurace (SMS automatiky) neblokuje „bez použití“.
  else if (nastaveno === false && funkce.id !== "sms") stav = "nenastaveno";
  else if (pocet === 0) stav = "bez_pouziti";
  else stav = "nevime";
  return { funkce, narok: funkce.narok ? narok : null, aktivni, nastaveno, pouziti, stav };
}

/** Na které stavy se dá v globálním pohledu filtrovat. */
export const FILTRY_ADOPCE = [
  { id: "pouziva", nazev: "Používá" },
  { id: "aktivni_nepouziva", nazev: "Má zapnuto, nepoužívá" },
  { id: "nenastaveno", nazev: "Nedokončené nastavení" },
  { id: "zadne", nazev: "Nepoužil v období" },
] as const;
export type FiltrAdopce = (typeof FILTRY_ADOPCE)[number]["id"];

export function odpovidaFiltru(r: FunkceServisu, filtr: FiltrAdopce): boolean {
  switch (filtr) {
    case "pouziva": return r.stav === "pouziva";
    case "aktivni_nepouziva": return r.stav === "bez_pouziti" && r.aktivni !== false && r.narok !== false;
    case "nenastaveno": return r.stav === "nenastaveno";
    // „Dosud nevyužili novou funkci“ = nula v období; pro „nikdy“ zvolte nejdelší období.
    case "zadne": return !!r.pouziti && "pocet" in r.pouziti && r.pouziti.pocet === 0;
  }
}
