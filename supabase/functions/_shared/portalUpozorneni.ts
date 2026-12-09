/**
 * Upozornění servisu na rozhodnutí zákazníka v portálu (schválení nebo
 * zamítnutí nabídky, podpis převzetí).
 *
 * V aplikaci upozorňuje vždy realtime na `ticket_portal_events`
 * (src/lib/portalUpozorneni.ts). E-mail je volitelný: servis si ho zapne
 * v Nastavení → Zákaznický portál (`service_settings.config.portal_upozorneni`).
 *
 * Poznámka k rozhodnutí je volný text od kohokoli s odkazem, proto se
 * šablona skládá tady v `_shared`, kde escapování hlídá vitest nad stejným
 * kódem, jaký e-mail opravdu posílá. Odesílání (Resend, pojistky) zůstává
 * v portal-ticket.
 */
import { escapeHtml as esc } from "./html.ts";

export const KLIC_PORTAL_UPOZORNENI = "portal_upozorneni";

export type NastaveniPortalUpozorneni = {
  /** Posílat e-mail při rozhodnutí zákazníka. Výchozí vypnuto. */
  email: boolean;
  /** Kam; prázdné = kontaktní e-mail servisu (pobočky). */
  adresa: string | null;
};

export const VYCHOZI_PORTAL_UPOZORNENI: NastaveniPortalUpozorneni = { email: false, adresa: null };

/** Rozumná adresa: jeden příjemce, žádné čárky, mezery ani nové řádky. */
export function platnaAdresa(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(s)) return null;
  return s;
}

export function normalizujPortalUpozorneni(v: unknown): NastaveniPortalUpozorneni {
  if (!v || typeof v !== "object") return { ...VYCHOZI_PORTAL_UPOZORNENI };
  const o = v as Record<string, unknown>;
  return { email: o.email === true, adresa: platnaAdresa(o.adresa) };
}

/** Komu e-mail poslat, nebo null (vypnuto / není kam). */
export function prijemceUpozorneni(config: Record<string, unknown> | null | undefined, kontaktServisu: string | null): string | null {
  const n = normalizujPortalUpozorneni(config?.[KLIC_PORTAL_UPOZORNENI]);
  if (!n.email) return null;
  return n.adresa ?? platnaAdresa(kontaktServisu);
}

export type UdalostUpozorneni = "quote_approved" | "quote_rejected" | "signed";

export const UDALOSTI_UPOZORNENI: readonly UdalostUpozorneni[] = ["quote_approved", "quote_rejected", "signed"];

export function jeUdalostUpozorneni(v: unknown): v is UdalostUpozorneni {
  return typeof v === "string" && (UDALOSTI_UPOZORNENI as readonly string[]).includes(v);
}

const POPIS: Record<UdalostUpozorneni, string> = {
  quote_approved: "Zákazník schválil nabídku",
  quote_rejected: "Zákazník zamítl nabídku",
  signed: "Zákazník podepsal převzetí",
};

export type UpozorneniMail = {
  udalost: UdalostUpozorneni;
  kod: string | null;
  zarizeni: string | null;
  /** Částka nabídky (jen u rozhodnutí o nabídce). */
  castka: number | null;
  /** Poznámka zákazníka – cizí text. */
  poznamka: string | null;
};

/** Krátký text pro upozornění v aplikaci i předmět e-mailu. */
export function textUpozorneni(u: Pick<UpozorneniMail, "udalost" | "kod">): string {
  return u.kod ? `${POPIS[u.udalost]} – zakázka ${u.kod}` : POPIS[u.udalost];
}

export function predmetUpozorneni(u: UpozorneniMail): string {
  // Do předmětu jen kód a pevný text: nic, co napsal zákazník (nové řádky
  // v předmětu by šly zneužít k podvržení hlaviček).
  return textUpozorneni({ udalost: u.udalost, kod: u.kod?.replace(/[\r\n]+/g, " ").slice(0, 40) ?? null });
}

function castkaCz(n: number): string {
  return `${n.toLocaleString("cs-CZ", { maximumFractionDigits: 2 })} Kč`;
}

export function mailUpozorneniHtml(u: UpozorneniMail): string {
  const radky: Array<[string, string]> = [
    ["Zakázka", u.kod ?? "—"],
    ["Zařízení", u.zarizeni ?? "—"],
  ];
  if (u.udalost !== "signed" && u.castka !== null && Number.isFinite(u.castka)) radky.push(["Nabídka", castkaCz(u.castka)]);
  if (u.poznamka) radky.push(["Poznámka zákazníka", u.poznamka.slice(0, 2000)]);
  const tabulka = radky
    .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top">${esc(k)}</td><td style="padding:4px 0;white-space:pre-wrap">${esc(v)}</td></tr>`)
    .join("");
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.5;color:#0f172a">
<p style="margin:0 0 12px;font-weight:600">${esc(POPIS[u.udalost])}.</p>
<table style="border-collapse:collapse">${tabulka}</table>
<p style="margin:16px 0 0;color:#64748b;font-size:13px">Podrobnosti najdete u zakázky v jobi. E-maily vypnete v Nastavení → Komunikace se zákazníkem → Zákaznický portál.</p>
</div>`;
}
