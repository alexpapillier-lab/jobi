/**
 * Obsah e-mailového reportu statistik – stejná čísla a stejná struktura
 * jako stránka Statistiky.
 *
 * Edge funkce `statistics-report-send` načte surová data z týchž databázových
 * funkcí jako stránka (statistiky_prehled, statistiky_podrobnosti,
 * statistiky_clenove) a předá je sem. Tady se:
 *   - přepočítá DPH stejným kódem jako na stránce (`statistikyDph.ts`):
 *     neplátce beze změny, plátce bez DPH s popiskem, zisk vždy ze základu;
 *   - sestaví „Co se změnilo“ stejným kódem jako na stránce
 *     (`statistikyPostrehy.ts`);
 *   - vykreslí HTML e-mail (tabulky, inline styly, žádný JS) a textová verze.
 *
 * PDF příloha (`statistics-report-send/pdf.ts`) kreslí z téhož `ReportData`.
 *
 * Čisté funkce bez Deno API, aby šly testovat ve vitestu
 * (`src/lib/statistikyEmail.test.ts`).
 */
import {
  BEZ_PREPOCTU,
  marzeDiluProcenta,
  prepocetDph,
  upravClenaDph,
  upravDilDph,
  upravKpiDph,
  upravMesicDph,
  upravRadekDph,
  upravRozpracovanoDph,
  vetaODph,
  type DphServisu,
  type Prepocet,
} from "./statistikyDph.ts";
import { sestavPostrehy, type Postreh, type RadekPostrehu } from "./statistikyPostrehy.ts";
import { escapeHtml, LOGO_URL, WEB_APLIKACE } from "./jobiMail.ts";
import { zakazkySlovy, type FrekvenceReportu, type HodnotnyZakaznik, type ObdobiReportu, type PravidelnyZakaznik } from "./statistikyReport.ts";

// ---------------------------------------------------------------------------
// Vstup – surová data z databázových funkcí
// ---------------------------------------------------------------------------

