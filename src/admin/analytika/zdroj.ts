/**
 * Datový zdroj analytiky Owneru. Obrazovky znají jen rozhraní `ZdrojAnalytiky`;
 * ostrou implementaci (čtení z databáze přes RLS) a ukázkovou (`demo.ts`)
 * vybírá `zdrojAnalytiky()`. Ukázková data se do produkčního buildu nedostanou.
 *
 * Ostrý zdroj nejdřív zkusí serverové agregace owner_* (jeden požadavek místo
 * desítek); dokud migrace není na serveru, čte jako dřív z tabulek.
 */
import { FUNKCE, PRAZDNA_FAKTA, ZAKAZKY_FILTR, vyhodnot, type Fakta, type FunkceServisu, type Mira, type Pouziti } from "./funkce";
import { agregace, klient, nactiVse, spocitej, type Filtr } from "./cteni";
import { naDny, zacatekObdobi, type Obdobi } from "./rady";


/** Počty po pražských dnech + nejnovější výskyt (i mimo řadu). null = nedostupné. */
export type Rada = { dny: Record<string, number>; posledni: string | null; uplne: boolean } | null;

export type AnalytikaServisu = {
  nacteno: Date;
  obdobi: Obdobi;
  /** Kolik dní zpět řady sahají (2× období, aspoň 60 – kvůli změnám). */
  dniRady: number;
  zalozene: Rada;
  dokoncene: Rada;
  /** Úkony v historii zakázek po dnech, bez úkonů majitele Jobi; `lide` = různí autoři v období. */
  cinnost: { dny: Record<string, number>; lide: number; posledni: string | null; uplne: boolean } | null;
  /** Členové podle telemetrie: poslední den s otevřenou aplikací, platforma, verze. null = nedostupné. */
  clenove?: { den: string; platforma: string | null; verze: string | null }[] | null;
  /** Odkud čísla jsou: serverová agregace, nebo čtení z prohlížeče. */
  zdroj: "server" | "prohlizec" | "ukazka";
  /** Platformy z hlášení chyb za období (platformu členů z telemetrie nese `clenove`). */
  platformy: { platforma: string; pocet: number }[] | null;
  /** Verze aplikace: hlášení chyb ji dnes neposílají (sloupec je prázdný). */
  verze: { verze: string; pocet: number }[] | null;
  fakta: Fakta;
  funkce: FunkceServisu[];
  /** Pro onboarding a životní cyklus. */
  cyklus: CyklusData;
  dotazu: number;
};

export type CyklusData = {
  /** Kdy servis poprvé splnil krok První kroky (telemetrie); null = nedostupné. */
  krokyHotovo?: Record<string, string> | null;
  zalozen: string | null;
  config: Record<string, unknown> | null;
  prvniZakazka: string | null;
  prvniDokoncena: string | null;
  zakazekCelkem: number | null;
  sablonyUlozene: boolean | null;
  /** Moduly navíc (mimo přístup) s časem zapnutí. */
  moduly: { module: string; od: string }[] | null;
  prvniPlatba: string | null;
};

export type Udalost = {
  id: string;
  typ: TypUdalosti;
  servisId: string;
  cas: string;
  /** Krátký doplněk bez osobních údajů (název modulu, kód chyby, počet). */
  detail?: string;
};

export type TypUdalosti = "zakazka" | "dokoncena" | "faktura" | "sms" | "clen" | "modul" | "servis" | "web" | "portal" | "chyba";

export const NAZEV_UDALOSTI: Record<TypUdalosti, string> = {
  zakazka: "Vytvořena zakázka",
  dokoncena: "Dokončena zakázka",
  faktura: "Vystavena faktura",
  sms: "Odeslána SMS",
  clen: "Přidán člen týmu",
  modul: "Zapnut modul",
  servis: "Nový servis",
  web: "Objednávka z webu",
  portal: "Zákazník schválil nabídku",
  chyba: "Opakovaná chyba",
};

export type AdopceVsech = {
  nacteno: Date;
  obdobi: Obdobi;
  /** servisId → vyhodnocené funkce */
  servisy: Map<string, FunkceServisu[]>;
  /** Funkce, jejichž použití se nevešlo do rozpočtu čtení (nutná agregace). */
  neuplne: string[];
  dotazu: number;
};

