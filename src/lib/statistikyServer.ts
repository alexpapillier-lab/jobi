/**
 * Agregace pro Statistiky ze serveru.
 *
 * Stránka si dřív stáhla všechny zakázky servisu a sečetla je v prohlížeči.
 * Největší servis má přes 3 500 zakázek a přibývá jich skoro tisíc ročně –
 * u desetitisíce by to znamenalo megabajty JSONu na každé otevření stránky.
 * Součty proto počítá databázová funkce `statistiky_prehled` a sem chodí
 * hotová čísla.
 *
 * Když funkce není k dispozici (stará databáze, výpadek), Statistiky spadnou
 * zpět na výpočet v prohlížeči – proto tenhle modul chybu jen vyhodí a
 * nesnaží se ji zakrývat prázdnými čísly.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ServerKpis = {
  /** Zakázky přijaté v období. */
  totalTickets: number;
  /** Zakázky vydané v období – z těch jsou peníze. */
  issuedTickets: number;
  totalRevenue: number;
  totalCosts: number;
  totalDiscounts: number;
  profit: number;
  marginPct: number;
  entriesWithoutCost: number;
  entriesMissingPurchasePrice: number;
  averageTicketPrice: number;
  averageTicketDurationDays: number;
};

export type ServerStav = { key: string; count: number };
export type ServerPocet = { name: string; count: number };

/** Řádek žebříčku marže; shodný tvar s `MarginRow` ve Statistics/margin.ts. */
export type ServerMarzeRadek = {
  key: string;
  /** U poboček a servisů chybí – název dosadí stránka, server jména nezná. */
  name?: string;
  count: number;
  revenue: number;
  cost: number;
  margin: number;
  marginPct: number;
  noCostData: boolean;
};

/** Měsíc řady: počet podle měsíce přijetí, obrat a marže podle měsíce vydání. */
export type ServerMesic = { year: number; monthIndex: number; count: number; revenue: number; margin: number };

/** Rozpracované zakázky (nekoncový stav) bez ohledu na období. */
export type ServerRozpracovano = { pocet: number; nacenenych: number; prijem: number; naklad: number };

export type StatistikyPrehled = {
  kpi: ServerKpis;
  kpiPredchozi: ServerKpis;
  /** Přijaté v období / ve výběru / v předchozím období. */
  pocetVObdobi: number;
  pocetVeVyberu: number;
  pocetPredchozi: number;
  /** Vydané v období / ve výběru / v předchozím období. */
  vydanoVObdobi: number;
  vydanoVeVyberu: number;
  vydanoPredchozi: number;
  rozpracovano: ServerRozpracovano;
  stavy: ServerStav[];
  topOpravy: ServerPocet[];
  topZarizeni: ServerPocet[];
  marzeOpravy: ServerMarzeRadek[];
  marzeZarizeni: ServerMarzeRadek[];
  marzePobocky: ServerMarzeRadek[];
  marzeServisy: ServerMarzeRadek[];
  mesice: ServerMesic[];
  /** Nejstarší a nejnovější zakázka v měsíční řadě – osa grafu podle nich dokreslí prázdné měsíce. */
  mesicOd: number | null;
  mesicDo: number | null;
};

/** Zúžení výběru kliknutím ve stránce; tvar odpovídá `DrillDown` ve Statistics.tsx. */
export type StatistikyDrill =
  | null
  | { type: "status"; value: string }
  | { type: "month"; year: number; month: number }
  | { type: "repair"; value: string }
  | { type: "device"; value: string };

export type StatistikyDotaz = {
  serviceIds: string[];
  /** Hranice období; null = bez omezení („Vše“). */
  od: Date | null;
  do: Date | null;
  branchId: string | null;
  drill: StatistikyDrill;
  prevOd: Date | null;
  prevDo: Date | null;
};