/** `kpi` z `statistiky_prehled` (pole jako `Kpis` stránky). */
export type KpiSurove = {
  totalTickets: number;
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

export type DilSurovy = { productId: string | null; name: string; kusu: number; zakazek: number; naklad: number; bezCeny: number; prodej: number; nakladProMarzi: number };
export type DobaSurova = { name: string; pocet: number; prumer: number; median: number };

export type ClenSurovy = {
  klic: string;
  name: string;
  prijato: number;
  dokonceno: number;
  trzba: number;
  naklad: number;
  zisk: number;
  trzbaHodin: number;
  dobaMedian: number | null;
  reklamace: number;
  predchozi: { prijato: number; dokonceno: number; trzba: number; naklad: number; zisk: number; dobaMedian: number | null; reklamace: number } | null;
};

export type OtevrenaZakazka = { code: string | null; status: string | null; created_at: string; status_changed_at: string | null };
export type StavServisu = { key: string; label: string; bg: string | null; is_final: boolean };

export type VstupReportu = {
  obdobi: Pick<ObdobiReportu, "frekvence" | "nazev" | "predchoziNazev" | "klic" | "od" | "do" | "predchoziOd">;
  /** „31. 8. – 6. 9. 2026“ */
  rozsah: string;
  serviceId: string;
  servis: { nazev: string; ico: string; email: string; telefon: string };
  vygenerovano: string;
  dph: DphServisu | null;
  kpi: KpiSurove;
  kpiPredchozi: KpiSurove;
  reklamace: { ted: number; pred: number };
  rozpracovano: { pocet: number; nacenenych: number; prijem: number };
  otevrene: OtevrenaZakazka[];
  stavy: StavServisu[];
  marzeOpravy: RadekPostrehu[];
  marzeOpravyPred: RadekPostrehu[];
  marzeZarizeni: RadekPostrehu[];
  marzeZarizeniPred: RadekPostrehu[];
  marzePobocky: RadekPostrehu[];
  marzePobockyPred: RadekPostrehu[];
  /** Měsíce pro graf (posledních 6), surově z `statistiky_prehled.mesice`. */
  mesice: { rok: number; mesic: number; revenue: number; margin: number; count: number }[];
  dily: DilSurovy[];
  dilySouhrn: { kusu: number; druhu: number; naklad: number; bezCeny: number; prodej: number; nakladProMarzi: number };
  doba: { pocet: number; prumer: number; median: number };
  dobaOpravy: DobaSurova[];
  clenove: ClenSurovy[];
  hodnotni: HodnotnyZakaznik[];
  pravidelni: PravidelnyZakaznik[];
  /** Čas sestavení – pro „déle než 7 dní ve stavu“. */
  ted: Date;
};

// ---------------------------------------------------------------------------
// Výstup – co se kreslí do e-mailu i PDF
// ---------------------------------------------------------------------------

export type KpiReportu = {
  obrat: number;
  zisk: number;
  marzePct: number;
  naklady: number;
  slevy: number;
  prumernaCena: number;
  pocet: number;
  vydano: number;
  prumernaDobaDny: number;
  bezNakladu: number;
  bezNakupniCeny: number;
};

export type RadekZebricku = { nazev: string; pocet: number; obrat: number; zisk: number; marzePct: number; bezNakladu: boolean; pocetPred: number | null };

export type ReportData = {
  frekvence: FrekvenceReportu;
  nazevObdobi: string;
  rozsah: string;
  predchoziNazev: string;
  /** „oproti říjnu“ / „oproti předchozímu týdnu“ */
  porovnani: string;
  servis: { nazev: string; ico: string; email: string; telefon: string };
  vygenerovano: string;
  /** Odkaz do aplikace na Statistiky za stejné období. */
  odkaz: string;
  dph: { platce: boolean; stitek: string | null; veta: string };
  kpi: KpiReportu;
  kpiPredchozi: KpiReportu;
  reklamace: { ted: number; pred: number };
  postrehy: Postreh[];
  rozpracovano: {
    pocet: number;
    nacenenych: number;
    prijem: number;
    /** Ve stavu déle než STARE_DNY. */
    stare: number;
    stavy: { nazev: string; barva: string | null; pocet: number; stare: number }[];
    /** Nejdéle stojící zakázky (kód, stav, dní ve stavu). */
    nejstarsi: { kod: string; stav: string; dni: number }[];
  };
  mesice: { popisek: string; obrat: number; zisk: number; pocet: number }[];
  opravy: RadekZebricku[];
  zarizeni: RadekZebricku[];
  ztraty: { nizkaMarze: { nazev: string; marzePct: number }[]; slevy: number; podilSlev: number; bezNakladu: number; bezNakupniCeny: number };
  dily: {
    kusu: number;
    druhu: number;
    naklad: number;
    bezCeny: number;
    marze: number | null;
    marzePct: number | null;
    top: { nazev: string; kusu: number; naklad: number; marze: number | null; marzePct: number | null }[];
  };
  doba: { pocet: number; median: number; prumer: number; nejdelsi: { nazev: string; median: number; pocet: number }[] };
  clenove: { jmeno: string; prijato: number; dokonceno: number; trzba: number; zisk: number; dobaMedian: number | null; reklamace: number }[];
  clenoveSoucet: { trzba: number; zisk: number };
  pobocky: { nazev: string; pocet: number; obrat: number; marze: number; marzePct: number }[];
  hodnotni: HodnotnyZakaznik[];
  pravidelni: PravidelnyZakaznik[];
};

/** Stejný práh jako karta Rozpracované zakázky na stránce. */
export const STARE_DNY = 7;
/** Stejný práh jako karta „Kde se ztrácí marže“. */
export const NIZKA_MARZE = 50;
const NA_ZEBRICEK = 5;

const MESICE_2P = ["lednu", "únoru", "březnu", "dubnu", "květnu", "červnu", "červenci", "srpnu", "září", "říjnu", "listopadu", "prosinci"];
const MESICE_KRATCE = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"];

/** „oproti říjnu“ / „oproti předchozímu týdnu“ – jako popisek porovnání na stránce. */
export function popisPorovnaniReportu(frekvence: FrekvenceReportu, predchoziOd: Date, pasmo = "Europe/Prague"): string {
  if (frekvence === "tydne") return "oproti předchozímu týdnu";
  const mesic = Number(new Intl.DateTimeFormat("en-US", { timeZone: pasmo, month: "numeric" }).format(predchoziOd));
  return `oproti ${MESICE_2P[mesic - 1] ?? "předchozímu měsíci"}`;
}

/**
 * Odkaz „Otevřít Statistiky“: aplikace podle `statistiky` nastaví měsíc
 * nebo týden (src/pages/Statistics/odkaz.ts) a podle `servis` přepne servis,
 * pokud v něm uživatel je. Oprávnění se kontrolují v aplikaci jako vždy –
 * odkaz nic neodemyká.
 */
export function odkazNaStatistiky(serviceId: string, klicObdobi: string): string {
  const klic = klicObdobi.replace(/-rozpracovano$/, "");
  const q = new URLSearchParams({ statistiky: klic, servis: serviceId });
  return `${WEB_APLIKACE}?${q.toString()}`;
}

function kpiReportu(k: KpiSurove): KpiReportu {
  return {
    obrat: k.totalRevenue,
    zisk: k.profit,
    marzePct: k.marginPct,
    naklady: k.totalCosts,
    slevy: k.totalDiscounts,
    prumernaCena: k.averageTicketPrice,
    pocet: k.totalTickets,
    vydano: k.issuedTickets,
    prumernaDobaDny: k.averageTicketDurationDays,
    bezNakladu: k.entriesWithoutCost,
    bezNakupniCeny: k.entriesMissingPurchasePrice,
  };
}

function zebricek(radky: RadekPostrehu[], pred: RadekPostrehu[]): RadekZebricku[] {
  const predMapa = new Map(pred.map((r) => [r.key, r]));
  // Výchozí řazení žebříčku na stránce: podle zisku.
  return [...radky]
    .sort((a, b) => b.margin - a.margin || b.count - a.count || a.name.localeCompare(b.name, "cs"))
    .slice(0, NA_ZEBRICEK)
    .map((r) => ({
      nazev: r.name || "—",
      pocet: r.count,
      obrat: r.revenue,
      zisk: r.margin,
      marzePct: r.marginPct,
      bezNakladu: r.noCostData,
      pocetPred: predMapa.get(r.key)?.count ?? (pred.length > 0 ? 0 : null),
    }));
}

/** Zakázky stojící ve stavu – stejné počítání jako karta Rozpracované na stránce. */
export function rozpracovaneStavy(otevrene: OtevrenaZakazka[], stavy: StavServisu[], ted: Date) {
  const podleKlice = new Map(stavy.map((s, i) => [s.key, { s, i }]));
  const mapa = new Map<string, { nazev: string; barva: string | null; pocet: number; stare: number; poradi: number }>();
  const vsechny: { kod: string; stav: string; dni: number }[] = [];
  for (const z of otevrene) {
    const key = z.status || "unknown";
    const info = podleKlice.get(key);
    if (info?.s.is_final) continue;
    const nazev = info?.s.label ?? (key === "received" ? "Přijato" : key === "unknown" ? "Bez stavu" : key);
    const r = mapa.get(key) ?? { nazev, barva: info?.s.bg ?? null, pocet: 0, stare: 0, poradi: info?.i ?? 999 };
    const od = new Date(z.status_changed_at ?? z.created_at).getTime();
    const dni = Number.isFinite(od) ? Math.max(0, (ted.getTime() - od) / 86_400_000) : 0;
    r.pocet += 1;
    if (dni > STARE_DNY) r.stare += 1;
    mapa.set(key, r);
    vsechny.push({ kod: z.code ?? "—", stav: nazev, dni: Math.floor(dni) });
  }
  const serazene = [...mapa.values()].sort((a, b) => a.poradi - b.poradi);
  return {
    stavy: serazene.map(({ nazev, barva, pocet, stare }) => ({ nazev, barva, pocet, stare })),
    stare: serazene.reduce((a, s) => a + s.stare, 0),
    pocet: serazene.reduce((a, s) => a + s.pocet, 0),
    nejstarsi: vsechny.filter((z) => z.dni > STARE_DNY).sort((a, b) => b.dni - a.dni).slice(0, 5),
  };
}

/** Surová data → čísla po přepočtu DPH a sekce reportu. */
export function sestavDataReportu(v: VstupReportu): ReportData {
  // Plátce: jako výchozí zobrazení na stránce – bez DPH.
  const p: Prepocet = prepocetDph(v.dph, "bez");
  const kpiUpr = upravKpiDph(v.kpi, p);
  const kpiPredUpr = upravKpiDph(v.kpiPredchozi, p);
  const r = (rows: RadekPostrehu[]) => rows.map((x) => upravRadekDph(x, p));
  const opravy = r(v.marzeOpravy);
  const opravyPred = r(v.marzeOpravyPred);
  const zarizeni = r(v.marzeZarizeni);
  const zarizeniPred = r(v.marzeZarizeniPred);
  const pobocky = r(v.marzePobocky);
  const pobockyPred = r(v.marzePobockyPred);
  const porovnani = popisPorovnaniReportu(v.obdobi.frekvence, v.obdobi.predchoziOd);

  const postrehy = sestavPostrehy({ porovnani, opravy, opravyPred, pobocky, pobockyPred, kpi: kpiUpr, kpiPred: kpiPredUpr });

  const rozpr = upravRozpracovanoDph(v.rozpracovano, p);
  const stavy = rozpracovaneStavy(v.otevrene, v.stavy, v.ted);

  const nizke = opravy
    .filter((x) => !x.noCostData && x.revenue > 0 && x.marginPct < NIZKA_MARZE)
    .sort((a, b) => a.marginPct - b.marginPct)
    .map((x) => ({ nazev: x.name, marzePct: x.marginPct }));
  const podilSlev = kpiUpr.totalRevenue + kpiUpr.totalDiscounts > 0 ? (kpiUpr.totalDiscounts / (kpiUpr.totalRevenue + kpiUpr.totalDiscounts)) * 100 : 0;

  const souhrnDilu = upravDilDph(v.dilySouhrn, p);
  const clenoveUpr = v.clenove.map((c) => upravClenaDph(c, p));
  const lide = clenoveUpr.filter((c) => c.klic !== "bez");
  const bez = clenoveUpr.filter((c) => c.klic === "bez");
  const clenove = [...lide.sort((a, b) => b.trzba - a.trzba || b.dokonceno - a.dokonceno || a.name.localeCompare(b.name, "cs")), ...bez]
    .filter((c) => c.prijato > 0 || c.dokonceno > 0 || c.trzba !== 0 || c.zisk !== 0)
    .map((c) => ({
      jmeno: c.klic === "bez" ? "Bez přiřazení" : c.name || "—",
      prijato: c.prijato,
      dokonceno: c.dokonceno,
      trzba: c.trzba,
      zisk: c.zisk,
      dobaMedian: c.dobaMedian,
      reklamace: c.reklamace,
    }));

  return {
    frekvence: v.obdobi.frekvence,
    nazevObdobi: v.obdobi.nazev,
    rozsah: v.rozsah,
    predchoziNazev: v.obdobi.predchoziNazev,
    porovnani,
    servis: v.servis,
    vygenerovano: v.vygenerovano,
    odkaz: odkazNaStatistiky(v.serviceId, v.obdobi.klic),
    dph: { platce: p !== BEZ_PREPOCTU, stitek: p.stitek, veta: vetaODph(v.dph, "bez") },
    kpi: kpiReportu(kpiUpr),
    kpiPredchozi: kpiReportu(kpiPredUpr),
    reklamace: v.reklamace,
    postrehy,
    rozpracovano: { ...rozpr, pocet: stavy.pocet || rozpr.pocet, stare: stavy.stare, stavy: stavy.stavy, nejstarsi: stavy.nejstarsi },
    mesice: v.mesice
      .map((m) => upravMesicDph(m, p))
      .sort((a, b) => a.rok - b.rok || a.mesic - b.mesic)
      .slice(-6)
      .map((m) => ({ popisek: `${MESICE_KRATCE[m.mesic] ?? m.mesic + 1} ${String(m.rok).slice(2)}`, obrat: m.revenue, zisk: m.margin, pocet: m.count })),
    opravy: zebricek(opravy, opravyPred),
    zarizeni: zebricek(zarizeni, zarizeniPred),
    ztraty: { nizkaMarze: nizke, slevy: kpiUpr.totalDiscounts, podilSlev, bezNakladu: kpiUpr.entriesWithoutCost, bezNakupniCeny: kpiUpr.entriesMissingPurchasePrice },
    dily: {
      kusu: v.dilySouhrn.kusu,
      druhu: v.dilySouhrn.druhu,
      naklad: v.dilySouhrn.naklad,
      bezCeny: v.dilySouhrn.bezCeny,
      marze: souhrnDilu.prodej > 0 ? souhrnDilu.marze : null,
      marzePct: marzeDiluProcenta(souhrnDilu, p),
      top: v.dily.slice(0, NA_ZEBRICEK).map((d) => {
        const u = upravDilDph(d, p);
        const pct = marzeDiluProcenta(u, p);
        return { nazev: d.name, kusu: d.kusu, naklad: d.naklad, marze: pct === null ? null : u.marze, marzePct: pct };
      }),
    },
    doba: {
      pocet: v.doba.pocet,
      median: v.doba.median,
      prumer: v.doba.prumer,
      nejdelsi: [...v.dobaOpravy].filter((d) => d.pocet > 0).sort((a, b) => b.median - a.median).slice(0, 3).map((d) => ({ nazev: d.name, median: d.median, pocet: d.pocet })),
    },
    clenove,
    clenoveSoucet: { trzba: clenove.reduce((a, c) => a + c.trzba, 0), zisk: clenove.reduce((a, c) => a + c.zisk, 0) },
    pobocky: pobocky.map((b) => ({ nazev: b.name, pocet: b.count, obrat: b.revenue, marze: b.margin, marzePct: b.marginPct })),
    hodnotni: v.hodnotni.map((h) => ({ ...h, obrat: h.obrat * p.trzby })),
    pravidelni: v.pravidelni.map((h) => ({ ...h, obrat: h.obrat * p.trzby })),
  };
}

// ---------------------------------------------------------------------------
// Formát čísel (stejný jako na stránce)
// ---------------------------------------------------------------------------

export function kc(n: number): string {
  const v = Number.isFinite(n) ? Math.round(n) : 0;
  return `${new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(v)}\u00a0Kč`;
}

export function cele(n: number): string {
  return new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(Number.isFinite(n) ? n : 0);
}

export function pct(n: number, des?: number): string {
  const d = des ?? (Math.abs(n) < 10 ? 1 : 0);
  return `${new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number.isFinite(n) ? n : 0)}\u00a0%`;
}

/** Doba zakázky: „—“, „5 h“, „3,2 dne“ – jako `formatDoba` na stránce. */
export function doba(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(days) || days <= 0) return "—";
  if (days < 1) return `${Math.round(days * 24)}\u00a0h`;
  const n = Number(days.toFixed(1));
  if (!Number.isInteger(n)) return `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00a0dne`;
  if (n === 1) return "1\u00a0den";
  if (n >= 2 && n <= 4) return `${n}\u00a0dny`;
  return `${n}\u00a0dní`;
}

