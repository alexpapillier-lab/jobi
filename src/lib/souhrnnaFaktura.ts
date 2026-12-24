/**
 * Souhrnná faktura – jedna faktura za víc zakázek firemního zákazníka.
 *
 * Čistá logika (výběr zakázek, položky, součty) je od zavedení automatické
 * faktury ve sdíleném modulu `supabase/functions/_shared/fakturaZeZakazky.ts`,
 * aby ji server (edge funkce faktury-automaticky – měsíční koncepty) počítal
 * stejným kódem jako aplikace. Tady zůstává jen to, co patří prohlížeči:
 * období v místním čase a jméno technika podle ROOT_OWNER_ID aplikace.
 * Načtení z databáze a zápis dělá stránka Faktury (`src/pages/Invoices.tsx`,
 * dialog `Invoices/SouhrnnaFakturaDialog.tsx`), vazbu faktura ↔ zakázky drží
 * tabulka `invoice_tickets` (migrace 20260927130000).
 *
 *   - období: `parseDatum` / `startOfDay` / `endOfDay` ze Statistik
 *   - storno: `jeStornoStav` (stornoStav) – stejné pravidlo jako Statistiky
 *   - datum vydání: koncový stav + `completed_at`, jinak poslední změna
 *     (stejné pravidlo jako `datumVydani` ve Statistikách a na serveru)
 */

import { endOfDay, parseDatum, startOfDay, type DateRange } from "../pages/Statistics/obdobi";
import { technikPrace } from "./rootOwner";
import {
  opravyZJsonuS,
  poznamkaSouhrnuText,
  zakazkaZRadkuS,
  type OpravaZakazky,
  type RadekZakazky,
  type ZakazkaProSouhrn,
} from "../../supabase/functions/_shared/fakturaZeZakazky.ts";

export {
  MAX_NAZEV_POLOZKY,
  SLOUPCE_ZAKAZKY,
  normalizujIco,
  jeFiremniZakaznik,
  patriZakaznikovi,
  pocetZakazek,
  pluralZakazky,
  datumVydaniZakazky,
  denVPraze,
  duzp,
  dataPriVystaveni,
  kandidatZeZakazky,
  vyberKandidaty,
  vychoziVyber,
  cenaBezDph,
  nazevPolozkySModelem,
  oznaceniZakazky,
  denPlneniText,
  nazevRadkuZakazky,
  polozkaZOpravy,
  polozkyFakturyZeZakazky,
  sestavPolozky,
  vazbyZVyberu,
  souhrnVyberu,
} from "../../supabase/functions/_shared/fakturaZeZakazky.ts";
export type {
  OpravaZakazky,
  ZakazkaProSouhrn,
  Kandidat,
  VyberKandidatu,
  NastaveniDph,
  SouhrnVyberu,
} from "../../supabase/functions/_shared/fakturaZeZakazky.ts";

/** Provedené opravy z JSONu zakázky; práce majitele aplikace jde na fakturu bez jména. */
export function opravyZJsonu(json: unknown): OpravaZakazky[] {
  return opravyZJsonuS(json, (r) => technikPrace(r));
}

export function zakazkaZRadku(r: RadekZakazky): ZakazkaProSouhrn {
  return zakazkaZRadkuS(r, (o) => technikPrace(o));
}

// ─── Období (místní čas prohlížeče) ──────────────────────────

/** „RRRR-MM“ → celý měsíc v místním čase. */
export function obdobiZMesice(mesic: string): DateRange | null {
  const m = /^(\d{4})-(\d{2})$/.exec(mesic.trim());
  if (!m) return null;
  const rok = Number(m[1]);
  const mes = Number(m[2]) - 1;
  if (mes < 0 || mes > 11) return null;
  return { start: new Date(rok, mes, 1, 0, 0, 0, 0), end: endOfDay(new Date(rok, mes + 1, 0)) };
}

/** Od–do (RRRR-MM-DD, oba dny včetně). Obrácené pořadí se prohodí. */
export function obdobiOdDo(od: string, doDne: string): DateRange | null {
  const a = parseDatum(od);
  const b = parseDatum(doDne);
  if (!a || !b) return null;
  const [z, k] = a <= b ? [a, b] : [b, a];
  return { start: startOfDay(z), end: endOfDay(k) };
}

/**
 * Výchozí měsíc dialogu. Firmy se fakturují po skončení měsíce, takže
 * v prvních dnech měsíce (do 10.) se nabídne ten minulý, jinak běžící.
 */
export function vychoziMesic(now: Date): string {
  const d = now.getDate() <= 10 ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : now;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function datumCesky(d: Date): string {
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
}

/** „1. 9. 2026 – 30. 9. 2026“. */
export function popisObdobi(r: DateRange): string {
  return `${datumCesky(r.start)} – ${datumCesky(r.end)}`;
}

/** Poznámka na faktuře – odkud položky jsou. */
export function poznamkaSouhrnu(r: DateRange, pocet: number): string {
  return poznamkaSouhrnuText(popisObdobi(r), pocet);
}
