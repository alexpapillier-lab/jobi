/**
 * Data a časy ve větách a na obrazovce podle jazyka rozhraní.
 *
 * Česky přesně jako dřív (`cs-CZ`). Anglicky se měsíc vždy píše slovem
 * („6 Sep“): „6/9“ čte Brit jako 6. září a Američan jako 9. června.
 *
 * Tohle NENÍ pro doklady, exporty ani částky. Ty se řídí zemí servisu.
 */
import { jazyk, type Jazyk } from "./jazyk";
import { tr, trN } from "./preklad";

const LOCALE: Record<Jazyk, string> = { cs: "cs-CZ", en: "en-GB" };

export function localeJazyka(): string {
  return LOCALE[jazyk()];
}

export function datumText(d: Date, volby: Intl.DateTimeFormatOptions): string {
  const slovy = jazyk() !== "cs" && (volby.month === "numeric" || volby.month === "2-digit") ? { ...volby, month: "short" as const } : volby;
  return d.toLocaleDateString(localeJazyka(), slovy);
}

export function casText(d: Date, volby: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" }): string {
  return d.toLocaleTimeString(localeJazyka(), volby);
}

/** Datum i čas najednou („út 6. 9. 14:00“ / „Tue 6 Sep, 14:00“). */
export function datumCasText(d: Date, volby: Intl.DateTimeFormatOptions): string {
  const slovy = jazyk() !== "cs" && (volby.month === "numeric" || volby.month === "2-digit") ? { ...volby, month: "short" as const } : volby;
  return d.toLocaleString(localeJazyka(), slovy);
}

/** Počet s oddělením tisíců („3 482“ / „3,482“). Na částky ne, ty se řídí zemí servisu. */
export function cisloText(n: number): string {
  return n.toLocaleString(localeJazyka());
}

/** „a, b a c“ / „a, b and c“. */
export function vyctemText(casti: readonly string[]): string {
  if (casti.length < 2) return casti[0] ?? "";
  return tr("{casti} a {posledni}", { casti: casti.slice(0, -1).join(", "), posledni: casti[casti.length - 1] });
}

/** „6. 9.“ psané ručně s obyčejnou mezerou / „6 Sep“. */
export function denMesic(d: Date): string {
  return jazyk() === "cs" ? `${d.getDate()}. ${d.getMonth() + 1}.` : datumText(d, { day: "numeric", month: "short" });
}

/** „6.9.2026“ bez mezer (karty v seznamu) / „6 Sep 2026“. */
export function denMesicRok(d: Date): string {
  return jazyk() === "cs" ? `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}` : datumText(d, { day: "numeric", month: "short", year: "numeric" });
}

/** Pondělí = 0 … neděle = 6; „Po“ / „Mon“. */
export function denZkratka(index: number): string {
  if (jazyk() === "cs") return ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"][index];
  return new Date(2024, 0, 1 + index).toLocaleDateString(localeJazyka(), { weekday: "short" });
}

/** Název měsíce do hlavičky kalendáře: „Prosinec“ / „December“. */
export function nazevMesice(index: number): string {
  if (jazyk() === "cs") return ["Leden", "Únor", "Březen", "Duben", "Květen", "Červen", "Červenec", "Srpen", "Září", "Říjen", "Listopad", "Prosinec"][index];
  return new Date(2024, index, 1).toLocaleDateString(localeJazyka(), { month: "long" });
}

/** Částka na obrazovku bez haléřů navíc („1 490 Kč“), s haléři vždy na dvě místa („1 999,90 Kč“). Měna i zápis patří k zemi servisu, jazyk je nemění. */
export function kcText(n: number, volby?: Intl.NumberFormatOptions): string {
  // bez-prekladu: měna servisu
  return `${n.toLocaleString("cs-CZ", volby ?? (Number.isInteger(n) ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 }))} Kč`;
}

/** Počet kusů: „1 ks“, „5 ks“ / „1 pc“, „5 pcs“. Znaménko u rozdílu zůstává („+2 ks“). */
export function ksText(n: number | string): string {
  return trN(Number(n), "{ks} ks", "{ks} ks", "{ks} ks", { ks: n });
}
