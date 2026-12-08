/**
 * Rychlé akce CRM mimo obrazovku Obchodu (proud I, bod 29): úkol z K vyřízení
 * se dá dokončit jedním kliknutím, bez otevírání úkolu a ukládání formuláře.
 * Zápis stejnou cestou jako zaškrtnutí v seznamu úkolů (RPC crm_ukol_uloz).
 */
import { useState } from "react";
import { ulozUkol } from "./data";
import { useKlic } from "./pomocne";

export function DokoncitUkol({ id, nazev }: { id: string; nazev: string }) {
  const [klic, novyKlic] = useKlic();
  const [ceka, setCeka] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const dokonci = async () => {
    if (ceka) return;
    setCeka(true);
    const r = await ulozUkol(id, { stav: "hotovo" }, klic);
    setCeka(false);
    if (r.ok) novyKlic();
    setChyba(r.ok ? null : r.zprava);
  };
  return (
    <button type="button" className="ow-btn" data-maly disabled={ceka} onClick={() => void dokonci()} aria-label={`Dokončit úkol „${nazev}“`} title={chyba ?? "Označit úkol jako hotový"} data-ton={chyba ? "problem" : undefined}>
      {ceka ? "Ukládám…" : chyba ? "Zkusit znovu" : "Hotovo"}
    </button>
  );
}
