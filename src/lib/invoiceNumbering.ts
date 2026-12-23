import { KIND_VS_PREFIX, type InvoiceKind } from "../pages/Invoices/types";

/**
 * Zástupné číslo konceptu. Číslo z řady přidělí databáze až při vystavení
 * (trigger invoices_cislo_pri_vystaveni), aby čísla šla po sobě podle data
 * vystavení a smazaný koncept nenechal v řadě díru.
 */
const PREDPONA_KONCEPTU = "KONCEPT-";

export function konceptCislo(): string {
  const znaky = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let kod = "";
  const nahoda = new Uint32Array(8);
  crypto.getRandomValues(nahoda);
  for (const n of nahoda) kod += znaky[n % znaky.length];
  return `${PREDPONA_KONCEPTU}${kod}`;
}

/** Koncept, který číslo z řady teprve dostane. */
export function jeCisloKonceptu(cislo: string | null | undefined): boolean {
  return !!cislo && cislo.startsWith(PREDPONA_KONCEPTU);
}

/** Číslo dokladu k zobrazení: koncept bez čísla se ukáže jako „Koncept“. */
export function zobrazCislo(cislo: string | null | undefined): string {
  return jeCisloKonceptu(cislo) ? "Koncept" : cislo || "";
}

/**
 * Variabilní symbol z čísla dokladu.
 *
 * Bere jen číslice a vpředu přidá číslici druhu dokladu, protože číselné řady
 * běží zvlášť: bez ní by „FV2026-0001" i „ZF2026-0001" daly „20260001" a banka
 * by dvě platby nerozeznala. Symbol smí mít nejvýš deset číslic, proto se
 * číslo v krajním případě zkracuje zprava – rozlišení druhu je důležitější
 * než poslední číslice pořadí.
 */
export function invoiceNumberToVS(invoiceNumber: string, kind: InvoiceKind = "invoice"): string {
  const cislice = invoiceNumber.replace(/[^0-9]/g, "");
  return `${KIND_VS_PREFIX[kind]}${cislice}`.slice(0, 10);
}
