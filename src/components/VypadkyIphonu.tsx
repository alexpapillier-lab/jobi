import { useEffect, useRef, useState } from "react";
import { useBranches } from "../context/BranchContext";
import { nactiBrany, type StavBrany } from "../lib/smsIphone";
import { zaznamyTestFlightu, PREDPONA_TESTFLIGHT } from "../lib/smsTestFlight";
import { nactiVypadky, zaznamyVypadku, PREDPONA_VYPADKU } from "../lib/smsVypadky";
import { useHistorieHlasek, zapisTrvaleHlasky } from "../lib/historieHlasek";
import { pridejZavrene, zavrenaZUloziste } from "../lib/oznameni";

const INTERVAL_MS = 60_000;
/** Platnost aplikace se mění po dnech. */
const INTERVAL_PLATNOSTI_MS = 60 * 60_000;
const KLIC_PRECTENYCH = "jobi.iphone-vypadky.prectene";
const nactiUlozene = () => { try { return localStorage.getItem(KLIC_PRECTENYCH); } catch { return null; } };

/**
 * Výpadek iPhonu pro SMS a končící zkušební verze jeho aplikace ve zvonku Oznámení (jen vlastník a správci; e-mail
 * posílá server). Nic nevykresluje, zapojené v AppLayout pro otevřený servis.
 * Přečtené si pamatuje prohlížeč, po obnovení stránky už se nepočítají jako nové.
 */
export function VypadkyIphonu({ serviceId }: { serviceId: string | null }) {
  const { neprectene } = useHistorieHlasek();
  const { branches } = useBranches();
  const [brany, setBrany] = useState<StavBrany[]>([]);
  const vypadkyIds = useRef<string[]>([]);
  const platnostIds = useRef<string[]>([]);

  // Otevřený zvonek = přečteno.
  useEffect(() => {
    const ukazane = [...vypadkyIds.current, ...platnostIds.current];
    if (neprectene > 0 || !ukazane.length) return;
    try {
      let raw = nactiUlozene();
      const uz = zavrenaZUloziste(raw);
      const nove = ukazane.filter((id) => !uz.has(id));
      if (!nove.length) return;
      for (const id of nove) raw = pridejZavrene(raw, id);
      localStorage.setItem(KLIC_PRECTENYCH, raw ?? "[]");
    } catch { /* soukromý režim – jen do zavření okna */ }
  }, [neprectene]);

  useEffect(() => {
    const zaznamy = zaznamyTestFlightu(brany, (id) => branches.find((p) => p.id === id)?.name);
    platnostIds.current = zaznamy.map((z) => z.id);
    zapisTrvaleHlasky(PREDPONA_TESTFLIGHT, zaznamy, zavrenaZUloziste(nactiUlozene()));
  }, [brany, branches]);

  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    let neptatSe = false;
    let dalsiPlatnost = 0;
    const nacti = async () => {
      if (neptatSe || document.visibilityState !== "visible") return;
      try {
        const vypadky = await nactiVypadky(serviceId);
        if (zruseno) return;
        neptatSe = vypadky === null;
        const zaznamy = (vypadky ?? []).flatMap(zaznamyVypadku);
        vypadkyIds.current = zaznamy.map((z) => z.id);
        zapisTrvaleHlasky(PREDPONA_VYPADKU, zaznamy, zavrenaZUloziste(nactiUlozene()));
        // Až po výpadcích: ty říkají, jestli je člověk správce a servis má telefon.
        if (neptatSe || Date.now() < dalsiPlatnost) return;
        const b = await nactiBrany(serviceId);
        if (zruseno) return;
        dalsiPlatnost = Date.now() + INTERVAL_PLATNOSTI_MS;
        setBrany(b);
      } catch {
        // Výpadek spojení: nechá se poslední známý stav.
      }
    };
    const poZmene = () => { neptatSe = false; dalsiPlatnost = 0; void nacti(); };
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
      vypadkyIds.current = [];
      setBrany([]);
      zapisTrvaleHlasky(PREDPONA_VYPADKU, [], new Set());
    };
  }, [serviceId]);

  return null;
}