export type LiveVysledek = { udalosti: Udalost[]; nacteno: Date; neuplne: string[]; dotazu: number };

export type Kontext = {
  /** Nároky ze seznamu (entitlements-manage) – jen platné a aktivní moduly. */
  naroky: Map<string, Set<string>>;
  pobocek: Map<string, number>;
  /** Id majitele Jobi – jeho úkony se do aktivity servisu nepočítají. */
  majitelId: string | null;
};

/** Nastavení pro onboarding všech servisů (jen údaje firmy a zkratka). */
export type OnboardingVsech = { nacteno: Date; config: Map<string, Record<string, unknown>>; uplne: boolean; dotazu: number };

export interface ZdrojAnalytiky {
  servis(id: string, obdobi: Obdobi, k: Kontext): Promise<AnalytikaServisu>;
  onboarding(): Promise<OnboardingVsech>;
  adopce(obdobi: Obdobi, servisIds: string[], k: Kontext): Promise<AdopceVsech>;
  live(hodin: number): Promise<LiveVysledek>;
}

// ── Ostrá implementace ──────────────────────────────────────────────────────

const ROZPOCET_SERVIS = 20_000;
const ROZPOCET_VSE = 20_000;
const ROZPOCET_LIVE = 3_000;

type R = Record<string, unknown>;

async function jeden<T>(f: () => Promise<{ data: T | null; error: { message?: string } | null }>): Promise<T | null> {
  try { const { data, error } = await f(); return error ? null : data; } catch { return null; }
}

/** Fakta o nastavení pro jeden servis, nebo pro všechny (id = undefined). */
async function nactiFakta(servisIds: string[], k: Kontext, jen?: string): Promise<{ fakta: Map<string, Fakta>; dotazu: number }> {
  const filtr: Filtr[] = jen ? [["service_id", "eq", jen]] : [];
  const cti = (tabulka: string, sloupce: string, razeni: string[]) => nactiVse<R>({ tabulka, sloupce, filtry: filtr, razeni, rozpocet: ROZPOCET_VSE });
  const [nast, prod, api, prav, smsA, cisla, dpd, integ] = await Promise.all([
    cti("service_settings", "service_id, rez:config->rezervace->>zapnuto, pokl:config->>pokladna, report:config->statistiky_report, ico:config->companyData->>ico", ["service_id"]),
    cti("inventory_products", "id, service_id", ["id"]),
    cti("api_tokens", "id, service_id, revoked_at", ["id"]),
    cti("automation_rules", "id, service_id, active", ["id"]),
    cti("sms_automations", "id, service_id, active", ["id"]),
    cti("service_phone_numbers", "id, service_id, active", ["id"]),
    cti("preprava_dpd", "service_id, zapnuto, ma_klic", ["service_id"]),
    cti("service_integrations", "service_id, provider, active, last_error", ["service_id"]),
  ]);
  const dotazu = [nast, prod, api, prav, smsA, cisla, dpd, integ].reduce((a, r) => a + r.dotazu, 0);
  const mapa = new Map<string, Fakta>();
  for (const id of servisIds) {
    mapa.set(id, { ...PRAZDNA_FAKTA, naroky: k.naroky.get(id) ?? (k.naroky.size ? new Set() : null), pobocek: k.pobocek.get(id) ?? null });
  }
  const pocty = (r: { radky: R[]; uplne: boolean }, ok: (x: R) => boolean = () => true) => {
    if (!r.uplne) return null;
    const m = new Map<string, number>();
    for (const x of r.radky) if (ok(x)) m.set(x.service_id as string, (m.get(x.service_id as string) ?? 0) + 1);
    return m;
  };
  // Řádky po servisech jedním průchodem – `.find`/`.filter` uvnitř smyčky přes
  // servisy byl O(servisů × řádků) (1 000 servisů × 1 000 řádků nastavení).
  const poServisu = (r: { radky: R[] }) => {
    const m = new Map<string, R[]>();
    for (const x of r.radky) { const a = m.get(x.service_id as string); if (a) a.push(x); else m.set(x.service_id as string, [x]); }
    return m;
  };
  const dpdPodle = poServisu(dpd), integPodle = poServisu(integ), nastPodle = poServisu(nast);
  const pProd = pocty(prod), pApi = pocty(api, (x) => !x.revoked_at), pPrav = pocty(prav, (x) => x.active === true), pSmsA = pocty(smsA, (x) => x.active === true), pCisla = pocty(cisla, (x) => x.active === true);
  for (const [id, f] of mapa) {
    if (pProd) f.produktu = pProd.get(id) ?? 0;
    if (pApi) f.apiTokenu = pApi.get(id) ?? 0;
    if (pPrav) f.pravidelAutomatizaci = pPrav.get(id) ?? 0;
    if (pSmsA) f.smsAutomaci = pSmsA.get(id) ?? 0;
    if (pCisla) f.smsCislo = (pCisla.get(id) ?? 0) > 0;
    if (dpd.uplne) { const d = dpdPodle.get(id)?.[0]; f.dpd = d ? { zapnuto: d.zapnuto === true, maKlic: d.ma_klic === true } : { zapnuto: false, maKlic: false }; }
    if (integ.uplne) {
      const u = (integPodle.get(id) ?? []).filter((x) => x.provider !== "dpd");
      f.ucetni = u.length ? { aktivni: u.some((x) => x.active === true), chyba: (u.find((x) => x.last_error)?.last_error as string | undefined) ?? null } : { aktivni: false, chyba: null };
    }
    // Nastavení servisu: když řádek chybí nebo ho RLS nepustí, nevíme (ne „vypnuto“).
    const n = nast.uplne ? nastPodle.get(id)?.[0] : undefined;
    if (n) {
      f.rezervaceZapnuto = n.rez === "true";
      f.pokladnaZapnuto = n.pokl === "true";
      f.reportNastaven = n.report !== null && n.report !== undefined;
      f.icoVyplneno = typeof n.ico === "string" && n.ico.trim().length > 0;
    }
  }
  return { fakta: mapa, dotazu };
}

