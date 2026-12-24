/**
 * CSV pro import zákazníků z jiného systému (export z MyRepair, Zakázkového
 * listu, Excelu…). Oddělovač se pozná sám (středník, čárka, tabulátor),
 * uvozovky podle RFC 4180, BOM z Excelu se zahodí.
 */
import { trText } from "../i18n/preklad";
export type CsvTabulka = { hlavicka: string[]; radky: string[][]; oddelovac: string };

export function poznejOddelovac(prvniRadek: string): string {
  const kandidati = [";", ",", "\t", "|"];
  let nej = ";";
  let max = -1;
  for (const k of kandidati) {
    const n = prvniRadek.split(k).length - 1;
    if (n > max) {
      max = n;
      nej = k;
    }
  }
  return nej;
}

export function parseCsv(text: string, oddelovac?: string): CsvTabulka {
  let bezBom = text.replace(/^\uFEFF/, "");
  // Excel si do prvního řádku umí poznamenat oddělovač („sep=;“) – to není hlavička.
  const sepRadek = /^"?sep=(.)"?\r?\n/i.exec(bezBom);
  if (sepRadek) {
    bezBom = bezBom.slice(sepRadek[0].length);
    oddelovac ??= sepRadek[1];
  }
  const prvniRadek = bezBom.split(/\r?\n/, 1)[0] ?? "";
  const sep = oddelovac ?? poznejOddelovac(prvniRadek);
  const radky: string[][] = [];
  let radek: string[] = [];
  let bunka = "";
  let vUvozovkach = false;
  for (let i = 0; i < bezBom.length; i++) {
    const c = bezBom[i];
    if (vUvozovkach) {
      if (c === '"') {
        if (bezBom[i + 1] === '"') {
          bunka += '"';
          i++;
        } else {
          vUvozovkach = false;
        }
      } else {
        bunka += c;
      }
      continue;
    }
    if (c === '"' && bunka === "") {
      // Uvozovkový režim jen na začátku buňky – „displej 5"“ uprostřed je obyčejný znak.
      vUvozovkach = true;
    } else if (c === sep) {
      radek.push(bunka);
      bunka = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && bezBom[i + 1] === "\n") i++;
      radek.push(bunka);
      bunka = "";
      if (radek.some((b) => b.trim() !== "")) radky.push(radek);
      radek = [];
    } else {
      bunka += c;
    }
  }
  radek.push(bunka);
  if (radek.some((b) => b.trim() !== "")) radky.push(radek);
  const hlavicka = (radky.shift() ?? []).map((h) => h.trim());
  return { hlavicka, radky: radky.map((r) => r.map((b) => b.trim())), oddelovac: sep };
}

/**
 * Dlouhé číslo, které Excel při uložení zkrátil („4,20777E+11“, IMEI „3,56789E+14“).
 * Poslední číslice jsou nenávratně pryč, takže se takový údaj nesmí uložit.
 */
export const ZKRACENE_CISLO = /^\d([.,]\d+)?E\+\d+$/i;

/** Pole zákazníka, do kterých se sloupce mapují. */
export type PoleZakaznika = "name" | "phone" | "email" | "company" | "ico" | "dic" | "address_street" | "address_city" | "address_zip" | "note";

export const POPIS_POLE: Record<PoleZakaznika, string> = {
  name: trText("Jméno"),
  phone: trText("Telefon"),
  email: trText("E-mail"),
  company: trText("Firma"),
  ico: trText("IČO"),
  dic: trText("DIČ"),
  address_street: trText("Ulice"),
  address_city: trText("Město"),
  address_zip: trText("PSČ"),
  note: trText("Poznámka"),
};

// bez-prekladu-od: názvy sloupců v souboru zákazníka
const VZORY: Array<[PoleZakaznika, RegExp]> = [
  ["phone", /^(tel|telefon|phone|mobil|mobile)|^(číslo|cislo)\s*(tel|mobil)/i],
  ["email", /mail/i],
  ["ico", /^(ičo|ico|ič$|ic$)/i],
  ["dic", /^(dič|dic)/i],
  ["address_zip", /^(psč|psc|zip|postal)/i],
  ["address_city", /^(město|mesto|obec|city)/i],
  ["address_street", /^(ulice|adresa|street|address)/i],
  ["company", /^(firma|společnost|spolecnost|company|název firmy)/i],
  ["note", /^(pozn|note|komentář|komentar)/i],
  ["name", /^(jméno|jmeno|zákazník|zakaznik|name|customer|příjmení|prijmeni|kontakt)/i],
];

// bez-prekladu-do

/** Odhadne, který sloupec je které pole; nepoznané sloupce zůstanou nepřiřazené. */
export function odhadniMapovani(hlavicka: string[]): Array<PoleZakaznika | null> {
  const pouzito = new Set<PoleZakaznika>();
  return hlavicka.map((h) => {
    const nazev = h.trim();
    for (const [pole, re] of VZORY) {
      if (!pouzito.has(pole) && re.test(nazev)) {
        pouzito.add(pole);
        return pole;
      }
    }
    return null;
  });
}

/**
 * Buňka CSV pro export: středník jako oddělovač (český Excel), uvozovky podle potřeby.
 * Text začínající =, +, -, @ dostane apostrof, ať ho tabulka nespustí jako
 * vzorec – jména a poznámky píšou i cizí lidé ve veřejných formulářích.
 * Čísla a telefony („-250,00“, „+420 601…“) zůstávají, jak jsou.
 */
export function bunkaCsv(hodnota: string): string {
  let v = hodnota;
  if (/^[=@\t\r]/.test(v) || (/^[+-]/.test(v) && !/^[+-]?[\d\s()/.,-]+$/.test(v))) v = `'${v}`;
  return /[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