/** „0,4 dne“, „2 dny“ – jako `dny()` na stránce. */
function dnySlovy(x: number): string {
  const n = Number(x.toFixed(1));
  if (!Number.isInteger(n)) return `${n.toLocaleString("cs-CZ", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00a0dne`;
  if (n === 1) return "1\u00a0den";
  if (n >= 2 && n <= 4) return `${n}\u00a0dny`;
  return `${n}\u00a0dní`;
}

export type Zmena = { text: string; dobra: boolean | null };

/**
 * Změna proti minulému období jako na dlaždicích stránky: u peněz v %,
 * u marže v procentních bodech, u počtů v kusech. `invert` = růst je špatně
 * (náklady, reklamace). Null, když není s čím srovnat.
 */
export function zmena(akt: number, pred: number, druh: "procenta" | "body" | "kusy" | "koruny" | "dny", invert = false): Zmena | null {
  if (!Number.isFinite(akt) || !Number.isFinite(pred)) return null;
  const d = akt - pred;
  if (druh === "procenta") {
    // Ze záporného nebo nulového základu procenta nedávají smysl – rozdíl v Kč.
    if (pred <= 0) return akt === 0 && pred === 0 ? null : zmena(akt, pred, "koruny", invert);
    const z = (d / Math.abs(pred)) * 100;
    if (Math.abs(z) < 0.05) return { text: "beze změny", dobra: null };
    return { text: `${z > 0 ? "▲" : "▼"} ${pct(Math.abs(z))}`, dobra: invert ? z < 0 : z > 0 };
  }
  if (Math.abs(d) < (druh === "body" || druh === "dny" ? 0.05 : 0.5)) return { text: "beze změny", dobra: null };
  const hodnota = druh === "dny" ? dnySlovy(Math.abs(d)) : druh === "body" ? `${pct(Math.abs(d)).replace("\u00a0%", "")}\u00a0p.\u00a0b.` : druh === "koruny" ? kc(Math.abs(d)) : cele(Math.abs(d));
  return { text: `${d > 0 ? "▲" : "▼"} ${hodnota}`, dobra: invert ? d < 0 : d > 0 };
}

