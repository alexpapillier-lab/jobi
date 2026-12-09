import { adresaAplikace } from "./overeniEmailu";
import { poskytovatelZapnuty } from "./prihlaseniOAuth";

/**
 * Přihlášení přes Apple – pomocné funkce pro tlačítko (components/PrihlaseniApple)
 * a profil. Společná logika s Google je v lib/prihlaseniOAuth.ts.
 */

/** Je Apple v Supabase Auth zapnutý? (Jednou za načtení stránky.) */
export function appleZapnuty(): Promise<boolean> {
  return poskytovatelZapnuty("apple");
}

/** Kam se po Apple vrátit: kořen aplikace (na appjobi.com /servis/). Apple je jen ve webové verzi. */
export function adresaNavratu(): string {
  return adresaAplikace();
}
