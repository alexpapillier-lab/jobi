/**
 * Sekce Obchod (Customer CRM): Zájemci, Úkoly, Příležitosti, Audit změn.
 * Na telefonu se části přepínají společnou podnavigací sekce (AdminApp → PodnavigaceSekce).
 *
 * API: <ObchodObrazovka cesta=… souhrny=… data=… />
 */
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import type { Cesta } from "../smerovani";
import { Zajemci } from "./Zajemci";
import { UkolyPrehled } from "./UkolyPrehled";
import { PrilezitostiPrehled } from "./Prilezitosti";
import { AuditZmen } from "./AuditZmen";

export function ObchodObrazovka({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const cast = cesta.cast ?? "zajemci";
  return (
    <>
      {/* Přepínač částí na telefonu je společný pro všechny sekce (PodnavigaceSekce v AdminApp). */}
      {cast === "ukoly" ? <UkolyPrehled cesta={cesta} souhrny={souhrny} />
        : cast === "prilezitosti" ? <PrilezitostiPrehled souhrny={souhrny} data={data} />
        : cast === "audit" ? <AuditZmen cesta={cesta} souhrny={souhrny} />
        : <Zajemci cesta={cesta} souhrny={souhrny} />}
    </>
  );
}