function pouzitiMiry(m: Mira, id: string, od: Date): Promise<Pouziti> {
  return spocitej({
    tabulka: m.tabulka, cas: m.cas, od, filtry: m.filtry,
    ...(m.pres ? { pres: { ...m.pres, id } } : { servis: { sloupec: "service_id", id } }),
  }).then((p) => ("chyba" in p ? { chyba: p.chyba } : p));
}

/** Řádky serverového využití funkcí → Pouziti pro hlavní míru každé funkce. */
type RadekPouziti = { service_id: string; mira: string; pocet: number; posledni: string | null };
const klicMiry = (funkceId: string, m: Mira) => `${funkceId}.${m.id}`;

async function chybyServisu(id: string, obdobi: number) {
  const sb = klient();
  const chyby = sb?.functions ? await jeden(() => sb.functions.invoke("error-logs-list", { body: { serviceId: id, sinceHours: obdobi * 24, limit: 500, vcetneTestu: true } })) : null;
  const logy = ((chyby as { logs?: { platform?: string | null; app_version?: string | null }[] } | null)?.logs) ?? null;
  const sectiPodle = (klic: "platform" | "app_version") => {
    if (!logy) return null;
    const m = new Map<string, number>();
    for (const l of logy) { const v = l[klic]; if (v) m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  return {
    platformy: sectiPodle("platform")?.map(([platforma, pocet]) => ({ platforma, pocet })) ?? null,
    verze: sectiPodle("app_version")?.map(([verze, pocet]) => ({ verze, pocet })) ?? null,
  };
}

/** Telemetrie členů (bez jmen): poslední den, platforma, verze. null = tabulka ještě není / chyba. */
async function nactiClenove(id: string) {
  const sb = klient();
  const r = sb ? await jeden<R[]>(() => sb.from("clen_aktivita").select("den, platforma, verze").eq("service_id", id)) : null;
  return r ? r.map((x) => ({ den: x.den as string, platforma: (x.platforma as string | null) ?? null, verze: (x.verze as string | null) ?? null })) : null;
}

const ostry: ZdrojAnalytiky = {
  async servis(id, obdobi, k) {
    const ted = new Date();
    const dniRady = Math.max(60, obdobi * 2);
    // N kalendářních dnů v Praze včetně dneška (stejně jako seznam a server).
    const odRady = zacatekObdobi(ted, dniRady);
    const odObdobi = zacatekObdobi(ted, obdobi);

    // 1) Serverové agregace: řada + využití funkcí = 2 požadavky.
    const [rada, pouz] = await Promise.all([
      agregace<{ zalozene: Record<string, number>; dokoncene: Record<string, number>; ukony: Record<string, number>; lide: number; posledniUkon: string | null; posledniZalozena: string | null; posledniDokoncena: string | null }>(
        "owner_denni_rada", { p_service_id: id, p_od: odRady.toISOString(), p_do: ted.toISOString(), p_lide_od: odObdobi.toISOString() }),
      agregace<RadekPouziti[]>("owner_pouziti_funkci", { p_od: odObdobi.toISOString(), p_service_id: id }),
    ]);
    if ("data" in rada && "data" in pouz) {
      const [fakta, chyby, cyk, clenove] = await Promise.all([nactiFakta([id], k, id), chybyServisu(id, obdobi), nactiCyklus(id), nactiClenove(id)]);
      const f = fakta.fakta.get(id) ?? PRAZDNA_FAKTA;
      const mapa = new Map((pouz.data ?? []).map((r) => [r.mira, r]));
      const r = rada.data;
      return {
        nacteno: ted, obdobi, dniRady, zdroj: "server",
        zalozene: { dny: r.zalozene, posledni: r.posledniZalozena, uplne: true },
        dokoncene: { dny: r.dokoncene, posledni: r.posledniDokoncena, uplne: true },
        cinnost: { dny: r.ukony, lide: r.lide, posledni: r.posledniUkon, uplne: true },
        ...chyby,
        fakta: f,
        funkce: FUNKCE.map((fn) => {
          const x = mapa.get(klicMiry(fn.id, fn.mira));
          return vyhodnot(fn, f, { pocet: x?.pocet ?? 0, posledni: x?.posledni ?? null });
        }),
        cyklus: cyk.data,
        clenove,
        dotazu: 2 + fakta.dotazu + 1 + cyk.dotazu + 1,
      };
    }

    // 2) Bez agregací: čtení řádků z tabulek (jako v etapě 2).
    const zakFiltr: Filtr[] = [["service_id", "eq", id], ...ZAKAZKY_FILTR];
    const [zal, dok, cin, fakta, pouziti, chyby, cyk, clenove] = await Promise.all([
      nactiVse<{ created_at: string }>({ tabulka: "tickets", sloupce: "id, created_at", cas: "created_at", od: odRady, filtry: zakFiltr, rozpocet: ROZPOCET_SERVIS }),
      nactiVse<{ completed_at: string }>({ tabulka: "tickets", sloupce: "id, completed_at", cas: "completed_at", od: odRady, filtry: zakFiltr, rozpocet: ROZPOCET_SERVIS }),
      nactiVse<{ created_at: string; changed_by: string | null }>({ tabulka: "ticket_history", sloupce: "id, created_at, changed_by", cas: "created_at", od: odObdobi, filtry: [["service_id", "eq", id]], rozpocet: ROZPOCET_SERVIS }),
      nactiFakta([id], k, id),
      Promise.all(FUNKCE.map((f) => pouzitiMiry(f.mira, id, odObdobi))),
      chybyServisu(id, obdobi),
      nactiCyklus(id),
      nactiClenove(id),
    ]);
    const f = fakta.fakta.get(id) ?? PRAZDNA_FAKTA;
    const cinRadky = cin.chyba ? [] : cin.radky.filter((r) => !k.majitelId || r.changed_by !== k.majitelId);
    return {
      nacteno: ted,
      obdobi,
      dniRady,
      zdroj: "prohlizec",
      // Řádky jsou seřazené od nejnovějšího, takže první = poslední výskyt v řadě.
      zalozene: zal.chyba ? null : { dny: naDny(zal.radky.map((r) => r.created_at)), posledni: zal.radky[0]?.created_at ?? null, uplne: zal.uplne },
      dokoncene: dok.chyba ? null : { dny: naDny(dok.radky.map((r) => r.completed_at)), posledni: dok.radky[0]?.completed_at ?? null, uplne: dok.uplne },
      cinnost: cin.chyba ? null : { dny: naDny(cinRadky.map((r) => r.created_at)), lide: new Set(cinRadky.map((r) => r.changed_by).filter(Boolean)).size, posledni: cinRadky[0]?.created_at ?? null, uplne: cin.uplne },
      ...chyby,
      fakta: f,
      funkce: FUNKCE.map((fn, i) => vyhodnot(fn, f, pouziti[i])),
      cyklus: cyk.data,
      clenove,
      dotazu: 1 + zal.dotazu + dok.dotazu + cin.dotazu + fakta.dotazu + FUNKCE.length * 2 + 1 + cyk.dotazu,
    };
  },

  async onboarding() {
    // Jen to, co čte karta První kroky: údaje firmy a zkratka. Žádné jiné nastavení.
    const r = await nactiVse<R>({ tabulka: "service_settings", sloupce: "service_id, companyData:config->companyData, abbreviation:config->abbreviation", razeni: ["service_id"], rozpocet: ROZPOCET_VSE });
    const config = new Map<string, Record<string, unknown>>();
    for (const x of r.radky) config.set(x.service_id as string, { companyData: x.companyData ?? null, abbreviation: x.abbreviation ?? null });
    return { nacteno: new Date(), config, uplne: r.uplne && !r.chyba, dotazu: r.dotazu };
  },

  async adopce(obdobi, servisIds, k) {
    const od = zacatekObdobi(new Date(), obdobi);
    const [{ fakta, dotazu: dF }, srv] = await Promise.all([
      nactiFakta(servisIds, k),
      agregace<RadekPouziti[]>("owner_pouziti_funkci", { p_od: od.toISOString() }),
    ]);
    if ("data" in srv) {
      const mapa = new Map((srv.data ?? []).map((r) => [`${r.service_id}|${r.mira}`, r]));
      const servisy = new Map<string, FunkceServisu[]>();
      for (const id of servisIds) {
        const f = fakta.get(id) ?? PRAZDNA_FAKTA;
        servisy.set(id, FUNKCE.map((fn) => {
          const x = mapa.get(`${id}|${klicMiry(fn.id, fn.mira)}`);
          return vyhodnot(fn, f, { pocet: x?.pocet ?? 0, posledni: x?.posledni ?? null });
        }));
      }
      return { nacteno: new Date(), obdobi, servisy, neuplne: [], dotazu: dF + 1 };
    }
    if ("chyba" in srv) throw new Error(srv.chyba);
    let dotazu = dF;
    const neuplne: string[] = [];
    // Jedno čtení na funkci (jen servis a čas), agregace v prohlížeči.
    const vysledky = await Promise.all(FUNKCE.map(async (fn) => {
      const m = fn.mira;
      const sloupce = m.pres ? `${m.bezId ? "" : "id, "}${m.cas}, ${m.pres.vazba}!inner(${m.pres.sloupec})` : `${m.bezId ? "" : "id, "}service_id, ${m.cas}`;
      const r = await nactiVse<R>({ tabulka: m.tabulka, sloupce, cas: m.cas, od, filtry: m.filtry, razeni: m.bezId ? [m.cas] : [m.cas, "id"], rozpocet: ROZPOCET_VSE });
      dotazu += r.dotazu;
      if (r.chyba || !r.uplne) { neuplne.push(fn.id); return null; }
      const agg = new Map<string, { pocet: number; posledni: string | null }>();
      for (const x of r.radky) {
        const sid = (m.pres ? (x[m.pres.vazba] as R | undefined)?.[m.pres.sloupec] : x.service_id) as string | undefined;
        if (!sid) continue;
        const a = agg.get(sid) ?? { pocet: 0, posledni: null };
        a.pocet += 1;
        const c = x[m.cas] as string;
        if (!a.posledni || c > a.posledni) a.posledni = c;
        agg.set(sid, a);
      }
      return agg;
    }));
    const servisy = new Map<string, FunkceServisu[]>();
    for (const id of servisIds) {
      const f = fakta.get(id) ?? PRAZDNA_FAKTA;
      servisy.set(id, FUNKCE.map((fn, i) => {
        const agg = vysledky[i];
        // Globálně známe jen období: „posledni“ je poslední výskyt v období.
        const p: Pouziti | null = agg ? (agg.get(id) ?? { pocet: 0, posledni: null }) : { chyba: "Nutná serverová agregace" };
        return vyhodnot(fn, f, p);
      }));
    }
    return { nacteno: new Date(), obdobi, servisy, neuplne, dotazu };
  },

  async live(hodin) {
    const od = new Date(Date.now() - hodin * 3_600_000);
    const neuplne: string[] = [];
    let dotazu = 0;
    const zdroje: { typ: TypUdalosti; tabulka: string; cas: string; filtry?: readonly Filtr[]; sloupce?: string; servis?: (x: R) => string | undefined; detail?: (x: R) => string | undefined }[] = [
      { typ: "zakazka", tabulka: "tickets", cas: "created_at", filtry: ZAKAZKY_FILTR },
      { typ: "dokoncena", tabulka: "tickets", cas: "completed_at", filtry: ZAKAZKY_FILTR },
      { typ: "faktura", tabulka: "invoices", cas: "created_at", filtry: [["kind", "eq", "invoice"], ["status", "neq", "draft"], ["deleted_at", "is", null]] },
      { typ: "sms", tabulka: "sms_messages", cas: "sent_at", filtry: [["direction", "eq", "outbound"]], sloupce: "id, sent_at, sms_conversations!inner(service_id)", servis: (x) => (x.sms_conversations as R | undefined)?.service_id as string | undefined },
      { typ: "clen", tabulka: "service_memberships", cas: "created_at", filtry: [["skryty", "eq", false]], sloupce: "service_id, user_id, created_at" },
      { typ: "modul", tabulka: "service_entitlements", cas: "created_at", filtry: [["active", "eq", true], ["module", "neq", "access"]], sloupce: "id, service_id, created_at, module", detail: (x) => x.module as string },
      { typ: "servis", tabulka: "services", cas: "created_at", sloupce: "id, created_at", servis: (x) => x.id as string },
      { typ: "web", tabulka: "web_objednavky", cas: "created_at" },
      { typ: "portal", tabulka: "ticket_portal_events", cas: "created_at", filtry: [["type", "eq", "quote_approved"]] },
    ];
    const casti = await Promise.all(zdroje.map(async (z) => {
      const bezId = z.typ === "clen";
      const r = await nactiVse<R>({ tabulka: z.tabulka, sloupce: z.sloupce ?? `id, service_id, ${z.cas}`, cas: z.cas, od, filtry: z.filtry, razeni: bezId ? [z.cas] : [z.cas, "id"], rozpocet: ROZPOCET_LIVE });
      dotazu += r.dotazu;
      if (r.chyba || !r.uplne) neuplne.push(NAZEV_UDALOSTI[z.typ]);
      return r.radky.map((x, i): Udalost | null => {
        const sid = z.servis ? z.servis(x) : (x.service_id as string | undefined);
        if (!sid) return null;
        return { id: `${z.typ}:${(x.id as string | undefined) ?? `${sid}:${i}`}`, typ: z.typ, servisId: sid, cas: x[z.cas] as string, detail: z.detail?.(x) };
      }).filter((u): u is Udalost => !!u);
    }));
    // Chyby: jen opakované (3+ stejného kódu v servisu) – jednotlivé hlášky by zahltily tok.
    const sb = klient();
    const chyby = sb?.functions ? await jeden(() => sb.functions.invoke("error-logs-list", { body: { sinceHours: hodin, limit: 1000, vcetneTestu: false } })) : null;
    dotazu += 1;
    const skupiny = new Map<string, { servisId: string; kod: string; pocet: number; posledni: string }>();
    for (const l of ((chyby as { logs?: { service_id: string | null; code: string; created_at: string }[] } | null)?.logs ?? [])) {
      if (!l.service_id) continue;
      const k = `${l.service_id}|${l.code}`;
      const g = skupiny.get(k) ?? { servisId: l.service_id, kod: l.code, pocet: 0, posledni: l.created_at };
      g.pocet += 1; if (l.created_at > g.posledni) g.posledni = l.created_at;
      skupiny.set(k, g);
    }
    const chybove: Udalost[] = [...skupiny.values()].filter((g) => g.pocet >= 3).map((g) => ({ id: `chyba:${g.servisId}:${g.kod}`, typ: "chyba", servisId: g.servisId, cas: g.posledni, detail: `${g.kod} · ${g.pocet}×` }));
    const udalosti = [...casti.flat(), ...chybove].sort((a, b) => (a.cas < b.cas ? 1 : -1));
    return { udalosti, nacteno: new Date(), neuplne, dotazu };
  },
};

async function nactiCyklus(id: string): Promise<{ data: CyklusData; dotazu: number }> {
  const sb = klient();
  const prazdne: CyklusData = { zalozen: null, config: null, prvniZakazka: null, prvniDokoncena: null, zakazekCelkem: null, sablonyUlozene: null, moduly: null, prvniPlatba: null };
  if (!sb) return { data: prazdne, dotazu: 0 };
  const zak = () => sb.from("tickets").select("created_at, completed_at", { count: "exact" }).eq("service_id", id).eq("ukazka", false).is("deleted_at", null);
  const [svc, cfg, prvni, prvniDok, sabl, mod, plat, krk] = await Promise.all([
    jeden<R[]>(() => sb.from("services").select("created_at").eq("id", id).limit(1)),
    jeden<R[]>(() => sb.from("service_settings").select("config").eq("service_id", id).limit(1)),
    sb.from("tickets").select("created_at", { count: "exact" }).eq("service_id", id).eq("ukazka", false).is("deleted_at", null).order("created_at", { ascending: true }).limit(1),
    jeden<R[]>(() => zak().not("completed_at", "is", null).order("completed_at", { ascending: true }).limit(1)),
    jeden<R[]>(() => sb.from("service_document_settings").select("service_id").eq("service_id", id).limit(1)),
    jeden<R[]>(() => sb.from("service_entitlements").select("module, created_at, active").eq("service_id", id)),
    jeden<R[]>(() => sb.from("platby").select("obdobi").eq("service_id", id).order("obdobi", { ascending: true }).limit(1)),
    jeden<R[]>(() => sb.from("onboarding_kroky").select("krok, hotovo_at").eq("service_id", id)),
  ]);
  return {
    dotazu: 8,
    data: {
      zalozen: (svc?.[0]?.created_at as string | undefined) ?? null,
      config: (cfg?.[0]?.config as Record<string, unknown> | undefined) ?? null,
      prvniZakazka: prvni.error ? null : ((prvni.data?.[0] as R | undefined)?.created_at as string | undefined) ?? null,
      zakazekCelkem: prvni.error ? null : (prvni.count ?? 0),
      prvniDokoncena: (prvniDok?.[0]?.completed_at as string | undefined) ?? null,
      sablonyUlozene: sabl ? sabl.length > 0 : null,
      moduly: mod ? mod.filter((m) => m.active === true && m.module !== "access").map((m) => ({ module: m.module as string, od: m.created_at as string })).sort((a, b) => (a.od < b.od ? -1 : 1)) : null,
      prvniPlatba: plat?.[0] ? `${plat[0].obdobi as string}-01` : null,
      krokyHotovo: krk ? Object.fromEntries(krk.map((r) => [r.krok as string, r.hotovo_at as string])) : null,
    },
  };
}

let vybrany: ZdrojAnalytiky | null = null;

/** Ukázkový zdroj jen ve vývoji s `?demo=`; jinak ostrý. */
export async function zdrojAnalytiky(): Promise<ZdrojAnalytiky> {
  if (vybrany) return vybrany;
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("demo")) {
    const { demoZdroj } = await import("./demo");
    vybrany = demoZdroj;
  } else vybrany = ostry;
  return vybrany;
}
