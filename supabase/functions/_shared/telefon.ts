/**
 * Odstraní vnitrostátní nulu za českou nebo slovenskou předvolbou.
 *
 * Slováci píšou číslo s nulou („0905 123 456“). Když formulář nabídne předvolbu
 * zvlášť, vznikne „+421 0905 123 456“ – neplatné číslo, na které nedojde SMS
 * a které iPhone v kontaktech nerozpozná. Zbytek zápisu (mezery) zůstává.
 */
export function bezNulyZaPredvolbou(telefon: string): string {
  return telefon.replace(/^(\s*(?:\+|00)\s*42[01])([\s\-/]*)0(?=[\s\-/]*\d)/, "$1$2");
}
