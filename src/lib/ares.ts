/** Načtení údajů firmy z ARES přes edge funkci ares-firma (E4). */
import { vetaServeru } from "./vetyServeru";
import { supabase, supabaseUrl, supabaseFetch } from "./supabaseClient";
import { normalizujIco, type FirmaZAres } from "../../supabase/functions/_shared/ares";
import { tr } from "../i18n/preklad";

export { normalizujIco, type FirmaZAres };

export async function nactiFirmuZAres(icoVstup: string): Promise<FirmaZAres> {
  const ico = normalizujIco(icoVstup);
  if (!ico) throw new Error(tr("IČO musí mít 8 číslic a platnou kontrolní číslici."));
  if (!supabase || !supabaseUrl) throw new Error(tr("Aplikace není připojená ke cloudu."));
  const { data: s } = await supabase.auth.getSession();
  const token = s?.session?.access_token;
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/ares-firma?ico=${ico}`, {
    method: "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  let data: { firma?: FirmaZAres; error?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    /* brána vrací při výpadku HTML */
  }
  if (!res.ok || !data.firma) throw new Error(vetaServeru(data.error) || tr("Údaje z ARES se nepodařilo načíst. Vyplňte je ručně."));
  return data.firma;
}
