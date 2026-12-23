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
import { escapeHtml as esc } from "./html.ts";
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
  const nazev = servis.name ?? "servis";
  const oprava = o.oprava
    ? `${o.oprava}${o.cena && o.cena > 0 ? ` (podle ceníku ${o.cena.toLocaleString("cs-CZ")} Kč, konečnou cenu potvrdíme po prohlídce)` : ""}`
    : null;
  const kontakt = [servis.telefon ? `tel. ${servis.telefon}` : "", servis.adresa ?? "", servis.email ?? ""].filter(Boolean).join(" · ");
  const dal = o.postou
    ? "Zařízení nám prosím pošlete. Číslo objednávky napište na lístek do balíku, ať ho hned přiřadíme."
    : "Zařízení nám prosím přineste. Při předání stačí říct číslo objednávky.";
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>Dobrý den,</p>
<p>děkujeme, vaši objednávku opravy máme.</p>
<table cellpadding="6" style="border-collapse:collapse">
<tr><td style="color:#666">Číslo objednávky</td><td><b>${esc(o.cislo)}</b></td></tr>
${o.model ? `<tr><td style="color:#666">Zařízení</td><td><b>${esc(o.model)}</b></td></tr>` : ""}
${oprava ? `<tr><td style="color:#666">Oprava</td><td><b>${esc(oprava)}</b></td></tr>` : ""}
<tr><td style="color:#666">Předání</td><td><b>${o.postou ? "Poštou" : "Osobně"}</b></td></tr>
</table>
<p>${dal}</p>
<p style="margin-top:20px"><b>${esc(nazev)}</b>${kontakt ? `<br>${esc(kontakt)}` : ""}</p>
<p style="color:#888;font-size:12px;margin-top:24px">Tento e-mail byl odeslán automaticky po vyplnění formuláře objednávky na webu servisu. Pokud jste nic neobjednávali, můžete ho ignorovat.</p>
</div>`;
}
