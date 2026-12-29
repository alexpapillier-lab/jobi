import { supabase } from "./supabaseClient";
import type { ZaznamHlasky } from "./historieHlasek";
import { tr } from "../i18n/preklad";

/** Ohlášený výpadek iPhonu pro SMS (migrace 20270304100000, RPC sms_vypadky_oznameni). */
export type VypadekIphonu = {
  id: string;
  pobocka: string | null;
  druh: "neozyva" | "nemuze" | null;
  ohlaseno_at: string;
  konec_at: string | null;
  /** Kolik SMS čeká právě teď. */
  ceka: number;
  /** Kolik SMS se během výpadku neodeslalo (známé až po konci). */
  propadlo: number;
};

export const PREDPONA_VYPADKU = "iphone-vypadek:";
/** Klíč v service_settings.config; e-mail chodí, dokud ho servis nevypne. Čte ho i databáze. */
export const KLIC_VYPADEK_MAIL = "sms_iphone_vypadek";

/** Null = uživatel není správce nebo servis nemá telefon. */
export async function nactiVypadky(serviceId: string): Promise<VypadekIphonu[] | null> {
  if (!supabase) return null;
  // Funkce není v generovaných typech, dokud se po migraci nepřegenerují.
  const rpc = supabase.rpc.bind(supabase) as unknown as (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  const { data, error } = await rpc("sms_vypadky_oznameni", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as VypadekIphonu[]) : null;
}

/** Výpadek a jeho konec jako dva záznamy do zvonku. */
export function zaznamyVypadku(v: VypadekIphonu): ZaznamHlasky[] {
  const zacatek: ZaznamHlasky = {
    id: `${PREDPONA_VYPADKU}${v.id}:zacatek`,
    zprava: v.pobocka ? tr("iPhone pobočky {pobocka} neposílá SMS", { pobocka: v.pobocka }) : tr("iPhone neposílá SMS"),
    druh: "error",
    kdy: new Date(v.ohlaseno_at).getTime(),
  };
  if (v.konec_at) {
    return [zacatek, {
      id: `${PREDPONA_VYPADKU}${v.id}:konec`,
      zprava: v.pobocka ? tr("iPhone pobočky {pobocka} zase posílá SMS", { pobocka: v.pobocka }) : tr("iPhone zase posílá SMS"),
      pod: v.propadlo > 0 ? tr("Neodeslané SMS: {n}. Najdete je v SMS chatech jako nedoručené.", { n: v.propadlo }) : undefined,
      druh: "success",
      kdy: new Date(v.konec_at).getTime(),
    }];
  }
  zacatek.pod = [
    v.druh === "nemuze"
      ? tr("Zkontrolujte signál, SIM kartu a že je Jobi SMS v iPhonu nastavená jako výchozí aplikace pro zprávy.")
      : tr("Otevřete v něm aplikaci Jobi SMS a nechte ji puštěnou na nabíječce."),
    v.ceka > 0 ? tr("Čeká na odeslání: {n}", { n: v.ceka }) : "",
  ].filter(Boolean).join(" ");
  return [zacatek];
}
