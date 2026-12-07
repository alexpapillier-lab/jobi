/**
 * Co kalendář načítá a jak zapracuje změnu od kolegy (realtime).
 *
 * Dřív se při každém otevření a po KAŽDÉ realtime změně stáhly všechny
 * zakázky a reklamace servisu (50 000 zakázek ≈ 37 MB, 100 000 ≈ 73 MB).
 * Kalendář ale potřebuje:
 *
 *   - AKTIVNÍ položky (nefinální stav) vždy všechny: agenda ukazuje každou
 *     aktivní (po termínu, dnes, …, bez termínu) a na časové ose se aktivní
 *     zakázka bez termínu táhne od přijetí až do dneška.
 *   - DOKONČENÉ (finální stav) jen na časové ose, jen když je filtr stavů
 *     pouští, a jen ty, jejichž pruh zasahuje do zobrazeného období. Pruh
 *     dokončené: přijetí → dokončení (completed_at), bez něj → termín, bez
 *     obojího → do zítřka (Timeline.tsx). Načítá se zobrazené období
 *     s okolím ±1 období, aby přepnutí na sousední týden/měsíc nic nečekalo.
 *
 * Časy: hranice období se počítají v místním čase (půlnoc, 1. den měsíce)
 * a do dotazu jdou jako okamžik (toISOString) – přechod letní/zimní čas tak
 * nic neposune, Date nese absolutní okamžik.
 */
import { addDays, computeTimelineRange, type TimelineView } from "./model";

export type Okno = { od: Date; do: Date };

/** Zobrazené období rozšířené o jedno období na každou stranu. */
export function oknoNacitani(view: TimelineView, baseDate: Date): Okno {
  const { rangeStart, rangeEnd } = computeTimelineRange(view, baseDate);
  if (view === "day") return { od: addDays(rangeStart, -1), do: addDays(rangeEnd, 1) };
  if (view === "week") return { od: addDays(rangeStart, -7), do: addDays(rangeEnd, 7) };
  return {
    od: new Date(rangeStart.getFullYear(), rangeStart.getMonth() - 1, 1),
    do: new Date(rangeEnd.getFullYear(), rangeEnd.getMonth() + 1, 1),
  };
}

/** Leží zobrazené období celé v načteném okně? */
export function obdobiVOkne(view: TimelineView, baseDate: Date, okno: Okno | null): boolean {
  if (!okno) return false;
  const { rangeStart, rangeEnd } = computeTimelineRange(view, baseDate);
  return rangeStart.getTime() >= okno.od.getTime() && rangeEnd.getTime() <= okno.do.getTime();
}

type RadekCasu = {
  created_at?: string | null;
  completed_at?: string | null;
  expected_completion_at?: string | null;
};

const ms = (s: string | null | undefined) => (s ? new Date(s).getTime() : NaN);

/**
 * Patří dokončená položka do okna? Stejná podmínka jako dotaz
 * (`nactiDokoncene` v Calendar.tsx) – raději víc než míň: co je navíc,
 * časová osa sama nevykreslí.
 */
export function dokoncenaVOkne(r: RadekCasu, okno: Okno): boolean {
  const od = okno.od.getTime();
  const vytvoreno = ms(r.created_at);
  if (!(vytvoreno < okno.do.getTime())) return false;
  const dokonceno = ms(r.completed_at);
  if (!Number.isNaN(dokonceno)) return dokonceno >= od;
  const termin = ms(r.expected_completion_at);
  return Number.isNaN(termin) || termin >= od;
}

export type Zmena<R> = { udalost: "INSERT" | "UPDATE" | "DELETE"; novy: R | null; stary: { id?: string } | null };

/**
 * Zapracuje jednu realtime změnu do dvou seznamů (aktivní / dokončené).
 * Vrací nové pole jen tam, kde se něco změnilo.
 *
 *   - smazání (DELETE, nebo `deleted_at` u zakázky) → pryč z obou,
 *   - jinak se řádek zařadí podle stavu: aktivní vždy, dokončený jen když
 *     se dokončené zrovna načítají a pruh je v okně.
 */
export function zapracujZmenu<R extends RadekCasu & { id: string; status?: string | null; deleted_at?: string | null }, P extends { id: string }>(
  aktivni: P[],
  dokoncene: P[],
  zmena: Zmena<R>,
  o: { finalni: ReadonlySet<string>; okno: Okno | null; mapuj: (r: R) => P },
): { aktivni: P[]; dokoncene: P[] } {
  const id = zmena.novy?.id ?? zmena.stary?.id;
  if (!id) return { aktivni, dokoncene };
  const bez = (l: P[]) => (l.some((x) => x.id === id) ? l.filter((x) => x.id !== id) : l);
  let a = bez(aktivni);
  let d = bez(dokoncene);
  const r = zmena.novy;
  if (zmena.udalost !== "DELETE" && r && !r.deleted_at) {
    const finalni = r.status != null && o.finalni.has(r.status);
    if (!finalni) a = vlozNaMisto(aktivni, a, o.mapuj(r));
    else if (o.okno && dokoncenaVOkne(r, o.okno)) d = vlozNaMisto(dokoncene, d, o.mapuj(r));
  }
  return { aktivni: a, dokoncene: d };
}

/** Změněná položka zůstane na svém místě; nová jde na začátek (nejnovější). */
function vlozNaMisto<P extends { id: string }>(puvodni: P[], bez: P[], polozka: P): P[] {
  const i = puvodni.findIndex((x) => x.id === polozka.id);
  if (i < 0) return [polozka, ...bez];
  const kopie = puvodni.slice();
  kopie[i] = polozka;
  return kopie;
}

/**
 * Souběh: změny od kolegy, které dorazily, zatímco běželo načítání (nové
 * období, obnova po výpadku), se po příchodu odpovědi zapracují znovu – jinak
 * by je starší snímek z databáze přepsal. Opakované zapracování je bezpečné:
 * řádek se nahradí podle id, smazaný zůstane smazaný.
 */
export function prehrajZmeny<R extends RadekCasu & { id: string; status?: string | null; deleted_at?: string | null }, P extends { id: string }>(
  sady: { aktivni: P[]; dokoncene: P[] },
  zmeny: readonly Zmena<R>[],
  o: { finalni: ReadonlySet<string>; okno: Okno | null; mapuj: (r: R) => P },
): { aktivni: P[]; dokoncene: P[] } {
  return zmeny.reduce((s, z) => zapracujZmenu(s.aktivni, s.dokoncene, z, o), sady);
}
