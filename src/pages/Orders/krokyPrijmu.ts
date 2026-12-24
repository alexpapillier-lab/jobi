/**
 * Kroky příjmu zakázky v novém vzhledu: Zákazník → Zařízení → Další údaje.
 *
 * Formulář zůstává jedna stránka (zkušený člověk ji vyplní na jeden zátah
 * a průvodce po obrazovkách by ho zdržoval). Pruh kroků nad ním jen říká,
 * co už je vyplněné a co ještě brání založení, a kliknutím na krok tam
 * sjede. Stav se počítá ze stejných chyb, podle kterých se povoluje
 * tlačítko „Vytvořit zakázku“ – nic se nevaliduje podruhé.
 */
import { tr } from "../../i18n/preklad";
export type KrokPrijmu = {
  id: "zakaznik" | "zarizeni" | "dalsi";
  nazev: string;
  /** Co je v kroku vyplněné, krátce (jméno, počet zařízení…). */
  shrnuti: string | null;
  stav: "hotovo" | "chybi" | "nepovinne";
  /** Kam sjet – hodnota data-tour sekce ve formuláři. */
  cil: string;
};

type Koncept = {
  customerName?: string | null;
  customerPhone?: string | null;
  devices?: { deviceLabel?: string | null }[];
  diagnosticPhotosBefore?: string[];
};

export function krokyPrijmu(koncept: Koncept, chyby: Record<string, string>): KrokPrijmu[] {
  const klice = Object.keys(chyby).filter((k) => chyby[k]);
  const chybaZarizeni = klice.some((k) => k.startsWith("deviceLabel_"));
  const chybaZakaznika = klice.some((k) => !k.startsWith("deviceLabel_"));

  const jmeno = (koncept.customerName ?? "").trim();
  const telefon = (koncept.customerPhone ?? "").trim();
  const zarizeni = (koncept.devices ?? []).map((d) => (d.deviceLabel ?? "").trim());
  const vyplnena = zarizeni.filter(Boolean);
  const fotek = koncept.diagnosticPhotosBefore?.length ?? 0;

  return [
    {
      id: "zakaznik",
      nazev: tr("Zákazník"),
      shrnuti: jmeno || telefon || null,
      stav: !chybaZakaznika && (jmeno || telefon) ? "hotovo" : "chybi",
      cil: "nova-zakaznik",
    },
    {
      id: "zarizeni",
      nazev: tr("Zařízení", undefined, "jedno"),
      shrnuti: vyplnena.length === 0 ? null : vyplnena.length === 1 ? vyplnena[0] : tr("{pocet} zařízení", { pocet: vyplnena.length }),
      stav: !chybaZarizeni && vyplnena.length > 0 && vyplnena.length === zarizeni.length ? "hotovo" : "chybi",
      cil: "nova-zarizeni",
    },
    {
      id: "dalsi",
      nazev: tr("Další údaje"),
      shrnuti: fotek > 0 ? `fotky: ${fotek}` : null,
      stav: "nepovinne",
      cil: "nova-dalsi-udaje",
    },
  ];
}
