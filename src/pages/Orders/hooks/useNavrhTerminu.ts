import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { loadServiceConfig } from "../../../lib/serviceSettingsSync";
import {
  nastaveniNavrhuZConfigu,
  spocitejNavrh,
  vzorekZRadku,
  type NastaveniNavrhuTerminu,
  type NavrhTerminu,
  type VzorekTerminu,
} from "../../../lib/navrhTerminu";
import type { DeviceRow } from "../typy";

/** Vzorky se mezi otevřeními okna Nová zakázka drží 10 minut (stačí jeden dotaz na pár příjmů). */
const PLATNOST_MS = 10 * 60_000;
const cache = new Map<string, { kdy: number; vzorky: VzorekTerminu[] }>();

async function nactiVzorky(serviceId: string): Promise<VzorekTerminu[]> {
  const c = cache.get(serviceId);
  if (c && Date.now() - c.kdy < PLATNOST_MS) return c.vzorky;
  if (!supabase) return [];
  const { data, error } = await (supabase as any).rpc("navrh_terminu_vzorky", { p_service_id: serviceId });
  // Funkce ještě není nasazená nebo selhala: návrh se prostě neukáže.
  if (error || !Array.isArray(data)) return [];
  const vzorky = data.map((r: Record<string, unknown>) => vzorekZRadku(r)).filter((v: VzorekTerminu | null): v is VzorekTerminu => v !== null);
  cache.set(serviceId, { kdy: Date.now(), vzorky });
  return vzorky;
}

/**
 * Návrh termínu dokončení pro okno Nová zakázka (src/lib/navrhTerminu.ts).
 * Načítá se až při otevření okna; vypnutý návrh nic nenačítá.
 */
export function useNavrhTerminu(serviceId: string | null, otevreno: boolean) {
  const [nastaveni, setNastaveni] = useState<NastaveniNavrhuTerminu | null>(null);
  const [vzorky, setVzorky] = useState<VzorekTerminu[]>([]);

  useEffect(() => {
    if (!otevreno || !serviceId) return;
    let zruseno = false;
    void (async () => {
      const config = await loadServiceConfig(serviceId);
      if (zruseno) return;
      const n = nastaveniNavrhuZConfigu(config);
      setNastaveni(n);
      if (!n.zapnuto) return;
      const v = await nactiVzorky(serviceId);
      if (!zruseno) setVzorky(v);
    })().catch(() => {});
    return () => { zruseno = true; };
  }, [serviceId, otevreno]);

  return useCallback((dev: DeviceRow): NavrhTerminu | null => {
    if (!nastaveni?.zapnuto || vzorky.length === 0) return null;
    const planned = dev.plannedRepairs ?? [];
    return spocitejNavrh(
      {
        typ: dev.deviceType ?? null,
        model: dev.deviceLabel,
        opravaNazvy: planned.filter((r) => r.type !== "hourly").map((r) => r.name).filter(Boolean),
        opravaId: planned.map((r) => r.repairId).filter((x): x is string => !!x),
        pozadavek: (dev.requestedRepair ?? "").split("\n")[0],
      },
      vzorky,
      nastaveni.kalendar,
    );
  }, [nastaveni, vzorky]);
}