// ---------------------------------------------------------------------------
// HTML e-mail
// ---------------------------------------------------------------------------

/*
 * Pravidla pro e-mailové klienty:
 *  - rozvržení jen tabulkami, styly inline (Gmail zahazuje třídy u
 *    nepodporovaných pravidel, Outlook neumí flex ani grid);
 *  - jeden sloupec do 600 px – na telefonu se nic nezmenšuje;
 *  - žádné obrázky kromě loga, žádný JS, grafy jen jako HTML pruhy;
 *  - tmavý režim: barvy, které se po automatickém převrácení (Gmail,
 *    Outlook) dají číst, plus `prefers-color-scheme` pro Apple Mail.
 */

const BARVA = {
  pozadi: "#F5F7F9",
  karta: "#FFFFFF",
  text: "#101820",
  tlumena: "#5B6872",
  jemna: "#8A96A0",
  ramecek: "#E1E7EC",
  akcent: "#2EC8FF",
  akcentTmavy: "#00698F",
  pruh: "#2EC8FF",
  pruhZisk: "#00698F",
  pruhPozadi: "#EAF0F4",
  zelena: "#15803D",
  cervena: "#B91C1C",
  varovani: "#B45309",
  varovaniPozadi: "#FEF3C7",
};

const PISMO = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

function barvaZmeny(z: Zmena | null): string {
  if (!z || z.dobra === null) return BARVA.tlumena;
  return z.dobra ? BARVA.zelena : BARVA.cervena;
}

function htmlZmena(z: Zmena | null): string {
  if (!z) return `<span class="tl" style="color:${BARVA.jemna}">bez srovnání</span>`;
  return `<span class="zm" style="color:${barvaZmeny(z)};font-weight:700;white-space:nowrap">${escapeHtml(z.text)}</span>`;
}

function sekce(nadpis: string, podtitul: string | null, obsah: string): string {
  return [
    `<tr><td class="karta" style="padding:20px 24px 4px;background:${BARVA.karta}">`,
    `<h2 class="tx" style="margin:0;font-size:16px;line-height:1.3;font-weight:700;color:${BARVA.text}">${escapeHtml(nadpis)}</h2>`,
    podtitul ? `<p class="tl" style="margin:2px 0 0;font-size:12px;color:${BARVA.tlumena}">${escapeHtml(podtitul)}</p>` : "",
    `</td></tr>`,
    `<tr><td class="karta" style="padding:10px 24px 20px;background:${BARVA.karta};border-bottom:1px solid ${BARVA.ramecek}">${obsah}</td></tr>`,
  ].join("");
}

