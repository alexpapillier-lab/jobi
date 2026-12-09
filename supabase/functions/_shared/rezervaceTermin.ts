/**
 * Kontrola termínu z rezervačního formuláře proti otevírací době servisu.
 *
 * Formulář na webu servisu dřív nabízel jakýkoli den včetně zavřených
 * (neděle, svátek nebo den, kdy servis nepracuje) a server termín bral,
 * pokud nebyl v minulosti. Servis pak dostal rezervaci na neděli v 9:00
 * a zákazník e-mail, že ji „máme“. Otevírací doba je v pražském čase,
 * takže se termín přepočítá do Europe/Prague bez ohledu na to, odkud
 * zákazník formulář odeslal.
 *
 * Navíc státní svátky (výchozí zavřeno, jde vypnout) a vlastní zavřené dny
 * – dovolená, inventura. Sdílí to edge funkce (validace, seznam zavřených
 * dnů pro formulář) i aplikace (Nastavení), proto bez závislostí na Deno.
 */
import { jeStatniSvatekCz } from "./svatky.ts";

/** Zavřeno od–do včetně (YYYY-MM-DD, pražský kalendář). */
export type ZavrenoOdDo = { od: string; do: string };

export type OteviraciDoba = {
  /** 1 = pondělí … 7 = neděle. */
  dny: number[];
  /** "HH:MM" */
  od: string;
  do: string;
  /** Státní svátky zavřeno (výchozí ano). */
  svatky?: boolean;
  /** Vlastní zavřené dny. */
  zavreno?: ZavrenoOdDo[];
};

/** Nejvýš tolik období – víc je spíš chyba (a GET by zbytečně rostl). */
export const MAX_ZAVRENYCH_OBDOBI = 30;
/** Jedno období nejvýš rok. */
const MAX_DELKA_OBDOBI_DNI = 366;

const DATUM = /^\d{4}-\d{2}-\d{2}$/;

const minuty = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map((x) => Number(x));
  return h * 60 + m;
};

function jePlatneDatum(v: unknown): v is string {
  if (typeof v !== "string" || !DATUM.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Den (YYYY-MM-DD) + n dní. */
export function posunDatum(datum: string, n: number): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Očistí zavřená období z configu: platná data, od ≤ do, nejvýš rok, nejvýš 30, seřazená. */
export function zavrenoZConfigu(raw: unknown): ZavrenoOdDo[] {
  if (!Array.isArray(raw)) return [];
  const out: ZavrenoOdDo[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    if (!jePlatneDatum(o.od)) continue;
    const doo = jePlatneDatum(o.do) ? o.do : o.od;
    if (doo < o.od) continue;
    if (doo > posunDatum(o.od, MAX_DELKA_OBDOBI_DNI)) continue;
    out.push({ od: o.od, do: doo });
    if (out.length >= MAX_ZAVRENYCH_OBDOBI) break;
  }
  return out.sort((a, b) => (a.od < b.od ? -1 : a.od > b.od ? 1 : 0));
}

/** Den v týdnu (1–7) a minuta dne termínu v pražském čase. */
export function prazskyDenACas(d: Date): { den: number; minuta: number; datum: string } {
  const casti = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Prague",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const v = (typ: string) => casti.find((p) => p.type === typ)?.value ?? "";
  const den = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(v("weekday")) + 1;
  return { den, minuta: Number(v("hour")) * 60 + Number(v("minute")), datum: `${v("year")}-${v("month")}-${v("day")}` };
}

/** Proč je den (YYYY-MM-DD) zavřený mimo běžný týden: svátek / vlastní výjimka / null. */
export function duvodZavreni(datum: string, n: Pick<OteviraciDoba, "svatky" | "zavreno">): "svatek" | "zavreno" | null {
  if ((n.zavreno ?? []).some((v) => datum >= v.od && datum <= v.do)) return "zavreno";
  if (n.svatky !== false && jeStatniSvatekCz(datum)) return "svatek";
  return null;
}

/**
 * Zavřené dny v okně od `od` na `pocetDni` dopředu, které by jinak byly
 * otevřené (svátek nebo vlastní výjimka v otevírací den). Formulář je
 * dostane v GET, aby nemusel znát algoritmus Velikonoc.
 */
export function zavreneDny(n: OteviraciDoba, od: string, pocetDni: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < pocetDni; i++) {
    const datum = posunDatum(od, i);
    const den = ((new Date(`${datum}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    if (n.dny.length > 0 && !n.dny.includes(den)) continue;
    if (duvodZavreni(datum, n)) out.push(datum);
  }
  return out;
}

/**
 * Vrátí důvod odmítnutí (text pro zákazníka), nebo null, když termín sedí.
 * Nesmyslné nastavení (žádný otevřený den, „od“ po „do“) termín neblokuje –
 * na to upozorňuje Nastavení, zákazník za to nemůže.
 */
export function chybaTerminu(d: Date, n: OteviraciDoba): string | null {
  const { den, minuta, datum } = prazskyDenACas(d);
  if (n.dny.length > 0 && !n.dny.includes(den)) return "V tento den máme zavřeno, vyberte prosím jiný den.";
  const duvod = duvodZavreni(datum, n);
  if (duvod === "svatek") return "Ve státní svátek máme zavřeno, vyberte prosím jiný den.";
  if (duvod === "zavreno") return "V tento den máme výjimečně zavřeno, vyberte prosím jiný den.";
  const od = minuty(n.od);
  const doo = minuty(n.do);
  if (od < doo && (minuta < od || minuta > doo)) return `Vyberte prosím čas v otevírací době (${n.od}–${n.do}).`;
  return null;
}
