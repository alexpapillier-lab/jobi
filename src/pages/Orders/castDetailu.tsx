/**
 * Části detailu zakázky v novém vzhledu.
 *
 * Starý vzhled (a úzká obrazovka) kreslí karty detailu pod sebou v jednom
 * sloupci. Nový vzhled je na širší obrazovce dělí do dvou sloupců: vlevo
 * práce na zakázce (zařízení a závada, opravy, diagnostika…), vpravo to,
 * k čemu se člověk jen vrací (zákazník, technik, čas, kde zakázka je).
 *
 * Aby se karty nemusely stěhovat mezi soubory, kreslí DetailZakazky tentýž
 * obsah třikrát – pokaždé s jinou hodnotou tohoto kontextu – a každá karta
 * se vykreslí jen ve své části. Bez kontextu (null) se kreslí všechno jako
 * dřív.
 */
import { createContext, useCallback, useContext } from "react";
import type React from "react";

export type CastDetailu = "postup" | "hlavni" | "bok";

const Kontext = createContext<CastDetailu | null>(null);

export const CastDetailuProvider = Kontext.Provider;

/** Vrátí funkci: patří karta dané části do toho, co se právě kreslí? */
export function useCastDetailu(): (cast: CastDetailu) => boolean {
  const aktualni = useContext(Kontext);
  return useCallback((cast: CastDetailu) => aktualni === null || aktualni === cast, [aktualni]);
}

/** Obal pro obsah, který není vlastní komponentou (hlášky nad detailem). */
export function VCastiDetailu({ cast, children }: { cast: CastDetailu; children: React.ReactNode }) {
  const v = useCastDetailu();
  return v(cast) ? <>{children}</> : null;
}
