/**
 * „Co se změnilo“ – logika je sdílená s e-mailovým reportem statistik
 * (supabase/functions/_shared/statistikyPostrehy.ts), ať e-mail i stránka
 * píšou tytéž věty ze stejných čísel.
 */
export {
  sestavPostrehy,
  type Postreh,
  type VstupPostrehu,
} from "../../../supabase/functions/_shared/statistikyPostrehy.ts";
