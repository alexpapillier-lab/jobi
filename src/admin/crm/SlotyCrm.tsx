/**
 * Komponenty CRM pro sloty profilu servisu (src/admin/servis/crmSloty.ts, proud B).
 * Všechny mají props CrmSlotProps { serviceId, nazev, ted, obnov }; data Owneru
 * (souhrn servisu, nároky, chyby) berou z usePropojeniCrm v AdminApp.
 * Registrace je v crm/sloty.ts.
 */
import { useMemo, useState } from "react";
import { MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import type { CrmSlotProps } from "../servis/crmSloty";
import { Nabidka } from "../ui";
import { ulozZakaznika, useCrm, type Vysledek } from "./data";
import { denPraha } from "./model";
import { useKlic } from "./pomocne";
import { StavCrm } from "./prvky";
import { PanelCrmServisu } from "./PanelCrmServisu";
import { Kontakty } from "./Kontakty";
import { Poznamky, UkolyCile, FormularUkolu } from "./PoznamkyUkoly";
import { FormularPrilezitosti, PrilezitostiServisu } from "./Prilezitosti";
import { CasovaOsa } from "./CasovaOsa";
import { useZdrojeOwneru } from "./ukoly";

const nazevModulu = (m: string) => MODULE_LABELS[m] ?? m;
const useZajemceServisu = (serviceId: string) => useCrm().zajemci.find((z) => z.serviceId === serviceId)?.id ?? null;

/** Slot „akce“: rychlé CRM akce v hlavičce profilu. */
export function CrmAkce({ serviceId }: CrmSlotProps) {
  const crm = useCrm();
  const [dialog, setDialog] = useState<"ukol" | "prilezitost" | null>(null);
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const z = crm.zakaznici.find((x) => x.serviceId === serviceId) ?? null;
  const kontaktDnes = async () => {
    const dnes = denPraha(new Date());
    const r = await ulozZakaznika(serviceId, { posledni_kontakt: dnes, ...(z?.dalsiKontakt && z.dalsiKontakt <= dnes ? { dalsi_kontakt: null } : {}) }, z?.verze ?? null, klic);
    novyKlic(); setV(r);
  };
  if (crm.nenasazeno) return null;
  return (
    <>
      <Nabidka popis="CRM akce" tlacitko="CRM">
        <button type="button" className="ow-menu-polozka" onClick={() => setDialog("ukol")}>Nový úkol</button>
        <button type="button" className="ow-menu-polozka" onClick={() => setDialog("prilezitost")}>Nová příležitost</button>
        <button type="button" className="ow-menu-polozka" onClick={() => void kontaktDnes()} title="Zapíše dnešní datum jako poslední kontakt (nic se neposílá)">Kontakt proběhl dnes</button>
      </Nabidka>
      {v && <span className="crm-akce-vysledek" role={v.ok ? "status" : "alert"} data-ton={v.ok ? "ok" : "problem"}>{v.ok ? "Kontakt zapsán" : v.zprava}</span>}
      {dialog === "ukol" && <FormularUkolu vychozi={{ serviceId }} onZavrit={() => setDialog(null)} />}
      {dialog === "prilezitost" && <FormularPrilezitosti serviceId={serviceId} onZavrit={() => setDialog(null)} />}
    </>
  );
}

/** Slot „stav“: CRM profil zákazníka a kontaktní osoby. */
export function CrmStavSlot({ serviceId }: CrmSlotProps) {
  const crm = useCrm();
  return (
    <>
      <StavCrm nenasazeno={crm.nenasazeno} chyba={crm.chyba} obnov={() => void crm.obnov()} />
      <div className="crm-dva" style={{ marginBottom: 0 }}>
        <PanelCrmServisu serviceId={serviceId} />
        <Kontakty cil={{ serviceId }} />
      </div>
    </>
  );
}

/** Slot „poznamky“: interní poznámky (připnuté nahoře), včetně poznámek z propojeného zájemce. */
export function CrmPoznamkySlot({ serviceId }: CrmSlotProps) {
  return <Poznamky serviceId={serviceId} zajemceId={useZajemceServisu(serviceId)} />;
}

/** Slot „ukoly“: otevřené úkoly servisu (a propojeného zájemce). */
export function CrmUkolySlot({ serviceId }: CrmSlotProps) {
  return <UkolyCile serviceId={serviceId} zajemceId={useZajemceServisu(serviceId)} />;
}

/** Slot „prilezitosti“: ruční příležitosti a objektivní signály z dat Owneru. */
export function CrmPrilezitostiSlot({ serviceId }: CrmSlotProps) {
  const { data, souhrny } = useZdrojeOwneru();
  const souhrn = useMemo(() => souhrny.find((s) => s.id === serviceId) ?? null, [souhrny, serviceId]);
  return <PrilezitostiServisu serviceId={serviceId} souhrn={souhrn} data={data} />;
}

/** Slot „historie“: jednotná časová osa zákazníka (včetně Owner Audit Trail). */
export function CrmHistorieSlot({ serviceId }: CrmSlotProps) {
  const { data } = useZdrojeOwneru();
  const chyby = useMemo(() => (data?.chyby ?? []).filter((c) => c.service_id === serviceId), [data, serviceId]);
  return <CasovaOsa serviceId={serviceId} zajemceId={useZajemceServisu(serviceId)} chyby={chyby} nazevModulu={nazevModulu} />;
}
