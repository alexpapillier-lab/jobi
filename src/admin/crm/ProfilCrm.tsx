/**
 * Záložka „CRM a historie“ v detailu servisu: CRM profil, kontaktní osoby,
 * příležitosti, poznámky a úkoly a jednotná časová osa. Samostatná komponenta –
 * nový detail servisu (proud B) ji vloží jedním řádkem.
 *
 * API: <ProfilCrm id={serviceId} souhrn={SouhrnServisu} data={AdminData} detail={DetailData?} />
 */
import { useMemo } from "react";
import { MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import type { AdminData, DetailData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { useCrm } from "./data";
import { StavCrm } from "./prvky";
import { PanelCrmServisu } from "./PanelCrmServisu";
import { Kontakty } from "./Kontakty";
import { PrilezitostiServisu } from "./Prilezitosti";
import { PoznamkyUkoly } from "./PoznamkyUkoly";
import { CasovaOsa } from "./CasovaOsa";

const nazevModulu = (m: string) => MODULE_LABELS[m] ?? m;

export function ProfilCrm({ id, souhrn, data, detail }: { id: string; souhrn: SouhrnServisu; data: AdminData; detail?: Pick<DetailData, "spotreba" | "zalozen"> | null }) {
  const crm = useCrm();
  const zajemceId = crm.zajemci.find((z) => z.serviceId === id)?.id ?? null;
  const chyby = useMemo(() => data.chyby.filter((c) => c.service_id === id), [data.chyby, id]);
  const spotreba = detail?.spotreba ?? null;
  const sms = useMemo(() => (spotreba?.smsZapnuto ? { segmenty: spotreba.smsSegmenty, limit: spotreba.smsLimit } : null), [spotreba]);
  return (
    <div className="crm-profil">
      <StavCrm nenasazeno={crm.nenasazeno} chyba={crm.chyba} obnov={() => void crm.obnov()} />
      <div className="crm-dva">
        <div className="crm-sloupec-sekci">
          <PanelCrmServisu serviceId={id} zalozen={detail?.zalozen ?? null} />
          <Kontakty cil={{ serviceId: id }} />
          <PrilezitostiServisu serviceId={id} souhrn={souhrn} data={data} sms={sms} />
        </div>
        <div className="crm-sloupec-sekci">
          <PoznamkyUkoly serviceId={id} zajemceId={zajemceId} kompaktni />
        </div>
      </div>
      <CasovaOsa serviceId={id} zajemceId={zajemceId} chyby={chyby} nazevModulu={nazevModulu} />
    </div>
  );
}
