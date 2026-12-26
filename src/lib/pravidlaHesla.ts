/**
 * Pravidlo pro heslo účtu Jobi.
 *
 * Stejné číslo musí být v nastavení Supabase Auth (Authentication → Sign In /
 * Providers → Email → Minimum password length) a v supabase/config.toml
 * (`minimum_password_length`). Aplikace ho kontroluje jen kvůli srozumitelné
 * hlášce – rozhoduje server. Edge funkce password-reset-confirm má vlastní
 * kopii (Deno sem nesahá).
 */
import { tr, trText } from "../i18n/preklad";
export const MIN_DELKA_HESLA = 8;

/** Text pravidla pod polem pro heslo. */
export const PRAVIDLO_HESLA = trText("Alespoň {MIN_DELKA_HESLA} znaků.");

/** Placeholder pole pro nové heslo. */
export const PLACEHOLDER_HESLA = trText("Alespoň {MIN_DELKA_HESLA} znaků");

/** Chybová hláška, nebo `null`, když heslo pravidlo splňuje. */
export function chybaHesla(heslo: string): string | null {
  return heslo.length < MIN_DELKA_HESLA ? tr("Heslo musí mít alespoň {MIN_DELKA_HESLA} znaků.", { MIN_DELKA_HESLA }) : null;
}
