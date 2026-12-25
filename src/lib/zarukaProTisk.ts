import { nactiServiceConfig } from "./serviceSettingsSync";
import { supabase } from "./supabaseClient";
import { delkaZarukyOpravy, jeZakazkaFirmy, nastaveniZarukyZConfigu } from "./zarukaOpravy";

type Oprava = { name?: string | null; repairId?: string | null };

/**
 * Délka záruky v měsících z Nastavení → Reklamace a záruka a z ceníku, pro
 * doklad, který vychází dřív, než ji databáze zapsala. Stejné pravidlo jako
 * trigger při vydání. Když se nepodaří načíst, vrací undefined: vymyšlené
 * číslo na papíře je horší než žádné.
 */
export async function zarukaZNastaveniProTisk(serviceId: string, opravy: ReadonlyArray<Oprava>, ico: string | null | undefined): Promise<number | undefined> {
  try {
    const nastaveni = await nactiServiceConfig(serviceId);
    if (nastaveni.stav === "chyba") return undefined;
    const vlastni = new Map<string, number | null>();
    // Ruční oprava mívá v repairId cokoli; dotaz s neplatným uuid by spadl celý.
    const ids = [...new Set(opravy.map((o) => o.repairId).filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))];
    if (ids.length > 0) {
      if (!supabase) return undefined;
      const { data, error } = await (supabase.from("repairs") as any).select("id, warranty_months").eq("service_id", serviceId).in("id", ids);
      if (error) return undefined;
      for (const r of data ?? []) vlastni.set(r.id, r.warranty_months);
    }
    const config = nastaveni.stav === "ok" ? (nastaveni.config as Record<string, unknown>) : null;
    return delkaZarukyOpravy(opravy, (id) => vlastni.get(id), jeZakazkaFirmy(ico), nastaveniZarukyZConfigu(config));
  } catch {
    return undefined;
  }
}
