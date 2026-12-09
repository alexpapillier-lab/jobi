/**
 * Oznámení zákazníkovi, když servis rezervaci potvrdí, přesune nebo zruší.
 *
 * Formulář i první e-mail slibují „ozveme se vám s potvrzením“ – dřív to
 * znamenalo telefonát, protože tlačítka v Kalendáři jen měnila stav.
 *
 * Stejná zásada jako u potvrzení přijetí (bezpečnostní audit, nález S2):
 * adresu a telefon napsal do veřejného formuláře kdokoli, takže v oznámení
 * není NIC z volného textu formuláře – ani jméno, ani zařízení, ani
 * poznámka. Jen model a oprava z ceníku, termín a kontakt na servis.
 * Šablony žijí v `_shared`, aby je hlídal vitest nad stejným kódem.
 */
import { escapeHtml as esc } from "./html.ts";
import type { KontaktServisu } from "./bookingMail.ts";

export const AKCE_OZNAMENI = ["potvrzeno", "presunuto", "zruseno"] as const;
export type AkceOznameni = (typeof AKCE_OZNAMENI)[number];

export function jeAkceOznameni(v: unknown): v is AkceOznameni {
  return typeof v === "string" && (AKCE_OZNAMENI as readonly string[]).includes(v);
}

/** Stav rezervace, ve kterém dává oznámení smysl (jinak by se zákazníkovi poslalo něco, co neplatí). */
export function stavSediKAkci(akce: AkceOznameni, status: string): boolean {
  if (akce === "potvrzeno") return status === "confirmed";
  if (akce === "zruseno") return status === "cancelled";
  return status === "new" || status === "confirmed";
}

export type RezervaceProOznameni = {
  preferred_at: string | null;
  model_name: string | null;
  repair_name: string | null;
  /** Oprava je z ceníku (repair_id/repair_ids), ne ručně napsaná zákazníkem. */
  oprava_z_ceniku: boolean;
};

/** „pondělí 14. prosince 2026 v 10:00“ v pražském čase. */
export function terminSlovy(iso: string): string {
  const d = new Date(iso);
  const den = d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const cas = d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" });
  return `${den} v ${cas}`;
}

/** „po 14. 12. v 10:00“ – pro SMS. */
export function terminKratce(iso: string): string {
  const d = new Date(iso);
  const den = d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", weekday: "short", day: "numeric", month: "numeric" });
  const cas = d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" });
  return `${den} v ${cas}`;
}

export function predmetOznameni(akce: AkceOznameni, servis: KontaktServisu): string {
  const nazev = servis.name ?? "Servis";
  if (akce === "potvrzeno") return `${nazev}: rezervace potvrzena`;
  if (akce === "presunuto") return `${nazev}: změna termínu rezervace`;
  return `${nazev}: rezervace zrušena`;
}

function uvodniVeta(akce: AkceOznameni, r: RezervaceProOznameni): string {
  const kdy = r.preferred_at ? terminSlovy(r.preferred_at) : null;
  if (akce === "potvrzeno") {
    return kdy ? `potvrzujeme vaši rezervaci. Těšíme se na vás ${kdy}.` : "potvrzujeme vaši rezervaci. Přesný čas s vámi domluvíme po telefonu.";
  }
  if (akce === "presunuto") {
    return kdy
      ? `termín vaší rezervace se změnil. Nový termín je ${kdy}. Kdyby vám nevyhovoval, dejte nám prosím vědět.`
      : "termín vaší rezervace se změnil – přesný čas s vámi domluvíme po telefonu.";
  }
  return kdy
    ? `vaši rezervaci na ${kdy} jsme bohužel museli zrušit. Omlouváme se. Pokud chcete domluvit jiný termín, ozvěte se nám prosím.`
    : "vaši rezervaci jsme bohužel museli zrušit. Omlouváme se. Pokud chcete domluvit jiný termín, ozvěte se nám prosím.";
}

function kontaktRadek(servis: KontaktServisu): string {
  return [servis.telefon ? `tel. ${servis.telefon}` : "", servis.adresa ?? "", servis.email ?? ""].filter(Boolean).join(" · ");
}

