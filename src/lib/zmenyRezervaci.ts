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
