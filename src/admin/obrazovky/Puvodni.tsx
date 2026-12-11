/**
 * Obrazovky, které zatím používají původní panely Owner beze změny funkcí.
 * Každá má vlastní adresu; přepracování přijde po etapách (jobi-interni:docs/OWNER_2.md).
 */
import type { ReactNode } from "react";
import { EntitlementsPanel } from "../../pages/Settings/EntitlementsPanel";
import { ErrorLogsPanel } from "../../pages/Settings/ErrorLogsPanel";
import { FakturyJobiPanel } from "../../pages/Settings/FakturyJobiPanel";
import { FinanceJobiPanel } from "../../pages/Settings/FinanceJobiPanel";
import { PlatbyServisuPanel } from "../../pages/Settings/PlatbyServisuPanel";
import { PrepravaDpdPanel } from "../../pages/Settings/PrepravaDpdPanel";
import { PrepravaPplPanel } from "../../pages/Settings/PrepravaPplPanel";
import { ProvizePanel } from "../../pages/Settings/ProvizePanel";
import { SmsPoolPanel } from "../../pages/Settings/SmsPoolPanel";
import { SpotrebaPanel } from "../../pages/Settings/SpotrebaPanel";
import { CASTI, type Sekce } from "../smerovani";

type ServisProPanel = { service_id: string; service_name: string };

const POPIS: Record<string, string> = {
  "penize/platby": "Kdo má tento měsíc zaplatit, kdo zaplatil a kdo čeká na ověření.",
  "penize/faktury": "Vystavené doklady, fakturační údaje a tarify servisů.",
  "penize/provize": "Servisy, které platí podílem z dokončených zakázek.",
  "provoz/chyby": "Chyby hlášené aplikací ze všech servisů.",
  "provoz/sms": "Sdílená čísla, kapacita, kolize a zadržené zprávy.",
  "provoz/spotreba": "Úložiště a SMS po servisech.",
  "nastaveni/fakturace": "Příjmy, automat fakturace, nespárované platby a export pro účetnictví.",
  "nastaveni/moduly": "Nároky na moduly napříč všemi servisy.",
  "nastaveni/doprava": "Zapnutí přepravy DPD a PPL jednotlivým servisům.",
};

export function PuvodniPanel({ sekce, cast, servisy }: { sekce: Sekce; cast: string; servisy: ServisProPanel[] }) {
  const klic = `${sekce}/${cast}`;
  const panely: Record<string, ReactNode> = {
    "penize/platby": <PlatbyServisuPanel />,
    "penize/faktury": <FakturyJobiPanel />,
    "penize/provize": <ProvizePanel services={servisy} />,
    "provoz/chyby": <ErrorLogsPanel />,
    "provoz/sms": <SmsPoolPanel />,
    "provoz/spotreba": <SpotrebaPanel />,
    "nastaveni/fakturace": <FinanceJobiPanel />,
    "nastaveni/moduly": <EntitlementsPanel services={servisy} />,
    "nastaveni/doprava": <><PrepravaDpdPanel services={servisy} /><PrepravaPplPanel services={servisy} /></>,
  };
  return (
    <>
      <div className="ow-head"><div><h1>{CASTI[sekce].find((c) => c.id === cast)?.nazev}</h1><p>{POPIS[klic]}</p></div></div>
      <div className="ow-puvodni" key={klic}>{panely[klic]}</div>
    </>
  );
}
