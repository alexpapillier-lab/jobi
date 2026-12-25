import { useEffect, useState } from "react";
import { nactiConfigAzPujde, subscribeServiceConfig } from "../lib/serviceSettingsSync";

/**
 * Je pro servis zapnutý chat týmu? (`service_settings.config.chat`, výchozí
 * zapnuto – chat je zdarma, vypíná se jen tam, kde si lidé nepíšou.)
 *
 * Vlastní hook místo stavu ze Zakázek: chat visí nad celou aplikací (App),
 * ne nad jednou stránkou, a musí reagovat i na přepnutí v Nastavení bez
 * obnovení stránky – proto realtime odběr configu.
 */
export function useChatZapnuty(serviceId: string | null): boolean {
  const [zapnuto, setZapnuto] = useState(true);
  useEffect(() => {
    if (!serviceId) { setZapnuto(true); return; }
    const prestan = nactiConfigAzPujde(serviceId, (config) => {
      setZapnuto((config as { chat?: unknown } | null)?.chat !== false);
    });
    const odhlasit = subscribeServiceConfig(serviceId, (config) => {
      prestan();
      setZapnuto((config as { chat?: unknown } | null)?.chat !== false);
    }, "chat");
    return () => { prestan(); odhlasit(); };
  }, [serviceId]);
  return zapnuto;
}
