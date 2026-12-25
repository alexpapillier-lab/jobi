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
import { textZmeny, TLACITKO_ZMENY, type KontaktServisu } from "./bookingMail.ts";
import { zakaznickyMailHtml } from "./zakaznickyMail.ts";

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
  /** Zákazník zvolil jen den („Kdykoliv během otevírací doby“) – čas v preferred_at není skutečný. */
  preferred_kdykoliv?: boolean | null;
  model_name: string | null;
  repair_name: string | null;
  /** Oprava je z ceníku (repair_id/repair_ids), ne ručně napsaná zákazníkem. */
  oprava_z_ceniku: boolean;
};

/** „pondělí 14. prosince 2026 v 10:00“ v pražském čase; jen den: „… 2026 kdykoliv během otevírací doby“. */
export function terminSlovy(iso: string, kdykoliv?: boolean | null): string {
  const d = new Date(iso);
  const den = d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (kdykoliv) return `${den} kdykoliv během otevírací doby`;
  const cas = d.toLocaleTimeString("cs-CZ", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" });
  return `${den} v ${cas}`;
}

/** 4. pád: „(rezervaci na) středu 16. prosince 2026 v 10:00“. */
export function terminNa(iso: string, kdykoliv?: boolean | null): string {
  return terminSlovy(iso, kdykoliv).replace(/^středa/, "středu").replace(/^sobota/, "sobotu").replace(/^neděle/, "neděli");
}

/** S předložkou: „(těšíme se na vás) ve středu 16. prosince 2026 v 10:00“. */
export function terminKdy(iso: string, kdykoliv?: boolean | null): string {
  const na = terminNa(iso, kdykoliv);
  return `${/^(středu|čtvrtek)/.test(na) ? "ve" : "v"} ${na}`;
}

/** „po 14. 12. v 10:00“, jen den „po 14. 12. (kdykoliv)“ – pro SMS. */
export function terminKratce(iso: string, kdykoliv?: boolean | null): string {
  const d = new Date(iso);
  const den = d.toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", weekday: "short", day: "numeric", month: "numeric" });
  if (kdykoliv) return `${den} (kdykoliv)`;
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
  const kdy = r.preferred_at ? terminSlovy(r.preferred_at, r.preferred_kdykoliv) : null;
  if (akce === "potvrzeno") {
    return r.preferred_at ? `potvrzujeme vaši rezervaci. Těšíme se na vás ${terminKdy(r.preferred_at, r.preferred_kdykoliv)}.` : "potvrzujeme vaši rezervaci. Přesný čas s vámi domluvíme po telefonu.";
  }
  if (akce === "presunuto") {
    return kdy
      ? `termín vaší rezervace se změnil. Nový termín je ${kdy}. Kdyby vám nevyhovoval, dejte nám prosím vědět.`
      : "termín vaší rezervace se změnil – přesný čas s vámi domluvíme po telefonu.";
  }
  return r.preferred_at
    ? `vaši rezervaci na ${terminNa(r.preferred_at, r.preferred_kdykoliv)} jsme bohužel museli zrušit. Omlouváme se. Pokud chcete domluvit jiný termín, ozvěte se nám prosím.`
    : "vaši rezervaci jsme bohužel museli zrušit. Omlouváme se. Pokud chcete domluvit jiný termín, ozvěte se nám prosím.";
}

const NADPIS_OZNAMENI: Record<AkceOznameni, string> = {
  potvrzeno: "Rezervace je potvrzená",
  presunuto: "Rezervace má nový termín",
  zruseno: "Rezervace je zrušená",
};

export function htmlOznameni(akce: AkceOznameni, servis: KontaktServisu, r: RezervaceProOznameni, odkazZmeny: string | null = null): string {
  const oprava = r.repair_name && r.oprava_z_ceniku ? r.repair_name : null;
  const sOdkazem = akce !== "zruseno" && !!odkazZmeny;
  return zakaznickyMailHtml({
    servis,
    nadpis: NADPIS_OZNAMENI[akce],
    odstavce: ["Dobrý den,", uvodniVeta(akce, r)],
    radky: akce === "zruseno" ? [] : [
      ["Zařízení", r.model_name ?? ""],
      ["Oprava", oprava ?? ""],
      ["Termín", r.preferred_at ? terminSlovy(r.preferred_at, r.preferred_kdykoliv) : "upřesníme po telefonu"],
    ],
    ...(sOdkazem ? { zaver: [textZmeny(r.preferred_at, r.preferred_kdykoliv)], tlacitko: { text: TLACITKO_ZMENY, odkaz: odkazZmeny as string } } : {}),
    poznamka: "Tento e-mail vám poslal servis k rezervaci z jeho webu.",
  });
}

/** Text SMS. Název servisu a odhlášení doplní sms-send podle pravidel sdíleného čísla. */
export function smsOznameni(akce: AkceOznameni, servis: KontaktServisu, r: RezervaceProOznameni): string {
  const nazev = servis.name ?? "Servis";
  const kdy = r.preferred_at ? terminKratce(r.preferred_at, r.preferred_kdykoliv) : null;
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