/** Vodorovný pruh – tabulka s procentní šířkou, funguje i v Outlooku. */
function pruh(podil: number, barva = BARVA.pruh): string {
  const w = Math.max(0, Math.min(100, Math.round(podil * 100)));
  if (w === 0) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="pp" style="height:6px;font-size:0;line-height:0;background:${BARVA.pruhPozadi};border-radius:3px">&nbsp;</td></tr></table>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="${w}%" style="height:6px;font-size:0;line-height:0;background:${barva};border-radius:3px">&nbsp;</td>${w < 100 ? `<td class="pp" style="height:6px;font-size:0;line-height:0;background:${BARVA.pruhPozadi}">&nbsp;</td>` : ""}</tr></table>`;
}

function prazdne(text: string): string {
  return `<p class="tl" style="margin:0;font-size:13px;color:${BARVA.tlumena}">${escapeHtml(text)}</p>`;
}

function dlazdice(nazev: string, stitek: string | null, hodnota: string, z: Zmena | null, pod: string): string {
  return [
    `<td class="dl" width="50%" valign="top" style="padding:12px 14px;background:${BARVA.pozadi};border:4px solid ${BARVA.karta};border-radius:12px">`,
    `<div class="tl" style="font-size:12px;color:${BARVA.tlumena};font-weight:600">${escapeHtml(nazev)}${stitek ? ` <span style="font-weight:400">· ${escapeHtml(stitek)}</span>` : ""}</div>`,
    `<div class="tx" style="font-size:22px;line-height:1.25;font-weight:800;color:${BARVA.text};margin-top:4px;white-space:nowrap">${escapeHtml(hodnota)}</div>`,
    `<div style="font-size:12px;margin-top:4px">${htmlZmena(z)}</div>`,
    `<div class="tl" style="font-size:11px;color:${BARVA.tlumena};margin-top:2px">${escapeHtml(pod)}</div>`,
    `</td>`,
  ].join("");
}

function radekTabulky(bunky: string[], zarovnani: ("l" | "r")[], prvni = false, zalomit = false): string {
  return `<tr>${bunky
    .map((b, i) => `<td class="tx ra"${zalomit && i === 0 ? ' width="50%"' : ""} style="padding:7px 0 7px ${i === 0 ? 0 : 10}px;${prvni ? "" : `border-top:1px solid ${BARVA.ramecek};`}font-size:13px;color:${BARVA.text};text-align:${zarovnani[i] === "r" ? "right" : "left"};${i === 0 || zalomit ? "" : "white-space:nowrap;"}vertical-align:top">${b}</td>`)
    .join("")}</tr>`;
}

function hlavickaTabulky(nazvy: string[], zarovnani: ("l" | "r")[]): string {
  return `<tr>${nazvy
    .map((n, i) => `<td class="tl" style="padding:0 0 6px ${i === 0 ? 0 : 10}px;font-size:11px;font-weight:600;color:${BARVA.tlumena};text-align:${zarovnani[i] === "r" ? "right" : "left"};white-space:nowrap">${escapeHtml(n)}</td>`)
    .join("")}</tr>`;
}

function tabulka(nazvy: string[], zarovnani: ("l" | "r")[], radky: string[][], zalomit = false): string {
  const hlava = nazvy.some((n) => n) ? hlavickaTabulky(nazvy, zarovnani) : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${hlava}${radky.map((r, i) => radekTabulky(r, zarovnani, i === 0, zalomit)).join("")}</table>`;
}

function tlumene(s: string): string {
  return `<div class="tl" style="font-size:11px;color:${BARVA.tlumena};font-weight:400">${s}</div>`;
}

function htmlZebricek(radky: RadekZebricku[], porovnani: string): string {
  if (radky.length === 0) return prazdne("V období se nic nevydalo.");
  const max = Math.max(1, ...radky.map((r) => r.pocet));
  return tabulka(
    ["", "Kusů", "Zisk"],
    ["l", "r", "r"],
    radky.map((r) => {
      const z = r.pocetPred === null ? null : zmena(r.pocet, r.pocetPred, "kusy");
      return [
        `<b>${escapeHtml(r.nazev)}</b>${pruh(r.pocet / max)}`,
        `<b>${escapeHtml(cele(r.pocet))}×</b>${z && z.dobra !== null ? tlumene(`<span style="color:${barvaZmeny(z)}">${escapeHtml(z.text)}</span>`) : ""}`,
        r.bezNakladu
          ? `${escapeHtml(kc(r.zisk))}${tlumene("bez nákladů")}`
          : `${escapeHtml(kc(r.zisk))}${tlumene(escapeHtml(pct(r.marzePct, 0)))}`,
      ];
    }),
  ) + `<p class="tl" style="margin:8px 0 0;font-size:11px;color:${BARVA.jemna}">Seřazeno podle zisku, změna kusů ${escapeHtml(porovnani)}.</p>`;
}

const STYL_TMAVY = `
:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme: dark){
  .bg{background:#0B1116!important}
  .karta{background:#151D24!important;border-color:#26323C!important}
  .dl{background:#1C262E!important;border-color:#151D24!important}
  .tx,h1.tx,h2.tx{color:#EEF2F5!important}
  .tl{color:#A3B0BA!important}
  .pp{background:#26323C!important}
  .ra{border-color:#26323C!important}
  .var{background:#3A2A0A!important;color:#FCD34D!important}
  .btn{background:#2EC8FF!important}
  .btn a{color:#101820!important}
}
@media only screen and (max-width:480px){
  .pad{padding-left:16px!important;padding-right:16px!important}
  .dl div.tx{font-size:19px!important}
}
`;