function cislo(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function cas(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

function kpis(raw: unknown): ServerKpis {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    totalTickets: cislo(o.totalTickets),
    issuedTickets: cislo(o.issuedTickets),
    totalRevenue: cislo(o.totalRevenue),
    totalCosts: cislo(o.totalCosts),
    totalDiscounts: cislo(o.totalDiscounts),
    profit: cislo(o.profit),
    marginPct: cislo(o.marginPct),
    entriesWithoutCost: cislo(o.entriesWithoutCost),
    entriesMissingPurchasePrice: cislo(o.entriesMissingPurchasePrice),
    averageTicketPrice: cislo(o.averageTicketPrice),
    averageTicketDurationDays: cislo(o.averageTicketDurationDays),
  };
}

function pole(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
}

function rozpracovano(raw: unknown): ServerRozpracovano {
  const o = (raw ?? {}) as Record<string, unknown>;
  return { pocet: cislo(o.pocet), nacenenych: cislo(o.nacenenych), prijem: cislo(o.prijem), naklad: cislo(o.naklad) };
}

function marzeRadky(raw: unknown): ServerMarzeRadek[] {
  return pole(raw).map((r) => ({
    key: String(r.key ?? ""),
    name: typeof r.name === "string" ? r.name : undefined,
    count: cislo(r.count),
    revenue: cislo(r.revenue),
    cost: cislo(r.cost),
    margin: cislo(r.margin),
    marginPct: cislo(r.marginPct),
    noCostData: r.noCostData === true,
  }));
}

/**
 * Načte hotové agregace. Vyhodí, když RPC selže nebo vrátí něco jiného než
 * objekt – volající to má odchytit a spočítat čísla postaru.
 */
export async function nactiStatistiky(client: SupabaseClient, dotaz: StatistikyDotaz): Promise<StatistikyPrehled> {
  const drill = dotaz.drill;
  const { data, error } = await client.rpc("statistiky_prehled", {
    p_service_ids: dotaz.serviceIds,
    p_od: dotaz.od ? dotaz.od.toISOString() : null,
    p_do: dotaz.do ? dotaz.do.toISOString() : null,
    p_branch_id: dotaz.branchId,
    p_drill_typ: drill?.type ?? null,
    p_drill_hodnota: drill && drill.type !== "month" ? drill.value : null,
    p_drill_rok: drill?.type === "month" ? drill.year : null,
    p_drill_mesic: drill?.type === "month" ? drill.month : null,
    p_prev_od: dotaz.prevOd ? dotaz.prevOd.toISOString() : null,
    p_prev_do: dotaz.prevDo ? dotaz.prevDo.toISOString() : null,
    // Měsíce se musí řezat v čase uživatele, jinak zakázka z 1. ledna 00:30 spadne do prosince.
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Prague",
  });
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("statistiky_prehled vrátilo neočekávaná data.");
  }
  const o = data as Record<string, unknown>;
  return {
    kpi: kpis(o.kpi),
    kpiPredchozi: kpis(o.kpiPredchozi),
    pocetVObdobi: cislo(o.pocetVObdobi),
    pocetVeVyberu: cislo(o.pocetVeVyberu),
    pocetPredchozi: cislo(o.pocetPredchozi),
    vydanoVObdobi: cislo(o.vydanoVObdobi),
    vydanoVeVyberu: cislo(o.vydanoVeVyberu),
    vydanoPredchozi: cislo(o.vydanoPredchozi),
    rozpracovano: rozpracovano(o.rozpracovano),
    stavy: pole(o.stavy).map((r) => ({ key: String(r.key ?? "unknown"), count: cislo(r.count) })),
    topOpravy: pole(o.topOpravy).map((r) => ({ name: String(r.name ?? ""), count: cislo(r.count) })),
    topZarizeni: pole(o.topZarizeni).map((r) => ({ name: String(r.name ?? ""), count: cislo(r.count) })),
    marzeOpravy: marzeRadky(o.marzeOpravy),
    marzeZarizeni: marzeRadky(o.marzeZarizeni),
    marzePobocky: marzeRadky(o.marzePobocky),
    marzeServisy: marzeRadky(o.marzeServisy),
    mesice: pole(o.mesice).map((r) => ({
      year: cislo(r.year),
      monthIndex: cislo(r.monthIndex),
      count: cislo(r.count),
      revenue: cislo(r.revenue),
      margin: cislo(r.margin),
    })),
    mesicOd: cas(o.mesicOd),
    mesicDo: cas(o.mesicDo),
  };
}

/**
 * Řádek KPI techniků – kdo přijímá, kdo dokončuje, kolik hodin práce si zapsal.
 * `bezicichUseku` je počet stopek, které v období zůstaly bez konce; ty se do
 * `odpracovanoHodin` počítají jen do stropu (viz `lib/usekyPrace.ts`).
 */
