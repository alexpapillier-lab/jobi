import { useEffect, useState } from "react";
import { nactiServiceConfig } from "../lib/serviceSettingsSync";
import { splatnostDni, VYCHOZI_SPLATNOST_DNI } from "../lib/splatnost";

/** Výchozí splatnost faktur servisu ve dnech (Nastavení → Fakturace a DPH). Do načtení a při chybě 14. */
export function useSplatnostDni(activeServiceId: string | null): number {
  const [dni, setDni] = useState(VYCHOZI_SPLATNOST_DNI);
  useEffect(() => {
    setDni(VYCHOZI_SPLATNOST_DNI);
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (!zruseno && r.stav === "ok") setDni(splatnostDni(r.config));
    });
    return () => {
      zruseno = true;
    };
  }, [activeServiceId]);
  return dni;
}
