/**
 * E-maily kolem online rezervace: oznámení servisu a potvrzení zákazníkovi.
 *
 * Obojí se skládá z toho, co do formuláře na webu napsal někdo cizí – bez
 * přihlášení, bez omezení. Jméno „<img src=x onerror=…>“ se pak servisu
 * otevře v poště. Proto tyhle šablony žijí v `_shared`: je to jediná část
 * edge funkcí, kterou umí spustit i vitest, takže escapování hlídá test
 * nad **stejným** kódem, jaký e-maily opravdu skládá.
 *
 * Odesílání (Resend, klíče, síť) zůstává v public-booking – sem se nesmí
 * dostat nic, co by šlo poslat ven.
 */
import { escapeHtml as esc } from "./html.ts";
import { zakaznickyMailHtml } from "./zakaznickyMail.ts";

/** Věta a tlačítko k odkazu, kterým si zákazník rezervaci sám změní nebo zruší. */
export const TEXT_ZMENY = "Nemůžete přijít? Termín si změníte nebo rezervaci zrušíte sami, nejpozději hodinu před termínem.";
/** Totéž u rezervace jen na den („Kdykoliv během otevírací doby“). */
export const TEXT_ZMENY_KDYKOLIV = "Nemůžete přijít? Termín si změníte nebo rezervaci zrušíte sami, nejpozději hodinu před koncem otevírací doby v ten den.";
export const textZmeny = (preferredAt: string | null, kdykoliv?: boolean | null): string => (preferredAt && kdykoliv ? TEXT_ZMENY_KDYKOLIV : TEXT_ZMENY);
export const TLACITKO_ZMENY = "Změnit nebo zrušit rezervaci";

export type KontaktServisu = {
  name: string | null;
  email: string | null;
  telefon: string | null;
  adresa: string | null;
};

export type RezervaceMail = {
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  device_label: string;
  repair_name: string | null;
  model_name: string | null;
  price_estimate: number | null;
  preferred_at: string | null;
  /** Zákazník zvolil jen den („Kdykoliv během otevírací doby“) – čas v preferred_at není skutečný. */
  preferred_kdykoliv?: boolean | null;
  note: string | null;
  /** Oprava je vybraná z ceníku servisu (ne volný text z formuláře). */
  oprava_z_ceniku?: boolean;
  /** Odkaz pro zákazníka – změna termínu / zrušení (appjobi.com/rezervace/?t=…). */
  odkaz_zmeny?: string;
};

/** Termín v pražském čase; bez termínu se řekne, že si zákazník žádný nevybral. */
function kdyProServis(preferredAt: string | null, kdykoliv?: boolean | null): string {
  if (preferredAt && kdykoliv) {
    return `${new Date(preferredAt).toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", dateStyle: "medium" })} kdykoliv během otevírací doby`;
  }
  return preferredAt
    ? new Date(preferredAt).toLocaleString("cs-CZ", { timeZone: "Europe/Prague", dateStyle: "medium", timeStyle: "short" })
    : "kdykoliv";
}

function kdyProZakaznika(preferredAt: string | null, kdykoliv?: boolean | null): string {
  if (preferredAt && kdykoliv) {
    return `${new Date(preferredAt).toLocaleDateString("cs-CZ", { timeZone: "Europe/Prague", dateStyle: "full" })} kdykoliv během otevírací doby`;
  }
  return preferredAt
    ? new Date(preferredAt).toLocaleString("cs-CZ", { timeZone: "Europe/Prague", dateStyle: "full", timeStyle: "short" })
    : "termín upřesníme po telefonu";
}

export function predmetServisu(r: RezervaceMail): string {
  return `Nová rezervace: ${r.customer_name} – ${r.device_label}`;
}

export function mailServisuHtml(r: RezervaceMail): string {
  const radky: Array<[string, string]> = [
    ["Zákazník", r.customer_name],
    ["Telefon", r.customer_phone],
    ["E-mail", r.customer_email ?? "—"],
    ["Zařízení", r.model_name ? `${r.device_label} (${r.model_name})` : r.device_label],
    ["Oprava", r.repair_name ? `${r.repair_name}${r.price_estimate ? ` – cca ${r.price_estimate.toLocaleString("cs-CZ")} Kč` : ""}` : "—"],
    ["Termín", kdyProServis(r.preferred_at, r.preferred_kdykoliv)],
    ["Poznámka", r.note ?? "—"],
  ];
  const bunky = radky
    .map(([k, v]) => `<tr><td style="color:#666">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`)
    .join("");
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;color:#111"><h2 style="margin:0 0 12px">Nová rezervace z webu</h2><table cellpadding="6">${bunky}</table><p style="color:#666;margin-top:16px">Rezervaci najdete v jobi v Kalendáři – tam ji potvrdíte nebo z ní jedním kliknutím založíte zakázku.</p></div>`;
}

export function predmetZakaznikovi(servis: KontaktServisu): string {
  return `${servis.name ?? "servis"}: rezervace přijata`;
}

/**
 * Potvrzení zákazníkovi. Jde na adresu, kterou do formuláře napsal kdokoli,
 * proto v něm není NIC z volného textu formuláře – ani jméno, ani zařízení,
 * ani ručně napsaná oprava (bezpečnostní audit 8. 12. 2026, nález S2).
 * Jinak by šel formulář použít k rozesílání vlastního textu cizím lidem
 * pod hlavičkou servisu. Zůstává jen to, co je z databáze: model a oprava
 * z ceníku, termín a kontakt na servis.
 */
export function mailZakaznikoviHtml(servis: KontaktServisu, r: RezervaceMail): string {
  const oprava = r.repair_name && r.oprava_z_ceniku
    ? `${r.repair_name}${r.price_estimate ? ` (předběžně cca ${r.price_estimate.toLocaleString("cs-CZ")} Kč, konečnou cenu potvrdíme po prohlídce)` : ""}`
    : null;
  return zakaznickyMailHtml({
    servis,
    nadpis: "Rezervaci máme",
    odstavce: ["Dobrý den,", "děkujeme, vaši rezervaci máme. Ozveme se vám s potvrzením termínu."],
    radky: [
      ["Zařízení", r.model_name ?? ""],
      ["Oprava", oprava ?? ""],
      ["Termín", kdyProZakaznika(r.preferred_at, r.preferred_kdykoliv)],
    ],
    ...(r.odkaz_zmeny
      ? { zaver: [textZmeny(r.preferred_at, r.preferred_kdykoliv)], tlacitko: { text: TLACITKO_ZMENY, odkaz: r.odkaz_zmeny } }
      : { zaver: ["Kdybyste se nemohli dostavit, dejte nám prosím vědět."] }),
    poznamka: "Tento e-mail byl odeslán automaticky po vyplnění rezervačního formuláře na webu servisu.",
  });
}
