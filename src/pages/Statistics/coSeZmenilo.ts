/**
 * „Co se změnilo“ – logika je sdílená s e-mailovým reportem statistik
 * (supabase/functions/_shared/statistikyPostrehy.ts), ať e-mail i stránka
 * píšou tytéž věty ze stejných čísel. Stránka je umí i v jiném jazyce.
 */
import { sestavPostrehy as sestav, type Postreh, type VstupPostrehu } from "../../../supabase/functions/_shared/statistikyPostrehy.ts";
import { tr, trN } from "../../i18n/preklad";
import { cislo } from "./format";

export type { Postreh, VstupPostrehu };

export function sestavPostrehy(v: VstupPostrehu, limit?: number): Postreh[] {
  return sestav(v, limit, { tr, trN, cislo });
}
