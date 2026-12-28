/**
 * Platby servisů majiteli aplikace – jedno pravidlo pro stav platby.
 *
 * Používá ho Owner → Platby servisů, upozornění po přihlášení i e-mailová
 * připomínka (edge funkce platby-pripominka má stejnou logiku v Deno –
 * když se tu něco změní, změnit i tam).
 */
import { datumText } from "../i18n/format";

export type PlatbaServisu = {
  serviceId: string;
  nazev: string;
  aktivniServis: boolean;
  cenaMesicne: number;
  /** 1–28 */
  denPlatby: number;
  /** Servis platí (řádek v platby_nastaveni a zapnutý). */
  aktivni: boolean;
  poznamka: string | null;
  maNastaveni: boolean;
  /** „2026-09“ – měsíc, ke kterému se vztahuje `zaplacenoAt`. */
  obdobi: string;
  zaplacenoAt: string | null;
  zaplacenoCastka: number | null;
  posledniObdobi: string | null;
  /** Variabilní symbol za `obdobi` (RRRRMM + pořadí servisu); null = servis nemá nastavení. */
  vs: string | null;
  /** Kdy servis sám nahlásil „Zaplaceno“ (tlačítko v okně s QR) – k ověření v bance. */
  nahlasenoAt: string | null;
  /** Částka, kterou servis viděl v okně s QR (předplatné + provize). */
  nahlasenoCastka?: number | null;
  /** Provize přičtené k platbě (volba v_platbe u provizí); 0 = žádné. */
  provize?: number;
};

export type StavPlatby = "neaktivni" | "zaplaceno" | "ceka" | "splatne" | "po_splatnosti";

/** „2026-09“ z data v místním čase. */
export function obdobiZData(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Kolik dní je platba po dni platby v daném měsíci (záporně = ještě před). */
export function dniPoSplatnosti(denPlatby: number, obdobi: string, dnes: Date): number {
  const [r, m] = obdobi.split("-").map(Number);
  const splatnost = new Date(r, m - 1, Math.min(Math.max(denPlatby, 1), 28));
  const d0 = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate());
  return Math.round((d0.getTime() - splatnost.getTime()) / 86_400_000);
}

/**
 * Stav platby za měsíc `p.obdobi` k datu `dnes`.
 * - neaktivni: servis neplatí (nebo je servis vypnutý),
 * - zaplaceno: za měsíc je zapsaná platba,
 * - ceka: den platby ještě nenastal,
 * - splatne: dnes je den platby (nebo do 3 dnů po něm) a nezaplaceno,
 * - po_splatnosti: víc než 3 dny po dni platby a nezaplaceno.
 */
export function stavPlatby(p: PlatbaServisu, dnes: Date): StavPlatby {
  if (!p.aktivni || !p.aktivniServis || p.cenaMesicne <= 0) return "neaktivni";
  if (p.zaplacenoAt) return "zaplaceno";
  const dni = dniPoSplatnosti(p.denPlatby, p.obdobi, dnes);
  if (dni < 0) return "ceka";
  return dni > 3 ? "po_splatnosti" : "splatne";
}

// bez-prekladu-od: interní přehled majitele aplikace
export const POPIS_STAVU: Record<StavPlatby, string> = {
  neaktivni: "neplatí",
  zaplaceno: "zaplaceno",
  ceka: "čeká na den platby",
  splatne: "k zaplacení",
  po_splatnosti: "po splatnosti",
};
// bez-prekladu-do

/** Součet měsíčních plateb aktivních servisů. */
export function mesicniPrijem(seznam: PlatbaServisu[]): number {
  return seznam.filter((p) => p.aktivni && p.aktivniServis).reduce((s, p) => s + (Number(p.cenaMesicne) || 0), 0);
}

/** Servisy, které mají dnes nebo už dřív zaplatit a nezaplatily. */
export function kPripomenuti(seznam: PlatbaServisu[], dnes: Date): Array<PlatbaServisu & { stav: StavPlatby; dni: number }> {
  return seznam
    .map((p) => ({ ...p, stav: stavPlatby(p, dnes), dni: dniPoSplatnosti(p.denPlatby, p.obdobi, dnes) }))
    .filter((p) => p.stav === "splatne" || p.stav === "po_splatnosti")
    .sort((a, b) => b.dni - a.dni);
}

