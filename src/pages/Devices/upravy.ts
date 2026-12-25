import { normalizujMesice } from "../../lib/zarukaOpravy";
import type { DevicesData, NodeKind, Repair, RepairDraft } from "./types";

/**
 * Stojí už vedle položky jiná stejného názvu? Databáze dvě nepovolí a jedna
 * taková by zablokovala uložení celého ceníku, tedy i pozdějších změn cen.
 */
export function jeNazevObsazeny(data: Pick<DevicesData, "brands" | "categories" | "models">, kind: NodeKind, parentId: string | null, name: string, krome?: string): boolean {
  const sourozenci: { id: string; name: string }[] =
    kind === "brand" ? data.brands
      : kind === "category" ? data.categories.filter((c) => c.brandId === parentId)
        : data.models.filter((m) => m.categoryId === parentId);
  const hledany = name.trim().toLowerCase();
  return sourozenci.some((x) => x.id !== krome && x.name.trim().toLowerCase() === hledany);
}

/**
 * Hodnoty z formuláře do opravy – jen pole, která uživatel od otevření
 * změnil. Cenu, kterou mezitím upravil kolega, by jinak vrátila zpět i pouhá
 * oprava popisu.
 */
export function pouzijKoncept(r: Repair, koncept: RepairDraft, puvodni: RepairDraft | null): Repair {
  const zmeneno = (k: keyof RepairDraft) => !puvodni || JSON.stringify(koncept[k]) !== JSON.stringify(puvodni[k]);
  const modelIds = zmeneno("modelIds") ? koncept.modelIds : r.modelIds;
  const skryte = zmeneno("hiddenModelIds") ? koncept.hiddenModelIds : r.publicHiddenModelIds ?? [];
  return {
    ...r,
    modelIds,
    name: zmeneno("name") ? koncept.name.trim() : r.name,
    price: zmeneno("price") ? parseFloat(koncept.price) || 0 : r.price,
    estimatedTime: zmeneno("time") ? parseInt(koncept.time) || 0 : r.estimatedTime,
    details: zmeneno("details") ? koncept.details.trim() : r.details,
    costs: zmeneno("costs") ? parseFloat(koncept.costs) || undefined : r.costs,
    warrantyMonths: zmeneno("warranty") ? normalizujMesice(koncept.warranty) : r.warrantyMonths,
    productIds: zmeneno("productIds") ? (koncept.productIds.length > 0 ? koncept.productIds : undefined) : r.productIds,
    // Výjimka nemá smysl u modelu, který k opravě už nepatří.
    publicHiddenModelIds: skryte.filter((mid) => modelIds.includes(mid)),
  };
}
