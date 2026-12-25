/**
 * Data dokumentu pro JobiDocs (v2): typovaný objekt místo řetězců.
 *
 * Čísla jsou čísla, data ISO; formátování (Kč, datum, skloňování) dělá
 * renderer v JobiDocs, takže vypadá stejně v náhledu, na tiskárně
 * i ve webové verzi.
 */
import { zarukaDo } from "./zarukaOpravy";
import { radkyPoli, textPoli, type TypZarizeni } from "../../supabase/functions/_shared/obory";
import type { DocumentData, LineItem, Party } from "../../jobidocs/core/types";
import { hrubaCena, konecnaCena } from "./slevaZakazky";
import type { TicketEx } from "../pages/Orders";
import type { WarrantyClaimRow } from "../pages/Orders/hooks/useWarrantyClaims";
import { reklamovaneOpravyReklamace } from "./reklamacePrijem";
import type { CompanyData } from "./companyData";
import { portalUrl } from "./portal";
import { technikPrace } from "./rootOwner";
import { mapujPodpisPrevzeti, obrazekPodpisuPrevzeti, souhlasDoDokumentu, type PodpisPrevzeti } from "./souhlasPrevzeti";

export type { DocumentData } from "../../jobidocs/core/types";


const s = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function serviceParty(cd: CompanyData | Record<string, unknown>): Party {
  const c = cd as Record<string, unknown>;
  const address = [s(c.addressStreet), [s(c.addressZip), s(c.addressCity)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return {
    name: s(c.name) ?? s(c.abbreviation),
    ico: s(c.ico),
    dic: s(c.dic),
    address: address || undefined,
    phone: s(c.phone),
    email: s(c.email),
    web: s(c.website)?.replace(/^https?:\/\//, ""),
    registration: s(c.registration),
  };
}

function addressOf(street?: string | null, city?: string | null, zip?: string | null): string | undefined {
  const out = [s(street), [s(zip), s(city)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return out || undefined;
}

/** Kontrola po opravě pro tisk; bez založené kontroly se blok v šabloně nevykreslí. */
function kontrolaDoDokumentu(kontrola: TicketEx["testChecklist"]): DocumentData["checklist"] {
  if (!kontrola || kontrola.polozky.length === 0) return undefined;
  const stav = { ok: "ok", chyba: "fail", neoverovano: "skipped" } as const;
  return {
    title: kontrola.sablonaNazev,
    // Poznámka má smysl jen u chyby; u OK by v protokolu mátla.
    items: kontrola.polozky.map((p) => ({ text: p.text, status: p.stav ? stav[p.stav] : null, note: p.stav === "chyba" ? p.poznamka?.trim() || undefined : undefined })),
  };
}

function repairsToItems(ticket: TicketEx): LineItem[] {
  return (ticket.performedRepairs ?? [])
    .filter((r) => r && (r.name ?? "").trim())
    .map((r) =>
      // Hodinová práce: hodiny × sazba, aby zákazník viděl, za co platí.
      r.type === "hourly" && (r.hodiny ?? 0) > 0
        ? { name: technikPrace(r) ? `${r.name} (${technikPrace(r)})` : r.name, qty: r.hodiny!, unit: "h", unitPrice: r.sazba ?? undefined, total: r.price ?? undefined }
        : { name: r.name, qty: 1, unit: "ks", unitPrice: r.price ?? undefined, total: r.price ?? undefined },
    );
}

/** Přičte měsíce bez přetečení: 31. 1. + 1 měsíc = 28./29. 2., ne 3. 3. */
export function pridejMesice(d: Date, mesicu: number): Date {
  const den = d.getDate();
  const x = new Date(d.getTime());
  x.setDate(1);
  x.setMonth(x.getMonth() + mesicu);
  const posledni = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(den, posledni));
  return x;
}

/** Přičte dny na přesný okamžik – 45 dnů je 45 dnů, ne půldruhého měsíce. */
export function pridejDny(d: Date, dnu: number): Date {
  return new Date(d.getTime() + dnu * 24 * 60 * 60 * 1000);
}

/** Délka záruky zpětně z data u zakázky: celé měsíce, když sedí na den, jinak dny. */
function zarukaZeZakazky(until: string | undefined, vydano: string | undefined): DocumentData["warranty"] {
  if (!until) return undefined;
  const od = vydano ? new Date(vydano) : null;
  if (!od || Number.isNaN(od.getTime())) return { until };
  const den = until.slice(0, 10);
  const [rok, mesic, d] = den.split("-").map(Number);
  const mesicu = (rok - od.getFullYear()) * 12 + (mesic - 1 - od.getMonth());
  if (zarukaDo(od, mesicu) === den) return { months: mesicu, until };
  const dnu = Math.round((Date.UTC(rok, mesic - 1, d) - Date.UTC(od.getFullYear(), od.getMonth(), od.getDate())) / 86_400_000);
  return dnu > 0 ? { days: dnu, until } : { until };
}

/** Zakázkový list, záruční list, diagnostika. */
export function ticketDocumentData(ticket: TicketEx, cd: CompanyData | Record<string, unknown>, opts?: {
  completedAt?: string;
  warrantyMonths?: number;
  warrantyDays?: number;
  /** Typy zařízení servisu a doklad, pro který se vlastní pole vybírají (viditelnost pole). */
  typyZarizeni?: TypZarizeni[];
  misto?: "zakazkovyList" | "protokol";
}): DocumentData {
  const items = repairsToItems(ticket);
  const hruba = hrubaCena(items.map((it) => ({ price: it.total })));
  // Stejný výpočet jako itemsTotal() v jobidocs/core – jinak by řádek Sleva byl
  // na dokladu vidět, ale Celkem by zůstalo bez ní.
  const total = konecnaCena(hruba, ticket.discountType, ticket.discountValue);
  const hasPrices = items.some((it) => it.total != null);
  const t = ticket as TicketEx & { completedAt?: string | null; notes?: string; warrantyMonths?: number };
  const completed = opts?.completedAt ?? t.completedAt ?? undefined;
  // Délka záruky je slib servisu, ne údaj zakázky: bere se z nastavení
  // dokumentů servisu (viz zarucniDobaProTisk v documentHelpers.ts) a jen
  // pro jistotu se dá přebít údajem uloženým u zakázky.
  const warrantyMonths = opts?.warrantyMonths ?? t.warrantyMonths;
  const warrantyDays = warrantyMonths ? undefined : opts?.warrantyDays;
  let warrantyUntil: string | undefined;
  if (completed) {
    if (warrantyMonths) warrantyUntil = pridejMesice(new Date(completed), warrantyMonths).toISOString();
    else if (warrantyDays) warrantyUntil = pridejDny(new Date(completed), warrantyDays).toISOString();
  }
  // Servis bez délky v nastavení dokumentů: platí záruka zapsaná u zakázky
  // (Nastavení → záruka, nebo ruční datum) – jinak list tiskl větu bez délky.
  const zeZakazky = !warrantyMonths && !warrantyDays ? zarukaZeZakazky(s(ticket.warrantyUntil), completed) : undefined;
  const portalToken = (ticket as TicketEx & { portalToken?: string | null }).portalToken;
  // Podpis převzetí a elektronické odsouhlasení z webu (lib/souhlasPrevzeti):
  // dotahuje je tisk zvlášť, tady se jen převedou do dat dokumentu.
  const podpis: PodpisPrevzeti = { intakeSignatureUrl: s(ticket.intakeSignatureUrl), intakeConsent: (ticket as TicketEx & { intakeConsent?: PodpisPrevzeti["intakeConsent"] }).intakeConsent };
  return {
    number: ticket.code ?? undefined,
    // Odkaz na zákaznický portál – tiskne se jako QR, když si to servis v JobiDocs zapne.
    portalUrl: portalToken ? portalUrl(portalToken) : undefined,
    service: serviceParty(cd),
    customer: {
      name: s(ticket.customerName),
      company: s(ticket.customerCompany),
      ico: s(ticket.customerIco),
      phone: s(ticket.customerPhone),
      email: s(ticket.customerEmail),
      address: addressOf(ticket.customerAddressStreet, ticket.customerAddressCity, ticket.customerAddressZip),
      note: s(ticket.customerInfo),
    },
    device: {
      name: s(ticket.deviceLabel),
      serial: s(ticket.serialOrImei),
      passcode: s(ticket.devicePasscode),
      condition: s(ticket.deviceCondition),
      accessories: s(ticket.deviceAccessories),
      issue: s(ticket.requestedRepair) ?? s(ticket.issueShort),
      note: s(ticket.deviceNote),
      // Záruka a Find My z příjmu; null z databáze = neuvedeno, na doklad nejde nic.
      warrantyClaim: ticket.warrantyClaim ?? undefined,
      purchaseDate: s(ticket.purchaseDate),
      purchaseProof: s(ticket.purchaseProof),
      findMyOff: ticket.findMyOff ?? undefined,
      // Citlivá pole a pole skrytá pro tenhle doklad sem nikdy nejdou (radkyPoli).
      fields: s(textPoli(radkyPoli(opts?.typyZarizeni ?? [], ticket.deviceType, ticket.deviceFields, opts?.misto ?? "protokol"))),
    },
    dates: {
      received: ticket.createdAt,
      eta: s(ticket.expectedDoneAt),
      completed,
      diagnosed: ticket.diagnosticText ? new Date().toISOString() : undefined,
    },
    handoff: { receive: s(ticket.handoffMethod), return: s(ticket.handbackMethod) },
    items,
    discount: ticket.discountType && ticket.discountValue ? { type: ticket.discountType, value: ticket.discountValue } : undefined,
    totals: {
      total: hasPrices ? total : undefined,
      estimated: ticket.estimatedPrice ?? undefined,
      currency: "CZK",
      // Firma zakázky, která není plátce DPH (companyDataForFirma) – bez rekapitulace DPH.
      ...((cd as Record<string, unknown>).vatPayer === false ? { vatPayer: false } : {}),
    },
    diagnostic: s(ticket.diagnosticText),
    checklist: kontrolaDoDokumentu(ticket.testChecklist),
    // Náhradní zařízení – tiskne se ve smlouvě o zápůjčce.
    loaner: ticket.loaner
      ? {
          name: s(ticket.loaner.nazev),
          serial: s(ticket.loaner.seriove),
          accessories: s(ticket.loaner.prislusenstvi),
          deposit: ticket.loaner.kauce && ticket.loaner.kauce > 0 ? ticket.loaner.kauce : undefined,
          lentAt: s(ticket.loaner.pujceno),
          returnedAt: s(ticket.loaner.vraceno),
          note: s(ticket.loaner.poznamka),
        }
      : undefined,
    note: s(t.notes),
    photos: (ticket.diagnosticPhotos ?? []).filter((u) => typeof u === "string" && u.trim()),
    warranty: warrantyMonths ? { months: warrantyMonths, until: warrantyUntil } : warrantyDays ? { days: warrantyDays, until: warrantyUntil } : zeZakazky,
    // Záruka na provedenou opravu, jak ji databáze zapsala při vydání ({{ticket.warrantyUntil}}).
    ticket: { warrantyUntil: s(ticket.warrantyUntil) },
    extra: { external_id: ticket.externalId ?? "" },
    intakeSignature: obrazekPodpisuPrevzeti(podpis),
    consent: souhlasDoDokumentu(podpis.intakeConsent),
  };
}

/** Příjemka / výdejka reklamace. */
export function claimDocumentData(
  claim: WarrantyClaimRow,
  cd: CompanyData | Record<string, unknown>,
  originalTicketCode = "",
  opts?: { warrantyMonths?: number; warrantyDays?: number; releasedAt?: string }
): DocumentData {
  let items: LineItem[] = [];
  if (claim.resolution_summary?.trim().startsWith("[")) {
    try {
      const arr = JSON.parse(claim.resolution_summary) as Array<{ name?: string; price?: number }>;
      items = arr.filter((x) => x && x.name).map((x) => ({ name: String(x.name), qty: 1, unit: "ks", unitPrice: x.price, total: x.price }));
    } catch {
      items = [];
    }
  }
  // Záruka na výdejce reklamace: jen když se v rámci reklamace něco
  // opravovalo, a stejně dlouhá jako na záručním listu (nastavení dokumentů),
  // počítaná ode dne vydání.
  const released = s(claim.released_at) ?? opts?.releasedAt;
  const warrantyMonths = items.length ? opts?.warrantyMonths : undefined;
  const warrantyDays = items.length && !warrantyMonths ? opts?.warrantyDays : undefined;
  let warrantyUntil: string | undefined;
  if (released) {
    if (warrantyMonths) warrantyUntil = pridejMesice(new Date(released), warrantyMonths).toISOString();
    else if (warrantyDays) warrantyUntil = pridejDny(new Date(released), warrantyDays).toISOString();
  }
  return {
    number: claim.code,
    relatedNumber: originalTicketCode || undefined,
    service: serviceParty(cd),
    customer: {
      name: s(claim.customer_name),
      company: s(claim.customer_company),
      ico: s(claim.customer_ico),
      phone: s(claim.customer_phone),
      email: s(claim.customer_email),
      address: addressOf(claim.customer_address_street, claim.customer_address_city, claim.customer_address_zip),
    },
    device: {
      // s() na výsledku spojení: bez značky i modelu vrací join prázdný
      // řetězec, který ?? propustí dál a na dokladu zbude prázdná kolonka.
      name: s(claim.device_label) ?? s([s(claim.device_brand), s(claim.device_model)].filter(Boolean).join(" ")),
      serial: s(claim.device_serial),
      imei: s(claim.device_imei),
      passcode: s(claim.device_passcode),
      condition: s(claim.device_condition),
      accessories: s(claim.device_accessories),
      issue: s(claim.notes),
      note: s(claim.device_note),
    },
    dates: {
      received: s(claim.received_at) ?? claim.created_at,
      released,
      completed: s(claim.completed_at),
      eta: s(claim.expected_completion_at),
    },
    // Z příjmu reklamace (migrace 20261006100000); starší řádky je nemají.
    handoff: { receive: s((claim as { handoff_method?: string | null }).handoff_method) },
    items,
    totals: { currency: "CZK" },
    warranty: warrantyMonths ? { months: warrantyMonths, until: warrantyUntil } : warrantyDays ? { days: warrantyDays, until: warrantyUntil } : undefined,
    note: items.length ? undefined : s(claim.resolution_summary),
    extra: { reklamovaneOpravy: reklamovaneOpravyReklamace(claim).map((o) => o.name).join(", ") },
    // Elektronický souhlas z webu u reklamace z objednávky (stejné podmínky
    // jako zakázkový list) – tiskne se v kolonce podpisu zákazníka.
    ...podpisReklamace(claim),
  };
}

function podpisReklamace(claim: WarrantyClaimRow): Pick<DocumentData, "consent" | "intakeSignature"> {
  const podpis = mapujPodpisPrevzeti({ intake_consent: (claim as { intake_consent?: unknown }).intake_consent });
  if (!podpis.intakeConsent) return {};
  return { consent: souhlasDoDokumentu(podpis.intakeConsent), intakeSignature: obrazekPodpisuPrevzeti(podpis) };
}

/* Faktura → podklad dokladu je sdílený s edge funkcí api-invoices (PDF z API
   musí vypadat stejně jako tisk z aplikace). */
import { invoiceDocumentData as dokladFaktury, type DokladFaktury } from "../../supabase/functions/_shared/fakturaDokument";
export { nadpisDokladu } from "../../supabase/functions/_shared/fakturaDokument";
/** Podklad faktury je DocumentData – kdyby se tvary rozešly, ohlásí to typecheck tady. */
export const invoiceDocumentData: (...a: Parameters<typeof dokladFaktury>) => DocumentData = dokladFaktury;
const _sedi: DocumentData = {} as DokladFaktury;
void _sedi;
