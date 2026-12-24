/**
 * Soubor z importu → tabulka textů. Společné pro import zákazníků, zakázek
 * i ceníku, ať se každý z nich nemusí učit totéž:
 *
 *   - CSV z českého Excelu je ve Windows-1250, ne v UTF-8. Přečtené jako UTF-8
 *     dalo místo „Novák“ „Nov�k“ a tak se to i uložilo.
 *   - Sešit .xlsx se čte rovnou, bez převodu na CSV.
 *   - Jméno a příjmení ve dvou sloupcích se spojí (dřív se příjmení zahodilo).
 */
import { parseCsv, type CsvTabulka } from "./csv";
import { tr, trText } from "../i18n/preklad";

/** Text souboru: UTF-16 podle BOM, jinak UTF-8, a co není platné UTF-8, je Windows-1250. */
export function dekodujText(bajty: Uint8Array): string {
  if (bajty[0] === 0xff && bajty[1] === 0xfe) return new TextDecoder("utf-16le").decode(bajty);
  if (bajty[0] === 0xfe && bajty[1] === 0xff) return new TextDecoder("utf-16be").decode(bajty);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bajty);
  } catch {
    return new TextDecoder("windows-1250").decode(bajty);
  }
}

/** Název spojeného sloupce. Podle něj se pozná, že jde o jméno; na obrazovku jde přes trD. */
export const SPOJENE_JMENO = trText("Jméno a příjmení");

// bez-prekladu-od: názvy sloupců v souboru zákazníka
const RE_JMENO = /^(k[rř]estn[ií]\s+)?jm[eé]no(\s+z[aá]kazn[ií]ka)?$|^first[\s_]?name$/i;
const RE_PRIJMENI = /^p[rř][ií]jmen[ií](\s+z[aá]kazn[ií]ka)?$|^(last[\s_]?name|surname)$/i;
// bez-prekladu-do

/** Sloupce „Jméno“ a „Příjmení“ → jeden „Jméno a příjmení“ na místě prvního z nich. */
export function spojJmenoAPrijmeni(t: CsvTabulka): CsvTabulka {
  const j = t.hlavicka.findIndex((h) => RE_JMENO.test(h));
  const p = t.hlavicka.findIndex((h) => RE_PRIJMENI.test(h));
  if (j < 0 || p < 0) return t;
  const kam = Math.min(j, p);
  const pryc = Math.max(j, p);
  const uprav = (r: string[], spojene: string) => {
    const kopie = [...r];
    while (kopie.length <= pryc) kopie.push("");
    kopie[kam] = spojene;
    kopie.splice(pryc, 1);
    return kopie;
  };
  return {
    ...t,
    hlavicka: uprav(t.hlavicka, SPOJENE_JMENO),
    radky: t.radky.map((r) => uprav(r, [r[j], r[p]].map((x) => (x ?? "").trim()).filter(Boolean).join(" "))),
  };
}

/** Přečte soubor. Chyba má text, který se dá rovnou ukázat. */
export async function nactiTabulku(soubor: Blob): Promise<CsvTabulka> {
  const bajty = new Uint8Array(await soubor.arrayBuffer());
  if (bajty[0] === 0xd0 && bajty[1] === 0xcf && bajty[2] === 0x11 && bajty[3] === 0xe0) {
    throw new Error(tr("Tohle je starý formát Excelu (.xls). Otevřete soubor v Excelu a uložte ho jako .xlsx nebo CSV."));
  }
  if (bajty[0] === 0x50 && bajty[1] === 0x4b) {
    const { prectiXlsx } = await import("./xlsxCteni");
    let bunky: (string | number)[][];
    try {
      bunky = await prectiXlsx(bajty);
    } catch {
      throw new Error(tr("Sešit se nepodařilo přečíst. Uložte ho v Excelu znovu jako .xlsx, nebo jako CSV."));
    }
    const radky = bunky.map((r) => Array.from(r ?? [], (b) => String(b ?? "").trim())).filter((r) => r.some((b) => b !== ""));
    const hlavicka = radky.shift() ?? [];
    return { hlavicka, radky, oddelovac: ";" };
  }
  return parseCsv(dekodujText(bajty));
}
