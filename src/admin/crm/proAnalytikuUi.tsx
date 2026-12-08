/** Zdraví zákazníků s daty CRM (požadavky) a akcí „Nový úkol“ přímo z karty servisu. */
import type { ComponentProps } from "react";
import { Zdravi } from "../rust/Zdravi";
import { CrmAkce } from "./SlotyCrm";
import { useVstupCrm } from "./proAnalytiku";

export function ZdraviSCrm(p: Omit<ComponentProps<typeof Zdravi>, "crm" | "akceCrm">) {
  const crm = useVstupCrm();
  const ted = p.data.nacteno ?? new Date();
  return <Zdravi {...p} crm={crm} akceCrm={crm ? (s) => <CrmAkce serviceId={s.id} nazev={s.nazev} ted={ted} obnov={() => undefined} /> : undefined} />;
}
