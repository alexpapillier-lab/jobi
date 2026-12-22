import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabaseClient";

/**
 * Kdo je přihlášený – z relace, kterou má klient v paměti, bez dotazu na server.
 *
 * `supabase.auth.getUser()` se ptá serveru a po celou dobu drží zámek relace.
 * Na ten zámek čeká každý další požadavek (potřebuje z relace token), takže
 * jedno `getUser()` při startu zdrželo všechno ostatní o celou síťovou
 * odezvu – a při startu se volalo třikrát za sebou. Tam, kde jde jen o `id`
 * přihlášeného (filtr dotazu; přístup stejně hlídá RLS podle tokenu), stačí
 * relace. Ověření na serveru (smazaný účet) dělá AuthProvider zvlášť.
 */
export async function prihlasenyUzivatel(): Promise<User | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user ?? null;
  } catch {
    return null;
  }
}
