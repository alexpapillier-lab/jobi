/**
 * Uloží položky dokladu tak, aby výpadek uprostřed nenechal doklad prázdný.
 *
 * Dřív se staré položky smazaly a nové se vložily druhým dotazem. Když mezi
 * tím spadlo spojení, zůstal koncept bez položek. Teď se stávající řádky
 * přepíšou jedním dotazem (projde celý, nebo vůbec) a přebytečné se smažou
 * až po něm.
 */
export async function ulozPolozkyDokladu(
  klient: { from: (tabulka: "invoice_items") => unknown },
  invoiceId: string,
  polozky: readonly Record<string, unknown>[],
): Promise<void> {
  const tabulka = () => klient.from("invoice_items") as any;
  const { data, error } = await tabulka().select("id").eq("invoice_id", invoiceId).order("sort_order").order("id");
  if (error) throw error;
  const stavajici = ((data ?? []) as { id: string }[]).map((r) => r.id);

  if (polozky.length > 0) {
    // Každý řádek má id: u smíšeného seznamu by chybějící id odešlo jako null.
    const radky = polozky.map((p, i) => ({ ...p, id: stavajici[i] ?? crypto.randomUUID() }));
    const { error: zapisErr } = await tabulka().upsert(radky, { onConflict: "id" });
    if (zapisErr) throw zapisErr;
  }
  const prebyva = stavajici.slice(polozky.length);
  if (prebyva.length > 0) {
    const { error: smazErr } = await tabulka().delete().in("id", prebyva);
    if (smazErr) throw smazErr;
  }
}
