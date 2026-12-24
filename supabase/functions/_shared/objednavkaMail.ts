/**
 * Potvrzení objednávky z webového formuláře zákazníkovi (public-order-form).
 * Čisté funkce, ať se šablona i escapování dají otestovat.
 *
 * E-mail jde na adresu, kterou do formuláře napsal kdokoli. Proto v něm není
 * NIC z volného textu formuláře – ani jméno, ani ručně napsané zařízení, ani
 * popis závady (stejné pravidlo jako u potvrzení rezervace, bookingMail.ts).
 * Jinak by šel formulář použít k rozesílání vlastního textu cizím lidem pod
 * hlavičkou servisu. Zůstává jen to, co vzniklo u nás: číslo objednávky,
 * model a oprava z ceníku servisu, způsob předání a kontakt na servis.
 */
import { zakaznickyMailHtml } from "./zakaznickyMail.ts";
import type { KontaktServisu } from "./bookingMail.ts";

export type ObjednavkaMail = {
  /** JOBI-RRMMDD-XXXXXX – vygenerované serverem. */
  cislo: string;
  /** Název modelu z ceníku servisu, nebo null (zákazník ho napsal ručně). */
  model: string | null;
  /** Název opravy z ceníku servisu, nebo null. */
  oprava: string | null;
  /** Cena opravy z ceníku v Kč, nebo null. */
  cena: number | null;
  postou: boolean;
};

export function predmetPotvrzeniObjednavky(servis: KontaktServisu, o: ObjednavkaMail): string {
  return `${servis.name ?? "servis"}: objednávka ${o.cislo} přijata`;
}

export function mailPotvrzeniObjednavkyHtml(servis: KontaktServisu, o: ObjednavkaMail): string {
  const oprava = o.oprava
    ? `${o.oprava}${o.cena && o.cena > 0 ? ` (podle ceníku ${o.cena.toLocaleString("cs-CZ")} Kč, konečnou cenu potvrdíme po prohlídce)` : ""}`
    : null;
  const dal = o.postou
    ? "Zařízení nám prosím pošlete. Číslo objednávky napište na lístek do balíku, ať ho hned přiřadíme."
    : "Zařízení nám prosím přineste. Při předání stačí říct číslo objednávky.";
  return zakaznickyMailHtml({
    servis,
    nadpis: "Objednávku opravy máme",
    odstavce: ["Dobrý den,", "děkujeme, vaši objednávku opravy máme."],
    radky: [
      ["Číslo objednávky", o.cislo],
      ["Zařízení", o.model ?? ""],
      ["Oprava", oprava ?? ""],
      ["Předání", o.postou ? "Poštou" : "Osobně"],
    ],
    zaver: [dal],
    poznamka: "Tento e-mail byl odeslán automaticky po vyplnění formuláře objednávky na webu servisu. Pokud jste nic neobjednávali, můžete ho ignorovat.",
  });
}
