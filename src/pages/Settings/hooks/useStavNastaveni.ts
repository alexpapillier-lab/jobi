import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { isJobiDocsRunning } from "../../../lib/jobidocs";
import { TABULKA_SABLON } from "../../../lib/sablonyDokumentuWeb";
import { rootOwnerId } from "../../../lib/rootOwner";
import { polozkyZaciname, stavPodsekci, type PolozkaZaciname, type StavPodsekci } from "../stavNastaveni";
import type { Viditelnost } from "../strukturaNastaveni";
import type { PolePovinna } from "../povinnaPoleFirmy";

/**
 * Načte, co stav nastavení potřebuje navíc oproti tomu, co už Settings.tsx
 * drží (firemní údaje, sazba, SMS číslo): počet lidí v týmu, JobiDocs
 * (desktop) a uložené šablony dokumentů (web). Jen čtení.
 */
export function useStavNastaveni({
  activeServiceId,
  companyData,
  hodinovaSazba,
  smsCislo,
  viditelnost,
}: {
  activeServiceId: string | null;
  companyData: PolePovinna & { bankAccount?: string; iban?: string };
  hodinovaSazba: string;
  smsCislo: boolean;
  viditelnost: Viditelnost;
}): { polozky: PolozkaZaciname[]; stav: StavPodsekci } {
  const [clenu, setClenu] = useState<number | null>(null);
  const [jobiDocsBezi, setJobiDocsBezi] = useState(false);
  const [sablonyUlozene, setSablonyUlozene] = useState(false);
  const desktop = viditelnost.desktop;

  useEffect(() => {
    setClenu(null);
    if (!activeServiceId || !supabase || !viditelnost.isAdmin) return;
    let zruseno = false;
    // Stejný dotaz jako karta První kroky: skryté členství majitele aplikace se nepočítá.
    let dotaz = (supabase.from("service_memberships") as any)
      .select("user_id", { count: "exact", head: true })
      .eq("service_id", activeServiceId)
      .eq("skryty", false);
    const root = rootOwnerId();
    if (root) dotaz = dotaz.neq("user_id", root);
    void dotaz.then(({ count }: { count: number | null }) => { if (!zruseno) setClenu(count ?? 1); }, () => {});
    return () => { zruseno = true; };
  }, [activeServiceId, viditelnost.isAdmin]);

  useEffect(() => {
    if (!desktop) return;
    let zruseno = false;
    const zjisti = () => { void isJobiDocsRunning().then((ok) => { if (!zruseno) setJobiDocsBezi(ok); }); };
    zjisti();
    const t = window.setInterval(zjisti, 15_000);
    return () => { zruseno = true; window.clearInterval(t); };
  }, [desktop]);

  useEffect(() => {
    setSablonyUlozene(false);
    if (desktop || !activeServiceId || !supabase) return;
    let zruseno = false;
    const zjisti = () => {
      void (supabase!.from(TABULKA_SABLON) as any)
        .select("service_id", { count: "exact", head: true })
        .eq("service_id", activeServiceId)
        .then(({ count }: { count: number | null }) => { if (!zruseno) setSablonyUlozene((count ?? 0) > 0); }, () => {});
    };
    zjisti();
    // Editor šablon je vedle v Nastavení – po návratu do okna se stav přečte znovu.
    window.addEventListener("focus", zjisti);
    return () => { zruseno = true; window.removeEventListener("focus", zjisti); };
  }, [desktop, activeServiceId]);

  return useMemo(() => {
    const polozky = polozkyZaciname({
      firma: companyData,
      hodinovaSazba,
      clenu,
      smsCislo,
      desktop,
      jobiDocsBezi,
      sablonyUlozene,
      viditelnost,
    });
    return { polozky, stav: stavPodsekci(polozky) };
  }, [companyData, hodinovaSazba, clenu, smsCislo, desktop, jobiDocsBezi, sablonyUlozene, viditelnost]);
}
