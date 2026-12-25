type Oprava = { id: string; productIds?: string[] };

const dily = (o: Oprava | undefined) => [...(o?.productIds ?? [])].sort().join("|");

/** Co udělat s rezervacemi dílů, když se seznam oprav zakázky nahradí jiným. */
export function zmenyRezervaci<T extends Oprava>(pred: readonly T[], po: readonly T[]): { uvolnit: string[]; rezervovat: T[] } {
  const drive = new Map(pred.map((o) => [o.id, o]));
  const nove = new Map(po.map((o) => [o.id, o]));
  return {
    uvolnit: pred.filter((o) => dily(o) !== "" && dily(o) !== dily(nove.get(o.id))).map((o) => o.id),
    rezervovat: po.filter((o) => dily(o) !== "" && dily(o) !== dily(drive.get(o.id))),
  };
}

/**
 * Změna dílů u jedné opravy, která na zakázce už je.
 *
 * Díl, který se ze skladu už odečetl (zakázka byla dokončená), se znovu
 * nerezervuje – odečetl by se podruhé. Uvolňuje se jen, když nějaký díl ubyl;
 * RPC pak zruší živé rezervace celé opravy, takže se zbylé založí znovu.
 */
export function zmenaDiluOpravy(
  pred: readonly string[],
  po: readonly string[],
  odectene: ReadonlySet<string>,
): { uvolnit: boolean; rezervovat: string[] } {
  const uvolnit = pred.some((id) => !po.includes(id));
  return { uvolnit, rezervovat: po.filter((id) => !odectene.has(id) && (uvolnit || !pred.includes(id))) };
}
