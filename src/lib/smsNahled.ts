/**
 * Náhled SMS tak, jak skutečně odejde: stejná funkce jako na serveru
 * (`rozborSms` z `_shared/sms.ts`) – podpis servisu, STOP v první zprávě,
 * GSM-7 / rozšířené znaky / Unicode a počet segmentů.
 */
import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { loadServiceConfig } from "./serviceSettingsSync";
export { rozborSms, hlaskaPrilisDlouha, DOVETEK_STOP, type RozborSms } from "../../supabase/functions/_shared/sms";

/** Název servisu do SMS: obchodní název z údajů firmy, jinak název servisu (jako server). */
export function useNazevServisuProSms(serviceId: string | null | undefined): string | null {
  const [nazev, setNazev] = useState<string | null>(null);
  useEffect(() => {
    if (!serviceId || !supabase) return;
    let zruseno = false;
    const client = supabase;
    void (async () => {
      const [config, servis] = await Promise.all([
        loadServiceConfig(serviceId).catch(() => null),
        client.from("services").select("name").eq("id", serviceId).maybeSingle(),
      ]);
      const zFirmy = typeof config?.companyData?.name === "string" ? config.companyData.name.trim() : "";
      const jmeno = (servis.data as { name?: unknown } | null)?.name;
      const zeServisu = typeof jmeno === "string" ? jmeno.trim() : "";
      if (!zruseno) setNazev(zFirmy || zeServisu);
    })();
    return () => { zruseno = true; };
  }, [serviceId]);
  return nazev;
}
