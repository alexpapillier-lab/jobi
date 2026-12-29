/** Záchrana neodeslané SMS z iPhonu: volání serveru (pravidla v _shared/smsNahrada.ts). */
import { useEffect, useState } from "react";
import { supabase, supabaseFetch, supabaseUrl } from "./supabaseClient";
import type { CestaNahrady } from "../../supabase/functions/_shared/smsNahrada";
import { tr } from "../i18n/preklad";

// Funkce nejsou v generovaných typech, dokud se po migraci nepřegenerují.
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (fn: string, args: Record<string, unknown>) => (supabase!.rpc.bind(supabase) as unknown as Rpc)(fn, args);

/** Číslo jobi, ze kterého může servis poslat náhradu; null = nemá ho, nebo se to nepodařilo zjistit (nenabízet). */
export function useCisloJobi(serviceId: string, potreba: boolean): string | null {
  const [stav, setStav] = useState<{ serviceId: string; cislo: string | null } | null>(null);
  useEffect(() => {
    if (!potreba || !supabase) return;
    let zruseno = false;
    void rpc("sms_cislo_jobi", { p_service_id: serviceId }).then(({ data, error }) => {
      if (!zruseno) setStav({ serviceId, cislo: !error && typeof data === "string" ? data : null });
    });
    return () => { zruseno = true; };
  }, [serviceId, potreba]);
  return stav?.serviceId === serviceId ? stav.cislo : null;
}

/** true = zpráva je z fronty pryč a jistě neodejde; false = telefon si ji už vzal. */
export async function stahniZFronty(zpravaId: string): Promise<boolean> {
  const { data, error } = await rpc("sms_brana_stahni", { p_zprava_id: zpravaId });
  if (error) throw new Error(error.message);
  return data === "stazeno";
}

/**
 * Pošle náhradu. Opakovat jde bez obav: server k jedné neodeslané zprávě pustí
 * nejvýš jednu. Vrátí id nové zprávy (null = odešla, ale do chatu se neuložila).
 */
export async function posliNahradu(serviceId: string, zpravaId: string, cesta: CestaNahrady, potvrzeno: boolean): Promise<{ id: string | null; upozorneni?: string }> {
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (!token) throw new Error(tr("Nejste přihlášeni"));
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/sms-send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ service_id: serviceId, nahrada: { id: zpravaId, cesta, potvrzeno } }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; odeslano?: boolean; message_id?: string | null };
  if (data.odeslano) return { id: null, upozorneni: data.error };
  if (!res.ok || data.error) throw new Error(data.error ?? tr("Chyba {kod}", { kod: res.status }));
  return { id: data.message_id ?? null };
}