export function emailReportu(d: ReportData, o: { zkusebni: boolean }): { predmet: string; html: string; text: string } {
  const druh = d.frekvence === "tydne" ? "Týdenní" : "Měsíční";
  const predmet = `${o.zkusebni ? "[Zkušební] " : ""}${druh} report ${d.nazevObdobi} – ${d.servis.nazev}`;
  const k = d.kpi;
  const kp = d.kpiPredchozi;
  const st = d.dph.stitek;

  const kpi = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate">`,
    `<tr>`,
    dlazdice("Tržby", st, kc(k.obrat), zmena(k.obrat, kp.obrat, "procenta"), `z ${cele(k.vydano)} vydaných`),
    dlazdice("Zisk", d.dph.platce ? "bez DPH" : null, kc(k.zisk), zmena(k.zisk, kp.zisk, kp.zisk <= 0 ? "koruny" : "procenta"), "tržby − náklady − slevy"),
    `</tr><tr>`,
    dlazdice("Marže", null, pct(k.marzePct), zmena(k.marzePct, kp.marzePct, "body"), d.dph.platce ? "zisk z tržeb bez DPH" : "zisk z tržeb"),
    dlazdice("Přijato zakázek", null, cele(k.pocet), zmena(k.pocet, kp.pocet, "procenta"), `vydáno ${cele(k.vydano)}`),
    `</tr></table>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">`,
    ...[
      ["Průměrná zakázka", null, kc(k.prumernaCena), zmena(k.prumernaCena, kp.prumernaCena, "procenta")],
      ["Náklady", "opravy a díly", kc(k.naklady), zmena(k.naklady, kp.naklady, "procenta", true)],
      ["Reklamace", "přijaté v období", cele(d.reklamace.ted), zmena(d.reklamace.ted, d.reklamace.pred, "kusy", true)],
      ["Průměrná doba", "od přijetí po vydání", doba(k.prumernaDobaDny), k.prumernaDobaDny > 0 && kp.prumernaDobaDny > 0 ? zmena(k.prumernaDobaDny, kp.prumernaDobaDny, "dny", true) : null],
    ].map(([n, pod, v, z], i) =>
      radekTabulky(
        [`${escapeHtml(n as string)}${pod ? tlumene(escapeHtml(pod as string)) : ""}`, `<b>${escapeHtml(v as string)}</b><div style="font-size:11px">${htmlZmena(z as Zmena | null)}</div>`],
        ["l", "r"],
        i === 0,
      )),
    `</table>`,
    `<p class="tl" style="margin:10px 0 0;font-size:11px;color:${BARVA.jemna}">Změny ${escapeHtml(d.porovnani)} (${escapeHtml(d.predchoziNazev)}).</p>`,
  ].join("");

  const postrehy = d.postrehy.length === 0
    ? prazdne("Žádná výrazná změna.")
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${d.postrehy
        .map((p) => {
          const ikona = p.typ === "up" ? "▲" : p.typ === "down" ? "▼" : "!";
          const barva = p.typ === "up" ? BARVA.zelena : p.typ === "down" ? BARVA.cervena : BARVA.varovani;
          return `<tr><td width="22" valign="top" style="padding:6px 0;font-size:13px;font-weight:700;color:${barva}">${ikona}</td><td class="tx" style="padding:6px 0;font-size:13px;line-height:1.45;color:${BARVA.text}"><b>${escapeHtml(p.nadpis)}</b> – ${escapeHtml(p.text)}</td></tr>`;
        })
        .join("")}</table>`;

  const r = d.rozpracovano;
  const maxStav = Math.max(1, ...r.stavy.map((s) => s.pocet));
  const rozpracovane = r.pocet === 0
    ? prazdne("Žádná rozpracovaná zakázka – všechno je vydané.")
    : [
        tabulka(
          ["Stav", "Zakázek"],
          ["l", "r"],
          r.stavy.map((s) => [
            `${escapeHtml(s.nazev)}${s.stare > 0 ? ` <span class="var" style="display:inline-block;padding:1px 6px;border-radius:6px;background:${BARVA.varovaniPozadi};color:${BARVA.varovani};font-size:11px;font-weight:600">${escapeHtml(cele(s.stare))} déle než ${STARE_DNY} dní</span>` : ""}${pruh(s.pocet / maxStav, s.barva && /^#[0-9a-f]{6}$/i.test(s.barva) ? s.barva : BARVA.pruh)}`,
            `<b>${escapeHtml(cele(s.pocet))}</b>`,
          ]),
        ),
        r.nejstarsi.length > 0
          ? `<p class="tl" style="margin:10px 0 0;font-size:12px;color:${BARVA.tlumena}">Nejdéle stojí: ${r.nejstarsi.map((z) => `<b class="tx" style="color:${BARVA.text}">${escapeHtml(z.kod)}</b> (${escapeHtml(z.stav)}, ${escapeHtml(cele(z.dni))} dní)`).join(", ")}</p>`
          : "",
      ].join("");

  const maxMesic = Math.max(1, ...d.mesice.map((m) => m.obrat));
  const trend = d.mesice.length === 0
    ? ""
    : sekce(
        "Tržby a zisk po měsících",
        `${st ? `tržby ${st} · ` : ""}světlý pruh tržby, tmavý zisk`,
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${d.mesice
          .map(
            (m) =>
              `<tr><td class="tl" width="52" style="padding:5px 0;font-size:12px;color:${BARVA.tlumena};white-space:nowrap">${escapeHtml(m.popisek)}</td><td width="60%" style="padding:5px 10px">${pruh(m.obrat / maxMesic)}<div style="height:3px;font-size:0;line-height:0">&nbsp;</div>${pruh(Math.max(0, m.zisk) / maxMesic, BARVA.pruhZisk)}</td><td class="tx" style="padding:5px 0;font-size:12px;color:${BARVA.text};text-align:right;white-space:nowrap"><b>${escapeHtml(kc(m.obrat))}</b><br><span class="tl" style="color:${BARVA.tlumena}">${escapeHtml(kc(m.zisk))}</span></td></tr>`,
          )
          .join("")}</table>`,
      );

  const z = d.ztraty;
  const ztraty = tabulka(
    ["", ""],
    ["l", "r"],
    [
      [`Opravy s marží pod ${NIZKA_MARZE} %`, z.nizkaMarze.length === 0 ? "<b>žádné</b>" : `<b>${z.nizkaMarze.slice(0, 2).map((x) => `${escapeHtml(x.nazev)} ${escapeHtml(pct(x.marzePct, 0))}`).join(", ")}${z.nizkaMarze.length > 2 ? ` a ${z.nizkaMarze.length - 2} další` : ""}</b>`],
      ["Slevy", `<b>${escapeHtml(kc(z.slevy))}</b>${z.podilSlev >= 0.5 ? tlumene(`${escapeHtml(pct(z.podilSlev))} z ceny`) : ""}`],
      ["Opravy bez nákladů", z.bezNakladu > 0 ? `<b style="color:${BARVA.cervena}">${escapeHtml(cele(z.bezNakladu))}</b>${tlumene("doplnit v ceníku")}` : "<b>žádné</b>"],
      ["Díly bez nákupní ceny", z.bezNakupniCeny > 0 ? `<b style="color:${BARVA.varovani}">${escapeHtml(cele(z.bezNakupniCeny))}</b>${tlumene("doplnit ve skladu")}` : "<b>žádné</b>"],
    ],
    true,
  );

  const dl = d.dily;
  const dily = dl.kusu === 0
    ? prazdne("V období se na vydaných zakázkách nepoužil žádný díl ze skladu.")
    : [
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:10px"><tr>`,
        `<td width="33%" valign="top"><div class="tl" style="font-size:11px;color:${BARVA.tlumena}">Použito</div><div class="tx" style="font-size:16px;font-weight:700;color:${BARVA.text}">${escapeHtml(cele(dl.kusu))}&nbsp;ks</div></td>`,
        `<td width="33%" valign="top"><div class="tl" style="font-size:11px;color:${BARVA.tlumena}">Nákup dílů</div><div class="tx" style="font-size:16px;font-weight:700;color:${BARVA.text}">${escapeHtml(kc(dl.naklad))}</div></td>`,
        `<td width="34%" valign="top"><div class="tl" style="font-size:11px;color:${BARVA.tlumena}">Marže na dílech</div><div class="tx" style="font-size:16px;font-weight:700;color:${BARVA.text}">${dl.marze === null ? "—" : escapeHtml(kc(dl.marze))}</div></td>`,
        `</tr></table>`,
        tabulka(
          ["Díl", "Kusů", "Marže"],
          ["l", "r", "r"],
          dl.top.map((x) => [escapeHtml(x.nazev), `<b>${escapeHtml(cele(x.kusu))}</b>`, x.marze === null ? "—" : `${escapeHtml(kc(x.marze))}${tlumene(escapeHtml(pct(x.marzePct ?? 0, 0)))}`]),
        ),
        dl.bezCeny > 0 ? `<p class="tl" style="margin:8px 0 0;font-size:11px;color:${BARVA.jemna}">${escapeHtml(cele(dl.bezCeny))} ks bez nákupní ceny – počítají se jako 0 Kč.</p>` : "",
      ].join("");

  const dobaHtml = d.doba.pocet === 0
    ? prazdne("V období se nevydala žádná zakázka.")
    : [
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:6px"><tr>`,
        `<td width="50%" valign="top"><div class="tl" style="font-size:11px;color:${BARVA.tlumena}">Medián</div><div class="tx" style="font-size:20px;font-weight:800;color:${BARVA.text}">${escapeHtml(doba(d.doba.median))}</div></td>`,
        `<td width="50%" valign="top"><div class="tl" style="font-size:11px;color:${BARVA.tlumena}">Průměr</div><div class="tx" style="font-size:20px;font-weight:800;color:${BARVA.text}">${escapeHtml(doba(d.doba.prumer))}</div></td>`,
        `</tr></table>`,
        d.doba.nejdelsi.length > 0
          ? `<p class="tl" style="margin:6px 0 0;font-size:12px;color:${BARVA.tlumena}">Nejdéle trvá: ${d.doba.nejdelsi.map((x) => `<b class="tx" style="color:${BARVA.text}">${escapeHtml(x.nazev)}</b> ${escapeHtml(doba(x.median))}`).join(", ")}</p>`
          : "",
        `<p class="tl" style="margin:6px 0 0;font-size:11px;color:${BARVA.jemna}">Z ${escapeHtml(cele(d.doba.pocet))} vydaných zakázek, od přijetí po vydání.</p>`,
      ].join("");

  const clenove = d.clenove.length === 0
    ? prazdne("V období nikdo nepřijal ani nedokončil zakázku.")
    : tabulka(
        ["", "Dokončil", `Tržby${st ? ` ${st}` : ""}`, "Zisk"],
        ["l", "r", "r", "r"],
        [
          ...d.clenove.map((c) => [
            `<b>${escapeHtml(c.jmeno)}</b>${tlumene(`přijal ${escapeHtml(cele(c.prijato))}${c.dobaMedian ? ` · medián ${escapeHtml(doba(c.dobaMedian))}` : ""}${c.reklamace > 0 ? ` · reklamace ${escapeHtml(cele(c.reklamace))}` : ""}`)}`,
            escapeHtml(cele(c.dokonceno)),
            escapeHtml(kc(c.trzba)),
            escapeHtml(kc(c.zisk)),
          ]),
          [`<span class="tl" style="color:${BARVA.tlumena}">Celkem</span>`, "", `<b>${escapeHtml(kc(d.clenoveSoucet.trzba))}</b>`, `<b>${escapeHtml(kc(d.clenoveSoucet.zisk))}</b>`],
        ],
      );

  const pobocky = d.pobocky.length > 1
    ? sekce(
        "Pobočky vedle sebe",
        null,
        tabulka(
          ["", "Tržby", "Marže"],
          ["l", "r", "r"],
          [...d.pobocky].sort((a, b) => b.obrat - a.obrat).map((b) => [`<b>${escapeHtml(b.nazev)}</b>${tlumene(escapeHtml(zakazkySlovy(b.pocet)))}`, escapeHtml(kc(b.obrat)), escapeHtml(pct(b.marzePct, 0))]),
        ),
      )
    : "";

  const tlacitko = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0"><tr><td class="btn" style="background:${BARVA.akcent};border-radius:10px"><a href="${escapeHtml(d.odkaz)}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:700;color:${BARVA.text};text-decoration:none">Otevřít Statistiky</a></td></tr></table>`;

  const html = [
    `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(predmet)}</title><style>${STYL_TMAVY}</style></head>`,
    `<body class="bg" style="margin:0;padding:0;background:${BARVA.pozadi};font-family:${PISMO};-webkit-text-size-adjust:100%">`,
    `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(`Tržby ${kc(k.obrat)}, zisk ${kc(k.zisk)}, přijato ${zakazkySlovy(k.pocet)}.`)}</div>`,
    `<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" style="background:${BARVA.pozadi}"><tr><td align="center" style="padding:24px 8px">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;border-radius:16px;overflow:hidden;border:1px solid ${BARVA.ramecek}">`,
    // Hlavička
    `<tr><td class="karta pad" style="padding:24px 24px 16px;background:${BARVA.karta};border-bottom:1px solid ${BARVA.ramecek}">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>`,
    `<td style="vertical-align:middle"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td><img src="${LOGO_URL}" alt="" width="28" height="28" style="display:block;width:28px;height:28px;border:0"></td><td class="tx" style="padding-left:8px;font-size:17px;font-weight:800;color:${BARVA.text}">jobi</td></tr></table></td>`,
    `<td class="tl" style="vertical-align:middle;text-align:right;font-size:12px;color:${BARVA.tlumena}">${escapeHtml(druh)} report</td>`,
    `</tr></table>`,
    `<h1 class="tx" style="margin:16px 0 2px;font-size:24px;line-height:1.25;font-weight:800;color:${BARVA.text}">${escapeHtml(d.nazevObdobi)}</h1>`,
    `<p class="tl" style="margin:0;font-size:13px;color:${BARVA.tlumena}">${escapeHtml(d.servis.nazev)} · ${escapeHtml(d.rozsah)}</p>`,
    o.zkusebni ? `<p class="var" style="margin:12px 0 0;padding:8px 12px;background:${BARVA.varovaniPozadi};border-radius:8px;font-size:12px;color:#92400E">Zkušební odeslání z Nastavení – šlo jen na váš e-mail.</p>` : "",
    d.dph.platce ? `<p class="tl" style="margin:10px 0 0;font-size:12px;color:${BARVA.tlumena}"><b>Částky jsou bez DPH.</b> Zisk a marže jsou vždy ze základu bez DPH.</p>` : "",
    `<div style="margin-top:14px">${tlacitko}</div>`,
    `</td></tr>`,
    // Hlavní čísla
    `<tr><td class="karta pad" style="padding:16px 20px 20px;background:${BARVA.karta};border-bottom:1px solid ${BARVA.ramecek}">${kpi}</td></tr>`,
    sekce(`Co se změnilo ${d.porovnani}`, null, postrehy),
    sekce("Rozpracované zakázky", `${cele(r.pocet)} otevřených${r.nacenenych > 0 ? ` · naceněno ${kc(r.prijem)}${st ? ` ${st}` : ""}` : ""} · bez ohledu na období`, rozpracovane),
    trend,
    pobocky,
    sekce("Kde se ztrácí marže", null, ztraty),
    sekce("Nejvýdělečnější opravy", null, htmlZebricek(d.opravy, d.porovnani)),
    sekce("Nejvýdělečnější zařízení", null, htmlZebricek(d.zarizeni, d.porovnani)),
    sekce("Díly", "na vydaných zakázkách", dily),
    sekce("Doba opravy", null, dobaHtml),
    sekce("Členové týmu", "přijaté a dokončené zakázky, tržby a zisk z vydaných", clenove),
    // Patička karty
    `<tr><td class="karta pad" style="padding:20px 24px;background:${BARVA.karta}">`,
    tlacitko,
    `<p class="tl" style="margin:14px 0 0;font-size:11px;line-height:1.5;color:${BARVA.jemna}">Tržby, zisk a náklady jsou ze zakázek vydaných v období, počet zakázek podle data přijetí. ${escapeHtml(d.dph.veta)} Celý report je v PDF v příloze.</p>`,
    `</td></tr>`,
    `</table>`,
    `<p class="tl" style="margin:16px 0 0;font-size:11px;color:${BARVA.jemna};text-align:center">Odesláno z jobi · report nastavíte v Nastavení → Doplňkové služby → Report statistik</p>`,
    `</td></tr></table></body></html>`,
  ].join("");

  return { predmet, html, text: textReportu(d, predmet) };
}