/** Tolerantní převod řádku z RPC platby_prehled. */
export function prevedPlatbu(raw: unknown): PlatbaServisu {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cislo = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  return {
    serviceId: String(o.serviceId ?? ""),
    nazev: typeof o.nazev === "string" && o.nazev ? o.nazev : "Servis", // bez-prekladu: interní přehled majitele aplikace
    aktivniServis: o.aktivniServis !== false,
    cenaMesicne: cislo(o.cenaMesicne),
    denPlatby: Math.min(28, Math.max(1, cislo(o.denPlatby) || 1)),
    aktivni: o.aktivni === true,
    poznamka: typeof o.poznamka === "string" ? o.poznamka : null,
    maNastaveni: o.maNastaveni === true,
    obdobi: typeof o.obdobi === "string" ? o.obdobi : obdobiZData(new Date()),
    zaplacenoAt: typeof o.zaplacenoAt === "string" ? o.zaplacenoAt : null,
    zaplacenoCastka: o.zaplacenoCastka === null || o.zaplacenoCastka === undefined ? null : cislo(o.zaplacenoCastka),
    posledniObdobi: typeof o.posledniObdobi === "string" ? o.posledniObdobi : null,
    vs: typeof o.vs === "string" && o.vs ? o.vs : null,
    nahlasenoAt: typeof o.nahlasenoAt === "string" ? o.nahlasenoAt : null,
    nahlasenoCastka: o.nahlasenoCastka === null || o.nahlasenoCastka === undefined ? null : cislo(o.nahlasenoCastka),
    provize: cislo(o.provize),
  };
}

/** Co má servis zaplatit (RPC platba_meho_servisu) – pro okno s QR platbou. */
export type PlatbaMehoServisu = {
  nazev: string;
  /** Celkem k zaplacení, včetně provizí. */
  castka: number;
  /** Kolik z částky jsou provize (0 = žádné) a z kolika zakázek. */
  provize: number;
  provizeZakazek: number;
  /** „2026-10“ */
  obdobi: string;
  /** ISO datum dne platby. */
  splatnost: string;
  dniPoSplatnosti: number;
  /** Číslo účtu nebo IBAN příjemce; null = majitel ho nevyplnil. */
  ucet: string | null;
  vs: string | null;
};

export function prevedPlatbuMehoServisu(r: unknown): PlatbaMehoServisu | null {
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  const castka = Number(o.castka);
  if (!Number.isFinite(castka) || castka <= 0) return null;
  return {
    nazev: String(o.nazev ?? ""),
    castka,
    provize: Math.max(0, Number(o.provize) || 0),
    provizeZakazek: Math.max(0, Number(o.provizeZakazek) || 0),
    obdobi: String(o.obdobi ?? ""),
    splatnost: String(o.splatnost ?? ""),
    dniPoSplatnosti: Number(o.dniPoSplatnosti) || 0,
    ucet: typeof o.ucet === "string" && o.ucet.trim() ? o.ucet.trim() : null,
    vs: typeof o.vs === "string" && o.vs ? o.vs : null,
  };
}

/** „říjen 2026“ z „2026-10“. */
export function nazevObdobi(obdobi: string): string {
  const [r, m] = obdobi.split("-").map(Number);
  if (!r || !m) return obdobi;
  return datumText(new Date(r, m - 1, 1), { month: "long", year: "numeric" });
}

/**
 * QR platba (SPAYD) pro měsíční platbu servisu. Bez diakritiky ve zprávě –
 * některé bankovní aplikace ji ze SPAYD zkomolí.
 */
export function spaydPlatbyServisu(p: Pick<PlatbaMehoServisu, "castka" | "vs" | "obdobi" | "nazev">, iban: string): string {
  const zprava = `Jobi ${p.obdobi} ${p.nazev}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[*]/g, " ").slice(0, 60);
  return ["SPD*1.0", `ACC:${iban}`, `AM:${p.castka.toFixed(2)}`, "CC:CZK", p.vs ? `X-VS:${p.vs}` : "", `MSG:${zprava}`].filter(Boolean).join("*");
}
