import type { PerformedRepair } from "../components/orders/types";
import type { QuoteItem } from "./portal";

/**
 * Provedené opravy po schválení nabídky.
 *
 * Nabídka zná jen to, co vidí zákazník. Položka, která na zakázce už byla, si
 * proto nechá údaje servisu: kdo a kdy ji přidal, příznak „nabídnuto navíc“
 * (odměny), účet technika (statistiky) a to, že vznikla ze stopek (jinak by
 * se naměřený čas dal přidat podruhé).
 *
 * Opravy, které v nabídce nejsou, schválený rozpis nahradí – kromě těch, které
 * na zakázku přibyly až po odeslání nabídky. O nich zákazník nerozhodoval
 * a dřív beze slova zmizely.
 */
export function opravyZNabidky(
  polozky: QuoteItem[],
  puvodni: PerformedRepair[],
  odeslanoAt: string | null | undefined,
): PerformedRepair[] {
  const podleId = new Map(puvodni.map((r) => [r.id, r]));
  const schvalene = polozky.map((i): PerformedRepair => {
    const drive = podleId.get(i.id);
    return {
      ...drive,
      id: i.id,
      name: i.name,
      type: i.type ?? "manual",
      hodiny: i.hodiny,
      sazba: i.sazba,
      technik: i.technik,
      // Účet platí jen k témuž jménu.
      technikUserId: drive && (drive.technik ?? "") === (i.technik ?? "") ? drive.technikUserId : undefined,
      repairId: i.repairId,
      price: i.price,
      costs: i.costs,
      estimatedTime: i.estimatedTime,
      productIds: i.productIds,
    };
  });
  const vNabidce = new Set(polozky.map((i) => i.id));
  const odeslano = odeslanoAt ? Date.parse(odeslanoAt) : NaN;
  const pozdejsi = puvodni.filter((r) => !vNabidce.has(r.id) && !!r.pridanoAt && Date.parse(r.pridanoAt) > odeslano);
  return [...schvalene, ...pozdejsi];
}
