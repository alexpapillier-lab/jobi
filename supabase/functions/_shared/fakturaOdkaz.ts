/**
 * Co se z faktury ukáže zákazníkovi na stránce appjobi.com/z/f/ (edge funkce faktura-odkaz).
 * Jen tenhle doklad: žádná zakázka, poznámky, jméno zákazníka ani další faktury.
 */
import type { invoiceDocumentData } from "./fakturaDokument.ts";
import { nazevPdf, type DruhFaktury, type RadekFaktury } from "./fakturyApi.ts";

export type StavProZakaznika = "zaplaceno" | "k_uhrade" | "stornovano" | "vystaveno";

export type FakturaProZakaznika = {
  druh: string;
  cislo: string;
  stav: StavProZakaznika;
  castka: number;
  mena: string;
  vystaveno: string | null;
  splatnost: string | null;
  zaplaceno: string | null;
  dodavatel: { nazev: string | null; ico: string | null; telefon: string | null; email: string | null };
  platba: { ucet: string | null; iban: string | null; vs: string | null; qr: string | null } | null;
  /** Název souboru; u stornované faktury se PDF nestahuje (na papíře by storno nebylo vidět). */
  pdf: string | null;
};

export const TOKEN_ODKAZU = /^[0-9a-f]{32}$/;

const NAZEV_DRUHU: Record<DruhFaktury, string> = { invoice: "Faktura", proforma: "Zálohová faktura", credit_note: "Dobropis" };

export function druhFaktury(kind: string | null | undefined): DruhFaktury {
  return kind === "proforma" || kind === "credit_note" ? kind : "invoice";
}

export function fakturaProZakaznika(f: RadekFaktury, doklad: ReturnType<typeof invoiceDocumentData>): FakturaProZakaznika {
  const druh = druhFaktury(f.kind);
  const stav: StavProZakaznika = f.status === "cancelled" ? "stornovano"
    : f.status === "paid" ? "zaplaceno"
    : druh === "credit_note" || !(Number(f.total) > 0) ? "vystaveno"
    : "k_uhrade";
  return {
    druh: NAZEV_DRUHU[druh],
    cislo: f.number,
    stav,
    castka: Number(f.total),
    mena: f.currency || "CZK",
    vystaveno: f.issue_date ?? null,
    splatnost: stav === "k_uhrade" ? f.due_date ?? null : null,
    zaplaceno: stav === "zaplaceno" ? f.paid_at : null,
    dodavatel: { nazev: doklad.service.name ?? null, ico: doklad.service.ico ?? null, telefon: doklad.service.phone ?? null, email: doklad.service.email ?? null },
    platba: stav === "k_uhrade" && (doklad.payment.account || doklad.payment.iban)
      ? { ucet: doklad.payment.account ?? null, iban: doklad.payment.iban ?? null, vs: doklad.payment.vs ?? null, qr: doklad.payment.spayd ?? null }
      : null,
    pdf: stav === "stornovano" ? null : nazevPdf(druh, f.number),
  };
}
