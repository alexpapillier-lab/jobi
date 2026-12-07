import { useEffect, useState } from "react";
import { loadServiceConfig, subscribeServiceConfig } from "../lib/serviceSettingsSync";
import { rezimZConfigu, type RezimStrankovani } from "../pages/Orders/serverovySeznam";

/**
 * Režim seznamu zakázek (service_settings.config.serverove_strankovani).
 * Výchozí „vypnuto“ = seznam jako dřív. Změna v configu se projeví hned.
 */
export function useRezimStrankovani(serviceId: string | null): RezimStrankovani {
  const [rezim, setRezim] = useState<RezimStrankovani>("vypnuto");
  useEffect(() => {
    if (!serviceId) { setRezim("vypnuto"); return; }
    let zruseno = false;
    // Do načtení configu platí „vypnuto“: radši na chvíli starý seznam než prázdný.
    setRezim("vypnuto");
    void loadServiceConfig(serviceId).then((config) => {
      if (!zruseno) setRezim(rezimZConfigu(config));
    });
    const odhlasit = subscribeServiceConfig(serviceId, (config) => setRezim(rezimZConfigu(config)), "serverove_strankovani");
    return () => { zruseno = true; odhlasit(); };
  }, [serviceId]);
  return rezim;
}
