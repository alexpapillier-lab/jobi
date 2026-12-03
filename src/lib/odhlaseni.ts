import { supabase } from "./supabaseClient";
import { odeberZaparkovanyUcet } from "./prepinaniUctu";

/**
 * Odhlášení jen z tohoto zařízení.
 *
 * `signOut()` bez parametru v supabase-js ruší **všechny** relace účtu:
 * kdo se odhlásil na jednom počítači, vypadl i z telefonu a z dílny
 * (2. 12. 2026). Proto se odhlašuje jedině tudy – test hlídá, že nikde
 * jinde v aplikaci `auth.signOut` není.
 */
export async function odhlasitTotoZarizeni(): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  const { error } = await supabase.auth.signOut({ scope: "local" });
  // Starší odložená relace téhož člověka (přepínání účtů) tu nemá zůstat.
  if (!error && userId) odeberZaparkovanyUcet(userId);
}
