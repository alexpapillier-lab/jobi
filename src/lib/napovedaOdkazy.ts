/**
 * Odkazy z aplikace do veřejné nápovědy (appjobi.com/napoveda).
 *
 * Chybová hláška, se kterou si uživatel může poradit sám, dostane tlačítko
 * „Jak na to“. Mapuje se podle kódu chyby z reportError; cílové články
 * a kotvy hlídá test proti web/napoveda/index.json, takže přejmenovaný
 * článek nespadne do 404.
 */
export type OdkazNapovedy = { clanek: string; kotva?: string };

export const NAPOVEDA_WEB = "https://appjobi.com";

export const NAPOVEDA_K_CHYBE: ReadonlyArray<readonly [RegExp, OdkazNapovedy]> = [
  // Tisk, export a náhled dokumentů (JobiDocs).
  [/\.(handle_)?(print|export|preview)_failed$/, { clanek: "tisk-dokumentu" }],
  // Odeslání odkazu nebo nabídky SMS – nejčastěji chybí souhlas nebo limit.
  [/^portal\.(link|quote)_sms_failed$/, { clanek: "sms" }],
  // Kontakty v telefonu.
  [/^kontakty\./, { clanek: "zakaznici", kotva: "zakaznici-v-kontaktech-telefonu" }],
];

export function napovedaKChybe(code: string): OdkazNapovedy | null {
  for (const [re, odkaz] of NAPOVEDA_K_CHYBE) if (re.test(code)) return odkaz;
  return null;
}

export function urlNapovedy(o: OdkazNapovedy): string {
  return `${NAPOVEDA_WEB}/napoveda/${o.clanek}${o.kotva ? `#${o.kotva}` : ""}`;
}
