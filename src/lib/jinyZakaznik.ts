import type { TicketEx } from "../pages/Orders/typy";

/**
 * Úprava zakázky přepsala jméno i telefon: jde o jiného člověka?
 *
 * Zakázka má kontakt opsaný na sobě a zároveň patří ke kartě zákazníka.
 * Uložení úprav kartu schválně nemění (oprava překlepu, nové číslo), takže
 * když obsluha zakázku přepsala na někoho jiného, zůstala v historii toho
 * původního (BC26000026, IRP26000105). Poznat to sama aplikace neumí – když
 * se změní obojí, zeptá se.
 */
export type KontaktZakazky = Pick<TicketEx,
  "customerId" | "customerName" | "customerPhone" | "customerEmail" | "customerAddressStreet" | "customerAddressCity" |
  "customerAddressZip" | "customerCompany" | "customerIco" | "customerInfo">;

/** Karta zákazníka z databáze (sloupce `SLOUPCE_KARTY`). */
export type KartaZakaznika = {
  id: string;
  email: string | null;
  address_street: string | null;
  address_city: string | null;
  address_zip: string | null;
  company: string | null;
  ico: string | null;
  note: string | null;
};
export const SLOUPCE_KARTY = "id,email,address_street,address_city,address_zip,company,ico,note";

const jmenoKlic = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Posledních 9 číslic – stejné číslo s předvolbou i bez ní je pořád stejné. */
const telefonKlic = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-9);

/** Změnilo se jméno i telefon zakázky, která už kartu má, a zákazníka nikdo nevybral výslovně? */
export function moznaJinyZakaznik(zaklad: Partial<KontaktZakazky> | null | undefined, upravene: Partial<KontaktZakazky>): boolean {
  if (!zaklad?.customerId) return false;
  // „Změnit zákazníka“ v úpravách: obsluha kartu vybrala sama.
  if (upravene.customerId !== undefined && upravene.customerId !== zaklad.customerId) return false;
  const [jmenoPred, jmenoPo] = [jmenoKlic(zaklad.customerName), jmenoKlic(upravene.customerName ?? zaklad.customerName)];
  const [telPred, telPo] = [telefonKlic(zaklad.customerPhone), telefonKlic(upravene.customerPhone ?? zaklad.customerPhone)];
  // Doplnění chybějícího údaje není změna člověka.
  if (!jmenoPred || !jmenoPo || !telPred || !telPo) return false;
  return jmenoPred !== jmenoPo && telPred !== telPo;
}

/** Formulář úprav nechává jen číslice; číslo s předvolbou bez plusu by se hledalo jako +420420… */
export function telefonProKartu(telefon: string): string {
  const t = telefon.trim();
  const cislice = t.replace(/\D/g, "");
  return /^42[01]\d{9}$/.test(cislice) ? `+${cislice}` : t;
}

const DALSI_UDAJE = [
  ["customerEmail", "email"],
  ["customerAddressStreet", "address_street"],
  ["customerAddressCity", "address_city"],
  ["customerAddressZip", "address_zip"],
  ["customerCompany", "company"],
  ["customerIco", "ico"],
  ["customerInfo", "note"],
] as const;

/**
 * Úpravy pro jiného člověka: e-mail, adresa, firma a poznámka, které obsluha
 * nepřepsala, patří původnímu zákazníkovi. Nahradí se údaji nové karty, jinak
 * se vyprázdní – jinak by doklad nebo e-mail odešel tomu původnímu.
 */
export function upravyProJinehoZakaznika<T extends Partial<KontaktZakazky>>(zaklad: Partial<KontaktZakazky>, upravene: T, karta: KartaZakaznika | null): T {
  const out: T = { ...upravene };
  for (const [pole, sloupec] of DALSI_UDAJE) {
    const pred = (zaklad[pole] ?? "").trim();
    const po = (upravene[pole] ?? pred).trim();
    if (po !== pred) continue;
    out[pole] = (karta?.[sloupec] ?? "") as T[typeof pole];
  }
  if (karta) out.customerId = karta.id;
  return out;
}
