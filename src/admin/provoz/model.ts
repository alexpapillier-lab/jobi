/**
 * Provozní centrum – typy dat a čistá logika (bez Reactu a bez sítě), aby šla testovat.
 *
 * Zásady (jobi-interni:docs/owner2/proud-C.md):
 *   - „ověřeno“ = kontrola proběhla teď z Owneru (databáze odpověděla, edge funkce odpověděla,
 *     web vrátil version.json);
 *   - „poslední známý“ = údaj z evidence s časem (běh hlídače na GitHubu, běh pg_cron,
 *     poslední zpráva, poslední chyba, telemetrie);
 *   - „nedostupné“ = zdroj chybí nebo selhal. Nikdy se nevydává za „v pořádku“.
 *   - Absence chyb není důkaz funkčnosti: bez kladného signálu je stav „neznámý“.
 */
import type { Ton } from "../prehled";
import { csvBunka } from "../csv";

// ── Typy odpovědí RPC (migrace 20261223100000) ───────────────────────────────

export type CronUloha = { uloha: string; plan: string; aktivni: boolean; posledniBeh: string | null; posledniStav: string | null; posledniUspech: string | null; selhani24h: number; behu24h: number };
export type ProvozStav = {
  ted: string;
  databaze: { verze: string; odpoved: string };
  cron: CronUloha[] | null;
  http: { celkem: number; selhani: number; posledni: string | null } | null;
  upozorneni: { druh: string; pocet: number; posledni: string }[];
  chyby24h: { platforma: string; pocet: number; servisu: number; posledni: string; verze: string | null }[];
  pady24h: number;
  edge24h: { funkce: string; pocet: number; posledni: string }[];
  zalohy30d: { kod: string; pocet: number; posledni: string }[];
  telemetrie: Record<string, { posledniDen: string; clenu7d: number }> | null;
  sms: { posledniOdchozi: string | null; posledniPrichozi: string | null; odchozich24h: number; nedoruceno24h: number; zadrzeno: number; kolize: number; posledniWebhook: string | null };
  portal: { posledniUdalost: string | null; udalosti24h: number };
  fakturace: { posledniFaktura: string | null; automat: string | null; emailyChyba: number; emailyPosledni: string | null };
  integrace: { aktivnich: number; sChybou: number; posledniOk: string | null };
  webhooky: { nastaveno: number; chybou: number; posledni: string | null };
  api: { pozadavku24h: number; posledni: string | null };
};

export type BehWorkflow = { stav: string; zaver: string | null; zacatek: string; url: string; udalost: string };
export type Workflow = { soubor: string; nazev: string; behy: BehWorkflow[] };
export type GithubData = { workflow: Workflow[]; vydani: Vydani[]; nacteno: string };
export type Vydani = { tag: string; nazev: string; publikovano: string; predbezne: boolean; prilohy: string[]; popis: string };
export type KontrolaZive = { ok: boolean; cas: string; detail: string };

export type Jistota = "overeno" | "posledni_zname" | "nedostupne";
export type StavCasti = { id: string; nazev: string; ton: Ton | "nezname"; jistota: Jistota; cas: string | null; shrnuti: string; podrobnosti: string[]; zdroj: string };

export type SkupinaChyb = {
  otisk: string; kod: string; ukazka: string; zdroj: string;
  pocet: number; servisu: number; servisy: string[];
  prvni: string; posledni: string; prvniVubec: string; servisuVubec: number;
  platformy: string[]; verze: string[];
  zavaznost: Zavaznost; stav: StavChyby; duvod: string | null; vyresenoAt: string | null; zmenenoAt: string | null; opakujeSe: boolean;
};
export type Zavaznost = "kriticka" | "vysoka" | "stredni" | "nizka";
export type StavChyby = "novy" | "resi_se" | "vyresen" | "ignorovan";
export type VyskytChyby = { kdy: string; serviceId: string | null; platforma: string | null; verze: string | null; kod: string; zdroj: string; zprava: string; stack: string | null; kontext: Record<string, string>; test: boolean };

