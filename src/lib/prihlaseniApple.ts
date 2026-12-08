import { supabaseUrl, supabaseAnonKey } from "./supabaseClient";

/** Přihlášení přes Apple – pomocné funkce pro tlačítko (components/PrihlaseniApple) a profil. */
let nastaveni: Promise<boolean> | null = null;

/** Je Apple v Supabase Auth zapnutý? (Jednou za načtení stránky.) */
export function appleZapnuty(): Promise<boolean> {
  if (!supabaseUrl || !supabaseAnonKey) return Promise.resolve(false);
  nastaveni ??= fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey }, credentials: "omit" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { external?: { apple?: boolean } } | null) => j?.external?.apple === true)
    .catch(() => false);
  return nastaveni;
}

/** Kam se po Apple vrátit: kořen aplikace (na appjobi.com /servis/). */
export function adresaNavratu(): string {
  const base = import.meta.env.BASE_URL || "/";
  return new URL(base, window.location.origin).toString();
}