/** Textová verze e-mailu (klienti bez HTML, náhledy notifikací). */
export function textReportu(d: ReportData, predmet: string): string {
  const k = d.kpi;
  const kp = d.kpiPredchozi;
  const zt = (z: Zmena | null) => (z ? ` (${z.text})` : "");
  const st = d.dph.stitek ? ` ${d.dph.stitek}` : "";
  const radky = [
    predmet,
    `${d.rozsah}`,
    d.dph.platce ? "Částky jsou bez DPH. Zisk a marže jsou vždy ze základu bez DPH." : "",
    "",
    `Tržby${st}: ${kc(k.obrat)}${zt(zmena(k.obrat, kp.obrat, "procenta"))}`,
    `Zisk: ${kc(k.zisk)}${zt(zmena(k.zisk, kp.zisk, kp.zisk <= 0 ? "koruny" : "procenta"))}`,
    `Marže: ${pct(k.marzePct)}${zt(zmena(k.marzePct, kp.marzePct, "body"))}`,
    `Přijato zakázek: ${cele(k.pocet)}${zt(zmena(k.pocet, kp.pocet, "procenta"))}, vydáno ${cele(k.vydano)}`,
    `Reklamace: ${cele(d.reklamace.ted)}${zt(zmena(d.reklamace.ted, d.reklamace.pred, "kusy", true))}`,
    `Změny ${d.porovnani}.`,
    "",
    `Co se změnilo:`,
    ...(d.postrehy.length ? d.postrehy.map((p) => `- ${p.nadpis} – ${p.text}`) : ["- žádná výrazná změna"]),
    "",
    `Rozpracováno: ${cele(d.rozpracovano.pocet)}${d.rozpracovano.stare > 0 ? `, z toho ${cele(d.rozpracovano.stare)} déle než ${STARE_DNY} dní` : ""}`,
    `Medián doby opravy: ${doba(d.doba.median)}`,
    "",
    `Otevřít Statistiky: ${d.odkaz}`,
    "",
    "Celý report je v PDF v příloze.",
  ];
  return radky.filter((r, i, a) => !(r === "" && a[i - 1] === "")).join("\n");
}