export const POPIS_ZAVAZNOSTI: Record<Zavaznost, string> = { kriticka: "Kritická", vysoka: "Vysoká", stredni: "Střední", nizka: "Nízká" };
export const TON_ZAVAZNOSTI: Record<Zavaznost, Ton> = { kriticka: "problem", vysoka: "problem", stredni: "pozor", nizka: "klid" };
export const POPIS_STAVU_CHYBY: Record<StavChyby, string> = { novy: "Nový", resi_se: "Řeší se", vyresen: "Vyřešený", ignorovan: "Ignorovaný" };

export const PLATFORMY: Record<string, string> = { web: "Web", macos: "macOS", windows: "Windows", ios: "iOS", android: "Android", unknown: "Neznámá", neuvedeno: "Neuvedeno" };

// ── Čas ──────────────────────────────────────────────────────────────────────

const MIN = 60_000;
const HOD = 60 * MIN;

/** „před 5 min“, „před 3 h“, „před 2 dny“. */
export function stariText(iso: string | null | undefined, ted: Date): string {
  if (!iso) return "nikdy";
  const ms = ted.getTime() - new Date(iso).getTime();
  if (ms < MIN) return "právě teď";
  if (ms < HOD) return `před ${Math.floor(ms / MIN)} min`;
  if (ms < 48 * HOD) return `před ${Math.floor(ms / HOD)} h`;
  return `před ${Math.floor(ms / (24 * HOD))} dny`;
}

const stari = (iso: string | null | undefined, ted: Date) => (iso ? ted.getTime() - new Date(iso).getTime() : Infinity);

// ── Globální stav ────────────────────────────────────────────────────────────

export type VstupStavu = {
  ted: Date;
  provoz: ProvozStav | null;
  provozChyba: string | null;
  github: GithubData | null;
  web: KontrolaZive | null;
  edge: KontrolaZive | null;
};

function posledniBeh(g: GithubData | null, soubor: string): BehWorkflow | null {
  return g?.workflow.find((w) => w.soubor === soubor)?.behy.find((b) => b.stav === "completed") ?? null;
}

function stavBehu(b: BehWorkflow | null): Ton | "nezname" {
  if (!b) return "nezname";
  if (b.zaver === "success") return "ok";
  if (b.zaver === "cancelled" || b.zaver === "skipped") return "pozor";
  return "problem";
}

function horsi(a: Ton | "nezname", b: Ton | "nezname"): Ton | "nezname" {
  const p: Record<string, number> = { problem: 4, pozor: 3, nezname: 2, ok: 1, klid: 0 };
  return p[a] >= p[b] ? a : b;
}

const VERZE_TEXT = (v: string | null) => (v ? ` (verze ${v})` : "");

/**
 * Stav jednotlivých částí Jobi z dostupných zdrojů. Každá část říká, jak jistý je
 * údaj, a z čeho pochází. Nic se nedopočítává a chybějící zdroj = „nedostupné“.
 */
