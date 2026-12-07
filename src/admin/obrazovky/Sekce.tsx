/**
 * Sekce, které zatím jen rozmisťují stávající panely Owner do záložek.
 * Panely samy se nemění – stejné funkce, jen každá na vlastní adrese.
 */
import type { ReactNode } from "react";
import { EntitlementsPanel } from "../../pages/Settings/EntitlementsPanel";
import { ErrorLogsPanel } from "../../pages/Settings/ErrorLogsPanel";
import { FakturyJobiPanel } from "../../pages/Settings/FakturyJobiPanel";
import { FinanceJobiPanel } from "../../pages/Settings/FinanceJobiPanel";
import { PlatbyServisuPanel } from "../../pages/Settings/PlatbyServisuPanel";
import { PrepravaDpdPanel } from "../../pages/Settings/PrepravaDpdPanel";
import { ProvizePanel } from "../../pages/Settings/ProvizePanel";
import { SmsPoolPanel } from "../../pages/Settings/SmsPoolPanel";
import { SpotrebaPanel } from "../../pages/Settings/SpotrebaPanel";
import { NAZEV_SEKCE, ZALOZKY, sestavHash, type Sekce } from "../smerovani";

type ServisProPanel = { service_id: string; service_name: string };

export function Zalozky({ sekce, aktivni, servis }: { sekce: Sekce; aktivni: string; servis?: string }) {
  return (
    <nav className="ad-zalozky" aria-label="Části obrazovky">
      {ZALOZKY[sekce].map((z) => (
        <a key={z.id} className="ad-zalozka" href={sestavHash({ sekce, servis, zalozka: z.id })} aria-current={aktivni === z.id ? "page" : undefined}>{z.nazev}</a>
      ))}
    </nav>
  );
}

function Obal({ sekce, popis, zalozka, children }: { sekce: Sekce; popis: string; zalozka?: string; children: ReactNode }) {
  return (
    <>
      <div className="ad-hlava"><div><h1>{NAZEV_SEKCE[sekce]}</h1><p>{popis}</p></div></div>
      {zalozka && <Zalozky sekce={sekce} aktivni={zalozka} />}
      <div className="ad-panel" key={zalozka}>{children}</div>
    </>
  );
}

export function Provize({ servisy }: { servisy: ServisProPanel[] }) {
  return <Obal sekce="provize" popis="Servisy, které platí podílem z dokončených zakázek."><ProvizePanel services={servisy} /></Obal>;
}

export function Finance({ zalozka = "prehled" }: { zalozka?: string }) {
  return (
    <Obal sekce="finance" popis="Co Jobi vydělává, co je vystavené a co kdo zaplatil." zalozka={zalozka}>
      {zalozka === "faktury" ? <FakturyJobiPanel /> : zalozka === "platby" ? <PlatbyServisuPanel /> : <FinanceJobiPanel />}
    </Obal>
  );
}

export function Provoz({ zalozka = "chyby" }: { zalozka?: string }) {
  return (
    <Obal sekce="provoz" popis="Co se v Jobi děje: chyby u servisů, SMS čísla a spotřeba." zalozka={zalozka}>
      {zalozka === "sms" ? <SmsPoolPanel /> : zalozka === "spotreba" ? <SpotrebaPanel /> : <ErrorLogsPanel />}
    </Obal>
  );
}

export function Platforma({ zalozka = "moduly", servisy }: { zalozka?: string; servisy: ServisProPanel[] }) {
  return (
    <Obal sekce="platforma" popis="Nastavení napříč všemi servisy." zalozka={zalozka}>
      {zalozka === "doprava" ? <PrepravaDpdPanel services={servisy} /> : <EntitlementsPanel services={servisy} />}
    </Obal>
  );
}
