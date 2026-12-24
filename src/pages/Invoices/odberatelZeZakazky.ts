import { odberatelZeZakazky, SLOUPCE_ZAKAZNIKA, type KartaZakaznika, type OdberatelNaZakazce } from "../../../supabase/functions/_shared/fakturyAutomaticky";
import { supabase } from "../../lib/supabaseClient";
import type { Invoice } from "./types";

const POLE = ["customer_name", "customer_ico", "customer_dic", "customer_address", "customer_email", "customer_phone"] as const;

/** Odběratel nové faktury jen z toho, co je na zakázce (hned při otevření editoru). */
export function odberatelNoveFaktury(z: OdberatelNaZakazce): Partial<Invoice> {
  return Object.fromEntries(Object.entries(odberatelZeZakazky(z, null)).map(([k, v]) => [k, v ?? ""]));
}

/**
 * Co doplnit do rozepsané faktury, když dorazí karta zákazníka (DIČ na zakázce
 * není). Mění jen pole, kterých se člověk od otevření editoru nedotkl.
 */
export function doplneniZKarty(rozepsana: Partial<Invoice>, z: OdberatelNaZakazce, karta: KartaZakaznika): Partial<Invoice> {
  const puvodni = odberatelNoveFaktury(z);
  const uplny = odberatelZeZakazky(z, karta);
  // Jiné IČO, než se kterým se editor otevřel (přepsané, z ARES) = jiný odběratel.
  if ((rozepsana.customer_ico || "") !== (puvodni.customer_ico || "")) return {};
  const out: Record<string, string> = {};
  for (const k of POLE) {
    const nove = uplny[k];
    if (nove && nove !== rozepsana[k] && (rozepsana[k] || "") === (puvodni[k] || "")) out[k] = nove;
  }
  return out as Partial<Invoice>;
}

/** Karta zákazníka pro fakturu; null = karta už neexistuje. */
export async function nactiKartuOdberatele(serviceId: string, customerId: string): Promise<KartaZakaznika | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- výčet sloupců je sdílený s edge funkcí
  const { data, error } = await (supabase as any).from("customers").select(SLOUPCE_ZAKAZNIKA).eq("id", customerId).eq("service_id", serviceId).maybeSingle();
  if (error) throw error;
  return data as KartaZakaznika | null;
}
