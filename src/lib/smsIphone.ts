import { supabase } from "./supabaseClient";

/** SMS z vlastního čísla přes spárovaný iPhone (migrace 20270226100000). */
export type StavBrany = {
  cislo: string;
  sparovano: boolean;
  zarizeni: string | null;
  naposledy_at: string | null;
  pripraveno: boolean;
  online: boolean;
  ceka: number;
};

const KLIC = "jobi_iphone_sms";

/**
 * Aplikace Jobi SMS je zatím jen na zkoušku, proto se párování samo nenabízí:
 * ukáže se v prohlížeči otevřeném s `?iphone-sms=1`, nebo servisu, který už
 * telefon má.
 */
export function parovaniIphonuZapnute(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get("iphone-sms") === "1") window.localStorage.setItem(KLIC, "1");
    return window.localStorage.getItem(KLIC) === "1";
  } catch {
    return false;
  }
}

// Funkce nejsou v generovaných typech, dokud se po migraci nepřegenerují.
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (fn: string, args: Record<string, unknown>) => {
  if (!supabase) return Promise.resolve({ data: null, error: { message: "Bez připojení" } }); // bez-prekladu: vývojářská pojistka
  return (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args);
};

/** null = telefon není spárovaný; chyba se vyhodí, ať se nezamění za „nemá telefon“. */
export async function nactiStavBrany(serviceId: string): Promise<StavBrany | null> {
  const { data, error } = await rpc("sms_brana_stav", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return (data as StavBrany | null) ?? null;
}

export async function zalozParovani(serviceId: string, cislo: string): Promise<string> {
  const { data, error } = await rpc("sms_brana_zaloz", { p_service_id: serviceId, p_cislo: cislo });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function odpojIphone(serviceId: string): Promise<void> {
  const { error } = await rpc("sms_brana_odpoj", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
}

/** Obsah párovacího QR. Stejný tvar čte aplikace Jobi SMS (Parovani.kodZOdkazu). */
export function odkazParovani(kod: string): string {
  return `jobisms://parovani?kod=${encodeURIComponent(kod)}`;
}
