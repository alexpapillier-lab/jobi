/**
 * Záruka na provedenou opravu (tickets.warranty_until).
 *
 * Datum zapisuje databáze při vydání zakázky (trigger
 * tickets_zaruka_opravy_pri_vydani, migrace 20260927150000); tady je
 * zrcadlo výpočtu pro testy a náhled a všechno, co se kolem záruky
 * zobrazuje – řádek v detailu, upozornění při zakládání reklamace.
 *
 * Výchozí délky: spotřebitel 24 měsíců (zákonná lhůta), firma 12. Firma se
 * pozná podle IČO na zakázce – stejně jako v triggeru. Servis si obojí
 * nastaví v Nastavení → Průběh zakázky → Reklamace a záruka, jednotlivá oprava z ceníku
 * může mít vlastní délku (repairs.warranty_months; 0 = bez záruky).
 */
import { tr } from "../i18n/preklad";
import { jazyk } from "../i18n/jazyk";
import { datumText } from "../i18n/format";

export * from "../../jobidocs/core/zaruka";

/** „RRRR-MM-DD…“ → místní půlnoc toho dne; nečitelné → null. */
function denZIso(iso: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((iso ?? "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** „2028-03-12“ → „12. 3. 2028“ (bez posunu časovým pásmem). */
export function formatDatumZaruky(iso: string | null | undefined): string {
  const d = denZIso(iso);
  return d ? `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}` : "";
}

export type StavZarukyOpravy = {
  /** Záruka ještě platí (poslední den včetně). */
  platna: boolean;
  /** Datum konce záruky, naformátované („12. 3. 2028“). */
  datum: string;
};

/** Stav záruky k dnešku; bez data (nevydáno, bez záruky) null. */
export function stavZarukyOpravy(warrantyUntil: string | null | undefined, dnes: Date = new Date()): StavZarukyOpravy | null {
  const konec = denZIso(warrantyUntil);
  if (!konec) return null;
  const dnesDen = new Date(dnes.getFullYear(), dnes.getMonth(), dnes.getDate());
  return {
    platna: dnesDen.getTime() <= konec.getTime(),
    datum: jazyk() === "cs" ? formatDatumZaruky(warrantyUntil) : datumText(konec, { day: "numeric", month: "short", year: "numeric" }),
  };
}

/** Text řádku v detailu zakázky. */
export function textZarukyOpravy(stav: StavZarukyOpravy): string {
  return stav.platna ? tr("Záruka na opravu do {datum}", { datum: stav.datum }) : tr("Záruka na opravu do {datum} – prošla", { datum: stav.datum });
}
