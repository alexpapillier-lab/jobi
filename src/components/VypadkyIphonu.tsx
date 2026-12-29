import { useEffect, useRef } from "react";
import { nactiVypadky, zaznamyVypadku, PREDPONA_VYPADKU } from "../lib/smsVypadky";
import { useHistorieHlasek, zapisTrvaleHlasky } from "../lib/historieHlasek";
import { pridejZavrene, zavrenaZUloziste } from "../lib/oznameni";

const INTERVAL_MS = 60_000;
const KLIC_PRECTENYCH = "jobi.iphone-vypadky.prectene";
const nactiUlozene = () => { try { return localStorage.getItem(KLIC_PRECTENYCH); } catch { return null; } };

/**
 * Výpadek iPhonu pro SMS ve zvonku Oznámení (jen vlastník a správci; e-mail
 * posílá server). Nic nevykresluje, zapojené v AppLayout pro otevřený servis.
 * Přečtené si pamatuje prohlížeč, po obnovení stránky už se nepočítají jako nové.
 */
export function VypadkyIphonu({ serviceId }: { serviceId: string | null }) {
  const { neprectene } = useHistorieHlasek();
  const ukazane = useRef<string[]>([]);

  // Otevřený zvonek = přečteno.
  useEffect(() => {
    if (neprectene > 0 || !ukazane.current.length) return;
    try {
      let raw = nactiUlozene();
      const uz = zavrenaZUloziste(raw);
      const nove = ukazane.current.filter((id) => !uz.has(id));
      if (!nove.length) return;
      for (const id of nove) raw = pridejZavrene(raw, id);
      localStorage.setItem(KLIC_PRECTENYCH, raw ?? "[]");
    } catch { /* soukromý režim – jen do zavření okna */ }
  }, [neprectene]);

  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    let neptatSe = false;
    const nacti = async () => {
      if (neptatSe || document.visibilityState !== "visible") return;
      try {
        const vypadky = await nactiVypadky(serviceId);
        if (zruseno) return;
        neptatSe = vypadky === null;
        const zaznamy = (vypadky ?? []).flatMap(zaznamyVypadku);
        ukazane.current = zaznamy.map((z) => z.id);
        zapisTrvaleHlasky(PREDPONA_VYPADKU, zaznamy, zavrenaZUloziste(nactiUlozene()));
      } catch {
        // Výpadek spojení: nechá se poslední známý stav.
      }
    };
    const poZmene = () => { neptatSe = false; void nacti(); };
    const onViditelnost = () => void nacti();
    void nacti();
    const id = window.setInterval(() => void nacti(), INTERVAL_MS);
    document.addEventListener("visibilitychange", onViditelnost);
    window.addEventListener("jobi:sms-telefon", poZmene);
    return () => {
      zruseno = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onViditelnost);
      window.removeEventListener("jobi:sms-telefon", poZmene);
      // Jiný servis: cizí výpadek ve zvonku nezůstane.
      ukazane.current = [];
      zapisTrvaleHlasky(PREDPONA_VYPADKU, [], new Set());
    };
  }, [serviceId]);

  return null;
}