export type ServerTechnik = {
  userId: string | null;
  name: string;
  prijato: number;
  dokonceno: number;
  odpracovanoHodin: number;
  bezicichUseku: number;
  hodiny: number;
  trzbaHodin: number;
};

export async function nactiTechnici(
  client: SupabaseClient,
  dotaz: { serviceIds: string[]; od: Date | null; do: Date | null; branchId: string | null },
): Promise<ServerTechnik[]> {
  const { data, error } = await client.rpc("statistiky_technici", {
    p_service_ids: dotaz.serviceIds,
    p_od: dotaz.od ? dotaz.od.toISOString() : null,
    p_do: dotaz.do ? dotaz.do.toISOString() : null,
    p_branch_id: dotaz.branchId,
  });
  if (error) throw error;
  if (!Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map((r) => ({
    userId: typeof r.userId === "string" ? r.userId : null,
    name: String(r.name ?? "—"),
    prijato: Number(r.prijato) || 0,
    dokonceno: Number(r.dokonceno) || 0,
    odpracovanoHodin: Number(r.odpracovanoHodin) || 0,
    bezicichUseku: Number(r.bezicichUseku) || 0,
    hodiny: Number(r.hodiny) || 0,
    trzbaHodin: Number(r.trzbaHodin) || 0,
  }));
}


// ---------------------------------------------------------------------------
// P2: díly, doba opravy, „Kdy lidé chodí“ (statistiky_podrobnosti)
// ---------------------------------------------------------------------------

export type ServerDil = {
  productId: string | null;
  name: string;
  kusu: number;
  zakazek: number;
  /** Nákupní náklad (poslední přijatá objednávka, jinak ruční cena). */
  naklad: number;
  /** Kusů bez nákupní ceny. */
  bezCeny: number;
  /** Ceníková prodejní cena kusů, které mají nákupní i prodejní cenu. */
  prodej: number;
  /** Nákup těch samých kusů – marže dílu = prodej − nakladProMarzi. */
  nakladProMarzi: number;
};

export type ServerDoba = { name: string; pocet: number; prumer: number; median: number };

export type ServerBunkaHodin = {
  udalost: "prijem" | "vydej";
  /** Způsob převzetí / předání; null = neuvedeno. */
  zpusob: string | null;
  /** 0 = pondělí. */
  den: number;
  hodina: number;
  pocet: number;
};

export type StatistikyPodrobnosti = {
  dily: ServerDil[];
  dilySouhrn: { kusu: number; druhu: number; naklad: number; bezCeny: number; prodej: number; nakladProMarzi: number };
  doba: { pocet: number; prumer: number; median: number };
  dobaOpravy: ServerDoba[];
  dobaZarizeni: ServerDoba[];
  hodiny: ServerBunkaHodin[];
};

function doby(raw: unknown): ServerDoba[] {
  return pole(raw).map((r) => ({ name: String(r.name ?? ""), pocet: cislo(r.pocet), prumer: cislo(r.prumer), median: cislo(r.median) }));
}

export async function nactiPodrobnosti(client: SupabaseClient, dotaz: StatistikyDotaz): Promise<StatistikyPodrobnosti> {
  const drill = dotaz.drill;
  const { data, error } = await client.rpc("statistiky_podrobnosti", {
    p_service_ids: dotaz.serviceIds,
    p_od: dotaz.od ? dotaz.od.toISOString() : null,
    p_do: dotaz.do ? dotaz.do.toISOString() : null,
    p_branch_id: dotaz.branchId,
    p_drill_typ: drill?.type ?? null,
    p_drill_hodnota: drill && drill.type !== "month" ? drill.value : null,
    p_drill_rok: drill?.type === "month" ? drill.year : null,
    p_drill_mesic: drill?.type === "month" ? drill.month : null,
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Prague",
  });
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("statistiky_podrobnosti vrátilo neočekávaná data.");
  const o = data as Record<string, unknown>;
  const s = (o.dilySouhrn ?? {}) as Record<string, unknown>;
  const d = (o.doba ?? {}) as Record<string, unknown>;
  return {
    dily: pole(o.dily).map((r) => ({
      productId: typeof r.productId === "string" ? r.productId : null,
      name: String(r.name ?? "—"),
      kusu: cislo(r.kusu),
      zakazek: cislo(r.zakazek),
      naklad: cislo(r.naklad),
      bezCeny: cislo(r.bezCeny),
      prodej: cislo(r.prodej),
      nakladProMarzi: cislo(r.nakladProMarzi),
    })),
    dilySouhrn: {
      kusu: cislo(s.kusu),
      druhu: cislo(s.druhu),
      naklad: cislo(s.naklad),
      bezCeny: cislo(s.bezCeny),
      prodej: cislo(s.prodej),
      nakladProMarzi: cislo(s.nakladProMarzi),
    },
    doba: { pocet: cislo(d.pocet), prumer: cislo(d.prumer), median: cislo(d.median) },
    dobaOpravy: doby(o.dobaOpravy),
    dobaZarizeni: doby(o.dobaZarizeni),
    hodiny: pole(o.hodiny).map((r) => ({
      udalost: r.udalost === "vydej" ? "vydej" : "prijem",
      zpusob: typeof r.zpusob === "string" && r.zpusob.trim() ? r.zpusob : null,
      den: cislo(r.den),
      hodina: cislo(r.hodina),
      pocet: cislo(r.pocet),
    })),
  };
}

// ---------------------------------------------------------------------------
// P2: Členové (statistiky_clenove) – Přijal/Dokončil/Odpracováno = Tým
// ---------------------------------------------------------------------------

export type ClenPredchozi = {
  prijato: number;
  dokonceno: number;
  opraveno: number;
  trzba: number;
  naklad: number;
  zisk: number;
  dobaMedian: number | null;
  reklamace: number;
};

export type ServerClen = {
  /** userId, „bez“ (portál, automat) nebo „jmeno:…“ (hodinová práce bez účtu). */
  klic: string;
  userId: string | null;
  name: string;
  prijato: number;
  dokonceno: number;
  opraveno: number;
  odpracovanoHodin: number;
  hodiny: number;
  trzbaHodin: number;
  trzba: number;
  naklad: number;
  zisk: number;
  dobaPrumer: number | null;
  dobaMedian: number | null;
  reklamace: number;
  predchozi: ClenPredchozi | null;
};

function cisloNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function nactiCleny(
  client: SupabaseClient,
  dotaz: { serviceIds: string[]; od: Date | null; do: Date | null; branchId: string | null; prevOd: Date | null; prevDo: Date | null },
): Promise<ServerClen[]> {
  const { data, error } = await client.rpc("statistiky_clenove", {
    p_service_ids: dotaz.serviceIds,
    p_od: dotaz.od ? dotaz.od.toISOString() : null,
    p_do: dotaz.do ? dotaz.do.toISOString() : null,
    p_branch_id: dotaz.branchId,
    p_prev_od: dotaz.prevOd ? dotaz.prevOd.toISOString() : null,
    p_prev_do: dotaz.prevDo ? dotaz.prevDo.toISOString() : null,
  });
  if (error) throw error;
  if (!Array.isArray(data)) return [];
  return (data as Array<Record<string, unknown>>).map((r) => {
    const p = r.predchozi && typeof r.predchozi === "object" ? (r.predchozi as Record<string, unknown>) : null;
    return {
      klic: String(r.klic ?? r.userId ?? r.name ?? ""),
      userId: typeof r.userId === "string" ? r.userId : null,
      name: String(r.name ?? "—"),
      prijato: cislo(r.prijato),
      dokonceno: cislo(r.dokonceno),
      opraveno: cislo(r.opraveno),
      odpracovanoHodin: cislo(r.odpracovanoHodin),
      hodiny: cislo(r.hodiny),
      trzbaHodin: cislo(r.trzbaHodin),
      trzba: cislo(r.trzba),
      naklad: cislo(r.naklad),
      zisk: cislo(r.zisk),
      dobaPrumer: cisloNull(r.dobaPrumer),
      dobaMedian: cisloNull(r.dobaMedian),
      reklamace: cislo(r.reklamace),
      predchozi: p
        ? {
            prijato: cislo(p.prijato),
            dokonceno: cislo(p.dokonceno),
            opraveno: cislo(p.opraveno),
            trzba: cislo(p.trzba),
            naklad: cislo(p.naklad),
            zisk: cislo(p.zisk),
            dobaMedian: cisloNull(p.dobaMedian),
            reklamace: cislo(p.reklamace),
          }
        : null,
    };
  });
}