export function sestavStavJobi(v: VstupStavu): StavCasti[] {
  const { ted, provoz: p, github: g } = v;
  const vysledek: StavCasti[] = [];
  const uptime = posledniBeh(g, "uptime.yml");
  const hlidac = posledniBeh(g, "hlidac.yml");
  const chybyPl = (pl: string[]) => (p?.chyby24h ?? []).filter((c) => pl.includes(c.platforma));
  const telem = (pl: string[]) => pl.map((x) => p?.telemetrie?.[x]).filter(Boolean) as { posledniDen: string; clenu7d: number }[];

  // Web
  {
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = "nezname";
    let jistota: Jistota = "nedostupne";
    let cas: string | null = null;
    let shrnuti = "Žádná kontrola není k dispozici.";
    if (v.web?.ok) { ton = "ok"; jistota = "overeno"; cas = v.web.cas; shrnuti = `Odpovídá – ${v.web.detail}`; }
    else if (uptime) {
      ton = stavBehu(uptime); jistota = "posledni_zname"; cas = uptime.zacatek;
      shrnuti = ton === "ok" ? "Hlídač dostupnosti (každých 10 min) prošel." : "Poslední běh hlídače dostupnosti neprošel.";
      if (stari(uptime.zacatek, ted) > 2 * HOD) { ton = horsi(ton, "pozor"); podrobnosti.push(`Hlídač dostupnosti neběžel ${stariText(uptime.zacatek, ted)} – údaj je starý.`); }
    }
    if (v.web && !v.web.ok) podrobnosti.push(`Kontrola z Owneru: ${v.web.detail}`);
    const c = chybyPl(["web"]);
    if (c.length) podrobnosti.push(`${c[0].pocet} chyb za 24 h v ${c[0].servisu} servisech${VERZE_TEXT(c[0].verze)}.`);
    vysledek.push({ id: "web", nazev: "Webová aplikace", ton, jistota, cas, shrnuti, podrobnosti, zdroj: "version.json z Owneru; GitHub Actions „Dostupnost zvenčí“ (uptime.yml); error_logs" });
  }

  // Desktop a iOS – jen poslední známé údaje (telemetrie, chyby). Bez nich „neznámý“.
  for (const [id, nazev, pl] of [["desktop", "Desktopová aplikace", ["macos", "windows"]], ["ios", "iOS aplikace", ["ios"]]] as const) {
    const t = telem([...pl]);
    const c = chybyPl([...pl]);
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = "nezname";
    let cas: string | null = null;
    let shrnuti = p?.telemetrie === null || !p ? "Telemetrie není nasazená a chyby nehlásí žádný provoz – stav nelze doložit." : "Žádný doložený provoz za poslední dny.";
    if (t.length) {
      const den = t.map((x) => x.posledniDen).sort().at(-1)!;
      const clenu = t.reduce((s, x) => s + x.clenu7d, 0);
      cas = `${den}T12:00:00`;
      ton = stari(cas, ted) < 3 * 24 * HOD ? "ok" : "pozor";
      shrnuti = `Naposledy otevřena ${den.split("-").reverse().join(". ")} · ${clenu} členů za 7 dní.`;
    }
    if (c.length) {
      const n = c.reduce((s, x) => s + x.pocet, 0);
      podrobnosti.push(`${n} chyb za 24 h (${c.map((x) => `${PLATFORMY[x.platforma] ?? x.platforma}${VERZE_TEXT(x.verze)}`).join(", ")}).`);
      if (n >= 10) ton = horsi(ton, "pozor");
      if (!cas) cas = c.map((x) => x.posledni).sort().at(-1) ?? null;
    }
    if (!t.length && !c.length) podrobnosti.push("Absence chyb neznamená, že aplikace funguje.");
    vysledek.push({ id, nazev, ton, jistota: t.length || c.length ? "posledni_zname" : "nedostupne", cas, shrnuti, podrobnosti, zdroj: "clen_aktivita (telemetrie, je-li nasazená); error_logs" });
  }
  if (p && p.pady24h > 0) {
    const w = vysledek.find((x) => x.id === "web")!;
    w.podrobnosti.push(`Pády aplikace (bílá obrazovka) za 24 h: ${p.pady24h} – všechny platformy.`);
  }

  // Databáze
  vysledek.push(p
    ? { id: "databaze", nazev: "Databáze", ton: "ok", jistota: "overeno", cas: p.databaze.odpoved, shrnuti: `Odpověděla (PostgreSQL ${p.databaze.verze.split(" ")[0]}).`, podrobnosti: [], zdroj: "RPC owner_provoz_stav" }
    : { id: "databaze", nazev: "Databáze", ton: "problem", jistota: "nedostupne", cas: null, shrnuti: v.provozChyba ? `Neodpověděla: ${v.provozChyba}` : "Nenačteno.", podrobnosti: [], zdroj: "RPC owner_provoz_stav" });

  // Edge funkce
  {
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = v.edge ? (v.edge.ok ? "ok" : "problem") : "nezname";
    for (const e of p?.edge24h ?? []) podrobnosti.push(`${e.funkce}: ${e.pocet}× chyba za 24 h (naposledy ${stariText(e.posledni, ted)})`);
    if (p?.edge24h.length) ton = horsi(ton, "pozor");
    if (p?.http && p.http.selhani > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Volání funkcí z databáze (pg_net): ${p.http.selhani} z ${p.http.celkem} za 24 h selhalo.`); }
    vysledek.push({ id: "edge", nazev: "Edge funkce", ton, jistota: v.edge ? "overeno" : p ? "posledni_zname" : "nedostupne", cas: v.edge?.cas ?? null, shrnuti: v.edge ? (v.edge.ok ? "Odpověděla kontrolní funkce (error-logs-list)." : `Kontrolní funkce neodpověděla: ${v.edge.detail}`) : "Živá kontrola neproběhla.", podrobnosti, zdroj: "volání error-logs-list z Owneru; error_logs edge.*; net._http_response" });
  }

  // SMS
  if (p) {
    const s = p.sms;
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = stari(s.posledniOdchozi, ted) < 24 * HOD || stari(s.posledniWebhook, ted) < 24 * HOD ? "ok" : "nezname";
    if (s.nedoruceno24h > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Nedoručeno za 24 h: ${s.nedoruceno24h} z ${s.odchozich24h}.`); }
    if (s.zadrzeno > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Zadržené příchozí zprávy: ${s.zadrzeno}.`); }
    if (s.kolize > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Nevyřešené kolize čísel: ${s.kolize}.`); }
    const posl = [s.posledniOdchozi, s.posledniPrichozi, s.posledniWebhook].filter(Boolean).sort().at(-1) ?? null;
    vysledek.push({ id: "sms", nazev: "SMS infrastruktura", ton, jistota: "posledni_zname", cas: posl, shrnuti: posl ? `Poslední provoz ${stariText(posl, ted)} · odchozích za 24 h ${s.odchozich24h}.` : "Zatím žádný provoz SMS.", podrobnosti, zdroj: "sms_messages, sms_webhooky, sms_neprirazene, sms_kolize" });
  } else vysledek.push(nedostupne("sms", "SMS infrastruktura"));

  // Zákaznický portál
  {
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = "nezname";
    let cas: string | null = null;
    let jistota: Jistota = "nedostupne";
    let shrnuti = "Žádný doklad o provozu.";
    if (hlidac) {
      ton = stavBehu(hlidac); cas = hlidac.zacatek; jistota = "posledni_zname";
      shrnuti = ton === "ok" ? "Syntetický hlídač prošel hlavní cestu včetně portálu." : "Poslední běh syntetického hlídače neprošel.";
      if (stari(hlidac.zacatek, ted) > HOD) { ton = horsi(ton, "pozor"); podrobnosti.push(`Hlídač neběžel ${stariText(hlidac.zacatek, ted)} – údaj je starý.`); }
    }
    if (p?.portal.posledniUdalost) { podrobnosti.push(`Poslední akce zákazníka v portálu ${stariText(p.portal.posledniUdalost, ted)} · za 24 h ${p.portal.udalosti24h}.`); if (!cas) { cas = p.portal.posledniUdalost; jistota = "posledni_zname"; } }
    vysledek.push({ id: "portal", nazev: "Zákaznický portál", ton, jistota, cas, shrnuti, podrobnosti, zdroj: "GitHub Actions „Hlídač provozu“ (hlidac.yml); ticket_portal_events" });
  }

  // Fakturace
  if (p) {
    const uloha = p.cron?.find((c) => c.uloha === "jobi-fakturace");
    const podrobnosti: string[] = [`Automat fakturace: ${p.fakturace.automat ?? "neuvedeno"}.`];
    let ton: Ton | "nezname" = uloha ? (uloha.selhani24h > 0 ? "problem" : uloha.posledniStav === "succeeded" ? "ok" : "nezname") : "nezname";
    if (p.fakturace.emailyChyba > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`E-maily faktur s chybou za 30 dní: ${p.fakturace.emailyChyba}.`); }
    if (p.fakturace.posledniFaktura) podrobnosti.push(`Poslední vystavená faktura ${stariText(p.fakturace.posledniFaktura, ted)}.`);
    vysledek.push({ id: "fakturace", nazev: "Fakturace", ton, jistota: uloha ? "posledni_zname" : "nedostupne", cas: uloha?.posledniBeh ?? p.fakturace.posledniFaktura, shrnuti: uloha ? `Úloha jobi-fakturace: ${uloha.posledniStav === "succeeded" ? "poslední běh v pořádku" : uloha.posledniStav ?? "zatím neběžela"}${uloha.selhani24h ? `, ${uloha.selhani24h}× selhala za 24 h` : ""}.` : "Běhy úlohy nejsou k dispozici (pg_cron).", podrobnosti, zdroj: "cron.job_run_details (jobi-fakturace), jobi_faktury, jobi_faktury_emaily" });
  } else vysledek.push(nedostupne("fakturace", "Fakturace"));

  // Integrace
  if (p) {
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = p.integrace.aktivnich + p.webhooky.nastaveno > 0 ? "ok" : "nezname";
    if (p.integrace.sChybou > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Účetní integrace s chybou posledního pokusu: ${p.integrace.sChybou} z ${p.integrace.aktivnich}.`); }
    if (p.webhooky.chybou > 0) { ton = horsi(ton, "pozor"); podrobnosti.push(`Webhooky objednávek s chybou (HTTP ≥ 400): ${p.webhooky.chybou} z ${p.webhooky.nastaveno}.`); }
    const dpd = p.cron?.find((c) => c.uloha === "jobi-preprava-dpd");
    if (dpd?.selhani24h) { ton = horsi(ton, "problem"); podrobnosti.push(`Přeprava DPD: úloha ${dpd.selhani24h}× selhala za 24 h.`); }
    vysledek.push({ id: "integrace", nazev: "Integrace", ton, jistota: "posledni_zname", cas: [p.integrace.posledniOk, p.webhooky.posledni].filter(Boolean).sort().at(-1) ?? null, shrnuti: `Účetní integrace ${p.integrace.aktivnich}, webhooky ${p.webhooky.nastaveno}, API za 24 h ${p.api.pozadavku24h} požadavků.`, podrobnosti, zdroj: "service_integrations, services (webhooky), api_read_hits, cron (DPD)" });
  } else vysledek.push(nedostupne("integrace", "Integrace"));

  // Naplánované úlohy
  if (p?.cron) {
    const spadle = p.cron.filter((c) => c.selhani24h > 0);
    const neaktivni = p.cron.filter((c) => !c.aktivni);
    const podrobnosti = spadle.map((c) => `${c.uloha}: ${c.selhani24h}× selhala za 24 h (naposledy ${c.posledniStav ?? "–"} ${stariText(c.posledniBeh, ted)})`);
    if (neaktivni.length) podrobnosti.push(`Vypnuté úlohy: ${neaktivni.map((c) => c.uloha).join(", ")}.`);
    const posl = p.cron.map((c) => c.posledniBeh).filter(Boolean).sort().at(-1) ?? null;
    vysledek.push({ id: "ulohy", nazev: "Naplánované úlohy", ton: spadle.length ? "problem" : p.cron.length ? "ok" : "nezname", jistota: "posledni_zname", cas: posl, shrnuti: `${p.cron.length} úloh pg_cron, ${spadle.length ? `${spadle.length} selhalo` : "žádná za 24 h neselhala"}.`, podrobnosti, zdroj: "cron.job, cron.job_run_details" });
  } else vysledek.push({ ...nedostupne("ulohy", "Naplánované úlohy"), shrnuti: p ? "pg_cron v této databázi není." : "Nenačteno." });

  // Zálohy
  {
    const db = posledniBeh(g, "backup-db.yml");
    const st = posledniBeh(g, "backup-storage.yml");
    const podrobnosti: string[] = [];
    let ton: Ton | "nezname" = horsi(stavBehu(db), stavBehu(st));
    if (db) podrobnosti.push(`Databáze (záloha + zkouška obnovy): ${db.zaver === "success" ? "v pořádku" : db.zaver} ${stariText(db.zacatek, ted)}.`);
    if (st) podrobnosti.push(`Úložiště: ${st.zaver === "success" ? "v pořádku" : st.zaver} ${stariText(st.zacatek, ted)}.`);
    for (const z of p?.zalohy30d ?? []) podrobnosti.push(`Hlášené selhání ${z.kod}: ${z.pocet}× za 30 dní, naposledy ${stariText(z.posledni, ted)}.`);
    if ((db && stari(db.zacatek, ted) > 26 * HOD) || (st && stari(st.zacatek, ted) > 26 * HOD)) { ton = horsi(ton, "pozor"); podrobnosti.push("Záloha neběžela déle než 26 h."); }
    vysledek.push({ id: "zalohy", nazev: "Zálohy", ton, jistota: db || st ? "posledni_zname" : "nedostupne", cas: [db?.zacatek, st?.zacatek].filter(Boolean).sort().at(-1) ?? null, shrnuti: db || st ? "Výsledky nočních záloh z GitHub Actions." : "Výsledky záloh se nepodařilo načíst z GitHubu.", podrobnosti, zdroj: "GitHub Actions backup-db.yml, backup-storage.yml (veřejné API bez tokenu); error_logs zaloha.*" });
  }
  return vysledek;
}

function nedostupne(id: string, nazev: string): StavCasti {
  return { id, nazev, ton: "nezname", jistota: "nedostupne", cas: null, shrnuti: "Nenačteno.", podrobnosti: [], zdroj: "RPC owner_provoz_stav" };
}

// ── Verze ────────────────────────────────────────────────────────────────────

/** Porovná verze „0.8.1“ / „v0.8.1“; neparsovatelné = null. */
export function porovnejVerze(a: string | null | undefined, b: string | null | undefined): number | null {
  const p = (x: string | null | undefined) => {
    const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec((x ?? "").trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
  };
  const x = p(a); const y = p(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Nejnovější vydaná verze desktopové aplikace z GitHub Releases (tagy jobi-vX.Y.Z / vX.Y.Z, bez JobiDocs). */
export function nejnovejsiDesktop(vydani: readonly Vydani[]): { verze: string; publikovano: string; tag: string } | null {
  let nej: { verze: string; publikovano: string; tag: string } | null = null;
  for (const r of vydani) {
    const m = /^(?:jobi-)?v(\d+\.\d+\.\d+)$/.exec(r.tag);
    if (!m) continue;
    if (!r.prilohy.some((a) => a === "latest.json" || a.endsWith(".dmg") || a.endsWith(".tar.gz"))) continue;
    if (!nej || (porovnejVerze(m[1], nej.verze) ?? 0) > 0) nej = { verze: m[1], publikovano: r.publikovano, tag: r.tag };
  }
  return nej;
}

// ── Spotřeba ─────────────────────────────────────────────────────────────────

export type RadekSpotreby = {
  serviceId: string; nazev: string;
  smsMesice: (number | null)[];
  smsLimit: number | null;
  ulozisteMesice: (number | null)[];
  zakazkyMesice: (number | null)[];
  clenu: number | null; limitClenu: number | null;
  pobocek: number | null; limitPobocek: number | null;
  api7d: number | null; apiPred7d: number | null;
  cenaMesicne: number | null;
  odhadNakladuMesic: number | null;
  interni: boolean;
};
export type Upozorneni = { serviceId: string; druh: "narust" | "limit" | "tarif"; ton: Ton; text: string };

/** Upozornění: neobvyklý nárůst, překročení limitu, potenciálně nevýhodný tarif. Bez zdroje nic. */
export function upozorneniSpotreby(r: RadekSpotreby): Upozorneni[] {
  const u: Upozorneni[] = [];
  const posl = (a: (number | null)[]) => a[a.length - 1];
  const predch = (a: (number | null)[]) => a.slice(0, -1).filter((x): x is number => x !== null);
  const narust = (nazev: string, a: (number | null)[], minimum: number) => {
    const t = posl(a);
    const p = predch(a);
    if (t === null || p.length < 2) return;
    const prumer = p.reduce((s, x) => s + x, 0) / p.length;
    if (t >= minimum && t > 2 * Math.max(prumer, 1)) u.push({ serviceId: r.serviceId, druh: "narust", ton: "pozor", text: `${nazev}: ${Math.round(t).toLocaleString("cs-CZ")} je víc než dvojnásobek průměru předchozích měsíců (${Math.round(prumer).toLocaleString("cs-CZ")}).` });
  };
  narust("SMS segmenty", r.smsMesice, 50);
  narust("Zakázky", r.zakazkyMesice, 30);
  if (r.api7d !== null && r.apiPred7d !== null && r.api7d >= 1000 && r.api7d > 3 * Math.max(r.apiPred7d, 1)) u.push({ serviceId: r.serviceId, druh: "narust", ton: "pozor", text: `API požadavky: ${r.api7d.toLocaleString("cs-CZ")} za 7 dní, předtím ${r.apiPred7d.toLocaleString("cs-CZ")}.` });
  const sms = posl(r.smsMesice);
  if (sms !== null && r.smsLimit !== null && sms > r.smsLimit) u.push({ serviceId: r.serviceId, druh: "limit", ton: "problem", text: `SMS: ${sms} segmentů tento měsíc přes limit ${r.smsLimit}.` });
  if (r.clenu !== null && r.limitClenu !== null && r.clenu > r.limitClenu) u.push({ serviceId: r.serviceId, druh: "limit", ton: "problem", text: `Členové: ${r.clenu} přes limit tarifu ${r.limitClenu}.` });
  if (r.pobocek !== null && r.limitPobocek !== null && r.pobocek > r.limitPobocek) u.push({ serviceId: r.serviceId, druh: "limit", ton: "problem", text: `Pobočky: ${r.pobocek} přes limit tarifu ${r.limitPobocek}.` });
  if (!r.interni && r.odhadNakladuMesic !== null && r.cenaMesicne !== null && r.cenaMesicne > 0 && r.odhadNakladuMesic > 0.3 * r.cenaMesicne) {
    u.push({ serviceId: r.serviceId, druh: "tarif", ton: "pozor", text: `Odhad přímých nákladů ${Math.round(r.odhadNakladuMesic)} Kč je přes 30 % ceny ${Math.round(r.cenaMesicne)} Kč – zvážit tarif nebo SMS balíček.` });
  }
  if (!r.interni && r.cenaMesicne === 0 && r.odhadNakladuMesic !== null && r.odhadNakladuMesic >= 100) {
    u.push({ serviceId: r.serviceId, druh: "tarif", ton: "pozor", text: `Servis nic neplatí, ale přímé náklady se odhadují na ${Math.round(r.odhadNakladuMesic)} Kč měsíčně.` });
  }
  return u;
}

/** Posledních n měsíců „YYYY-MM“ v pražském čase, nejstarší první. */
export function posledniMesice(ted: Date, n: number): string[] {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit" });
  const [r, m] = f.format(ted).split("-").map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(r, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

// ── Chyby ────────────────────────────────────────────────────────────────────

const DEN = 24 * HOD;

/** Nová = první výskyt v evidenci za posledních 7 dní; dlouhodobá = déle než 7 dní. */
export function jeNova(s: Pick<SkupinaChyb, "prvniVubec">, ted: Date): boolean {
  return ted.getTime() - new Date(s.prvniVubec).getTime() < 7 * DEN;
}

/** Stav, který se ukáže: vyřešená chyba, která se znovu objevila, je „znovu otevřená“. */
export function zobrazenyStav(s: Pick<SkupinaChyb, "stav" | "opakujeSe">): { text: string; ton: Ton } {
  if (s.opakujeSe) return { text: "Opakuje se po vyřešení", ton: "problem" };
  return { text: POPIS_STAVU_CHYBY[s.stav], ton: s.stav === "novy" ? "pozor" : s.stav === "resi_se" ? "pozor" : "klid" };
}

/** Řazení: znovu otevřené, závažnost, nevyřešené, poslední výskyt. */
export function seradSkupiny(a: SkupinaChyb, b: SkupinaChyb): number {
  const z: Record<Zavaznost, number> = { kriticka: 0, vysoka: 1, stredni: 2, nizka: 3 };
  const otevrena = (s: SkupinaChyb) => (s.opakujeSe ? 0 : s.stav === "novy" || s.stav === "resi_se" ? 1 : 2);
  return otevrena(a) - otevrena(b) || z[a.zavaznost] - z[b.zavaznost] || (a.posledni < b.posledni ? 1 : -1);
}

/** CSV export skupin chyb (texty už jsou vyčištěné na serveru; volající je čistí znovu). */
export function csvSkupin(radky: readonly SkupinaChyb[], ocisti: (t: string) => string): string {
  const b = (x: unknown) => csvBunka(x, true);
  const hlava = ["otisk", "kod", "zavaznost", "stav", "pocet", "servisu", "prvni", "posledni", "platformy", "verze", "ukazka"];
  return [hlava.join(";"), ...radky.map((s) => [s.otisk, s.kod, s.zavaznost, s.stav, s.pocet, s.servisu, s.prvni, s.posledni, s.platformy.join(" "), s.verze.join(" "), ocisti(s.ukazka)].map(b).join(";"))].join("\n");
}