export function htmlOznameni(akce: AkceOznameni, servis: KontaktServisu, r: RezervaceProOznameni, odkazZmeny: string | null = null): string {
  const nazev = servis.name ?? "servis";
  const kontakt = kontaktRadek(servis);
  const oprava = r.repair_name && r.oprava_z_ceniku ? r.repair_name : null;
  const radky = akce === "zruseno"
    ? ""
    : `<table cellpadding="6" style="border-collapse:collapse">
${r.model_name ? `<tr><td style="color:#666">Zařízení</td><td><b>${esc(r.model_name)}</b></td></tr>` : ""}
${oprava ? `<tr><td style="color:#666">Oprava</td><td><b>${esc(oprava)}</b></td></tr>` : ""}
<tr><td style="color:#666">Termín</td><td><b>${esc(r.preferred_at ? terminSlovy(r.preferred_at) : "upřesníme po telefonu")}</b></td></tr>
</table>`;
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>Dobrý den,</p>
<p>${esc(uvodniVeta(akce, r))}</p>
${radky}
${akce !== "zruseno" && odkazZmeny ? `<p>Nemůžete přijít? <a href="${esc(odkazZmeny)}">Změňte si termín nebo rezervaci zrušte</a> – jde to nejpozději hodinu před termínem.</p>` : ""}
<p style="margin-top:20px"><b>${esc(nazev)}</b>${kontakt ? `<br>${esc(kontakt)}` : ""}</p>
<p style="color:#888;font-size:12px;margin-top:24px">Tento e-mail vám poslal servis k rezervaci z jeho webu.</p>
</div>`;
}

/** Text SMS. Název servisu a odhlášení doplní sms-send podle pravidel sdíleného čísla. */
export function smsOznameni(akce: AkceOznameni, servis: KontaktServisu, r: RezervaceProOznameni): string {
  const nazev = servis.name ?? "Servis";
  const kdy = r.preferred_at ? terminKratce(r.preferred_at) : null;
  const tel = servis.telefon ? ` Tel. ${servis.telefon}` : "";
  if (akce === "potvrzeno") return kdy ? `${nazev}: potvrzujeme vaši rezervaci na ${kdy}. Těšíme se na vás.` : `${nazev}: potvrzujeme vaši rezervaci, čas domluvíme po telefonu.${tel}`;
  if (akce === "presunuto") return kdy ? `${nazev}: termín vaší rezervace se změnil na ${kdy}. Kdyby nevyhovoval, ozvěte se.${tel}` : `${nazev}: termín vaší rezervace se změnil, čas domluvíme po telefonu.${tel}`;
  return `${nazev}: vaši rezervaci${kdy ? ` na ${kdy}` : ""} jsme museli zrušit, omlouváme se. Jiný termín domluvíme rádi.${tel}`;
}

/** Jeden záznam v `bookings.oznameni` – co a kudy zákazník dostal. */
export type StavKanalu = "odeslano" | "nepozadano" | "bez_kontaktu" | "bez_souhlasu" | "nedostupne" | "chyba";
export type ZaznamOznameni = {
  /** „pripomenuto“ zapisuje jen plánovač (rezervace-pripominka), z aplikace se poslat nedá. */
  akce: AkceOznameni | "pripomenuto";
  at: string;
  termin: string | null;
  email: StavKanalu;
  sms: StavKanalu;
  /** Krátká hláška pro obsluhu, proč kanál neprošel. */
  pozn?: string;
};

/**
 * Stejné oznámení před chvílí? (dvojklik, opakovaný požadavek) – pak se
 * znovu neposílá. Stejné = stejná akce i termín, do 2 minut.
 */
export function jeOpakovani(historie: ZaznamOznameni[], akce: AkceOznameni, termin: string | null, ted: Date): boolean {
  return historie.some((z) => z.akce === akce && z.termin === termin && ted.getTime() - new Date(z.at).getTime() < 2 * 60_000);
}

/** Strop oznámení na jednu rezervaci – víc už je obtěžování, ne informace. */
export const MAX_OZNAMENI_NA_REZERVACI = 10;
