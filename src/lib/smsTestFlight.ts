import type { ZaznamHlasky } from "./historieHlasek";
import type { StavBrany } from "./smsIphone";
import { datumText } from "../i18n/format";
import { tr } from "../i18n/preklad";

/**
 * Platnost zkušební verze aplikace Jobi SMS z TestFlightu. Datum hlásí telefon
 * (sms_brana_sestaveni) jako odhad od data sestavení; po vypršení aplikace
 * nejde otevřít, takže telefon sám už nic nenahlásí.
 */
export const PREDPONA_TESTFLIGHT = "iphone-testflight:";
const DEN_MS = 86_400_000;
const VAROVAT_DNI = 14;
const NALEHAVE_DNI = 3;

/** Pevné mezery, ať se datum nezalomí. */
export const datumSlovy = (d: Date) => datumText(d, { day: "numeric", month: "numeric", year: "numeric" }).replace(/ /g, "\u00a0");

/** null = telefon datum nehlásí (starší aplikace, nebo není z TestFlightu). */
export function platnostTestFlightu(doKdy: string | null | undefined, ted = Date.now()): { stav: "ok" | "brzy" | "nalehave" | "vyprselo"; datum: Date } | null {
  const datum = doKdy ? new Date(doKdy) : null;
  if (!datum || Number.isNaN(datum.getTime())) return null;
  const zbyva = datum.getTime() - ted;
  return { datum, stav: zbyva <= 0 ? "vyprselo" : zbyva <= NALEHAVE_DNI * DEN_MS ? "nalehave" : zbyva <= VAROVAT_DNI * DEN_MS ? "brzy" : "ok" };
}

export function coDelatTestFlight(): string {
  return tr("Otevřete v iPhonu aplikaci TestFlight a u Jobi SMS klepněte na Aktualizovat. Nová pozvánka není potřeba. Když tam aktualizace není, napište podpoře jobi.");
}

/** Nadpis varování; null = není před čím varovat. */
export function varovaniTestFlightu(doKdy: string | null | undefined, ted = Date.now()): string | null {
  const p = platnostTestFlightu(doKdy, ted);
  if (!p || p.stav === "ok") return null;
  return p.stav === "vyprselo"
    ? tr("Zkušební verze aplikace Jobi SMS vypršela {datum}. Telefon ji už nemusí otevřít a SMS by se neposílaly.", { datum: datumSlovy(p.datum) })
    : tr("Zkušební verze aplikace Jobi SMS platí přibližně do {datum}. Potom nepůjde otevřít a SMS se přestanou posílat.", { datum: datumSlovy(p.datum) });
}

/** Varování do zvonku. Nové je 14 dní předem, 3 dny předem a po vypršení. */
export function zaznamyTestFlightu(brany: readonly StavBrany[], nazevPobocky: (id: string) => string | undefined, ted = Date.now()): ZaznamHlasky[] {
  return brany.flatMap((b) => {
    const p = b.sparovano ? platnostTestFlightu(b.testflight_do, ted) : null;
    const text = varovaniTestFlightu(b.testflight_do, ted);
    if (!p || !text) return [];
    const pobocka = b.branch_id ? nazevPobocky(b.branch_id) : undefined;
    return [{
      id: `${PREDPONA_TESTFLIGHT}${b.branch_id ?? "servis"}:${p.datum.toISOString().slice(0, 10)}:${p.stav}`,
      zprava: p.stav === "vyprselo"
        ? pobocka ? tr("Aplikace v iPhonu pobočky {pobocka} vypršela", { pobocka }) : tr("Aplikace Jobi SMS v iPhonu vypršela")
        : pobocka ? tr("Aktualizujte Jobi SMS v iPhonu pobočky {pobocka}", { pobocka }) : tr("Aktualizujte Jobi SMS v iPhonu"),
      pod: `${text} ${coDelatTestFlight()}`,
      druh: p.stav === "brzy" ? "info" : "error",
      kdy: ted,
    }];
  });
}
