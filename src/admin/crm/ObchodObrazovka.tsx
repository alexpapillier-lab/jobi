/**
 * Sekce Obchod (Customer CRM): Zájemci, Úkoly, Příležitosti, Audit změn.
 * Na telefonu přepínání částí záložkami (postranní panel ukazuje jen sekci).
 *
 * API: <ObchodObrazovka cesta=… souhrny=… data=… />
 */
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { CASTI, sestavHash, type Cesta } from "../smerovani";
import { Zajemci } from "./Zajemci";
import { UkolyPrehled } from "./UkolyPrehled";
import { PrilezitostiPrehled } from "./Prilezitosti";
import { AuditZmen } from "./AuditZmen";

export function ObchodObrazovka({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const cast = cesta.cast ?? "zajemci";
  return (
    <>
      <nav className="ow-tabs ow-jen-mobil crm-casti" aria-label="Části obchodu">
        {CASTI.obchod.map((c) => <a key={c.id} className="ow-tab" href={sestavHash({ sekce: "obchod", cast: c.id })} aria-current={cast === c.id ? "page" : undefined}>{c.nazev}</a>)}
      </nav>
      {cast === "ukoly" ? <UkolyPrehled cesta={cesta} souhrny={souhrny} />
        : cast === "prilezitosti" ? <PrilezitostiPrehled souhrny={souhrny} data={data} />
        : cast === "audit" ? <AuditZmen cesta={cesta} souhrny={souhrny} />
        : <Zajemci cesta={cesta} souhrny={souhrny} />}
    </>
  );
}
