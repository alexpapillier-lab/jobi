/**
 * Příjem reklamace a převod reklamace na zakázku – čistá logika bez Reactu.
 *
 * Okno „Nová reklamace“ (src/pages/Orders/NovaReklamacePanel.tsx) drží
 * rozepsanou reklamaci jako koncept (KonceptReklamace) v localStorage –
 * stejně jako příjem zakázky. Tady je:
 *  - výchozí koncept a předvyplnění ze zdrojové zakázky,
 *  - ověření povinných polí (stejná pravidla jako u příjmu zakázky tam,
 *    kde pole existuje i u reklamace) a krátký důvod k tlačítku,
 *  - zákonná lhůta 30 dní na vyřízení (§ 2173 OZ / § 19 ZOS) jako výchozí termín,
 *  - převod konceptu na řádek warranty_claims,
 *  - převod reklamace na koncept zakázky („Není to reklamace → založit zakázku“).
 *
 * Systémový stav STAV_PREVEDENO není ve stavech servisu (service_statuses
 * jsou sdílené se zakázkami – nový stav by se nabízel i u zakázek). Detail
 * a seznam ho znají přes META_PREVEDENO; viz Orders.tsx (getByKey / isFinal).
 */
import type { StatusMeta } from "../state/StatusesStore";
import type { WarrantyClaimInsert, WarrantyClaimRow } from "../pages/Orders/hooks/useWarrantyClaims";
import type { DeviceRow, NewOrderDraft } from "../pages/Orders/typy";
import type { ClaimResolutionItem } from "../pages/Orders/reklamaceZakroky";
import { isEmailValid, isIcoValid, isPhoneValid, isZipValid } from "../pages/Orders/formatovani";
import { tr } from "../i18n/preklad";

/** Zákonná lhůta na vyřízení reklamace spotřebitele (dny). */
export const LHUTA_VYRIZENI_DNI = 30;

/** Systémový koncový stav reklamace převedené na zakázku. */
export const STAV_PREVEDENO = "prevedeno_na_zakazku";

export const META_PREVEDENO: StatusMeta = {
  key: STAV_PREVEDENO,
  get label() { return tr("Převedeno na zakázku"); },
  bg: "#64748b",
  fg: "#ffffff",
  isFinal: true,
};

/** Klíč konceptu v localStorage (jiný než u zakázky, ať se nepřepisují). */
export const NOVA_REKLAMACE_KONCEPT_KEY = "jobi_nova_reklamace_koncept_v1";

/** Oprava zdrojové zakázky, kterou zákazník může reklamovat. */
export type ReklamovanaOprava = { id: string; name: string; price?: number };

/** Co si koncept pamatuje ze zdrojové zakázky (přežije i přenačtení aplikace). */
export type ZdrojReklamace = {
  ticketId: string;
  kod: string | null;
  /** tickets.warranty_until (RRRR-MM-DD) – záruka na opravu. */
  zarukaDo: string | null;
  /** Provedené opravy zdrojové zakázky – nabídka k zaškrtnutí. */
  opravy: ReklamovanaOprava[];
  deviceBrand: string | null;
  deviceModel: string | null;
  deviceImei: string | null;
  customerAddressCountry: string | null;
};

export type KonceptReklamace = {
  zdroj: ZdrojReklamace | null;
  /** Uživatel zvolil „Reklamace bez propojení na zakázku“ (oprava odjinud). */
  bezZakazky: boolean;
  branchId: string | null;
  /** Firma (IČO) reklamace bez zakázky; u reklamace k zakázce ji převezme databáze ze zakázky. */
  firmaId?: string | null;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  company: string;
  ico: string;
  customerInfo: string;
  deviceLabel: string;
  serialOrImei: string;
  devicePasscode: string;
  deviceCondition: string;
  deviceAccessories: string;
  handoffMethod: string;
  /** Popis reklamované závady – povinný (warranty_claims.notes). */
  popisZavady: string;
  /** Poznámka pro technika (warranty_claims.device_note). */
  poznamkaTechnik: string;
  /** Předpokládaný termín vyřízení (ISO); null = zákonná lhůta od přijetí. */
  terminVyrizeni: string | null;
  /** Id oprav ze `zdroj.opravy`, které zákazník reklamuje. */
  reklamovaneOpravy: string[];
  /** Přijímací fotky jako data URL – nahrají se po založení reklamace. */
  fotky: string[];
  /** Objednávka z webu, ze které reklamace vzniká – po založení se převede. */
  objednavka: ObjednavkaReklamace | null;
  /**
   * Přijatá zakázka, která se ukázala jako reklamace (zařízení přijelo jako
   * nová zakázka). Údaje z příjmu jdou do reklamace, zdrojem je původní
   * oprava a přijatá zakázka se po založení přesune do smazaných.
   */
  prijata?: PrijataZakazka | null;
};

/** Přijatá zakázka, ze které reklamace vzniká (viz KonceptReklamace.prijata). */
export type PrijataZakazka = { ticketId: string; kod: string | null; fotky: string[]; smazat: boolean };

/** Odkaz na objednávku z webu (Zakázky → Příchozí objednávky → Reklamace). */
export type ObjednavkaReklamace = { id: string; cislo: string; zdroj: string | null };

export function vychoziKoncept(handoffMethod = ""): KonceptReklamace {
  return {
    zdroj: null,
    bezZakazky: false,
    branchId: null,
    customerId: null,
    customerName: "",
    customerPhone: "",
    customerEmail: "",
    addressStreet: "",
    addressCity: "",
    addressZip: "",
    company: "",
    ico: "",
    customerInfo: "",
    deviceLabel: "",
    serialOrImei: "",
    devicePasscode: "",
    deviceCondition: "",
    deviceAccessories: "",
    handoffMethod,
    popisZavady: "",
    poznamkaTechnik: "",
    terminVyrizeni: null,
    reklamovaneOpravy: [],
    fotky: [],
    objednavka: null,
    prijata: null,
  };
}

/** Koncept načtený z localStorage – doplní pole, která starší uložení nemělo. */
export function nactiKoncept(raw: unknown, handoffMethod = ""): KonceptReklamace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<KonceptReklamace>;
  const v = vychoziKoncept(handoffMethod);
  const text = (x: unknown, d: string) => (typeof x === "string" ? x : d);
  return {
    ...v,
    zdroj: r.zdroj && typeof r.zdroj === "object" && typeof r.zdroj.ticketId === "string"
      ? { ...r.zdroj, opravy: Array.isArray(r.zdroj.opravy) ? r.zdroj.opravy : [] }
      : null,
    bezZakazky: r.bezZakazky === true,
    branchId: typeof r.branchId === "string" ? r.branchId : null,
    firmaId: typeof r.firmaId === "string" ? r.firmaId : null,
    customerId: typeof r.customerId === "string" ? r.customerId : null,
    customerName: text(r.customerName, ""),
    customerPhone: text(r.customerPhone, ""),
    customerEmail: text(r.customerEmail, ""),
    addressStreet: text(r.addressStreet, ""),
    addressCity: text(r.addressCity, ""),
    addressZip: text(r.addressZip, ""),
    company: text(r.company, ""),
    ico: text(r.ico, ""),
    customerInfo: text(r.customerInfo, ""),
    deviceLabel: text(r.deviceLabel, ""),
    serialOrImei: text(r.serialOrImei, ""),
    devicePasscode: text(r.devicePasscode, ""),
    deviceCondition: text(r.deviceCondition, ""),
    deviceAccessories: text(r.deviceAccessories, ""),
    handoffMethod: text(r.handoffMethod, handoffMethod),
    popisZavady: text(r.popisZavady, ""),
    poznamkaTechnik: text(r.poznamkaTechnik, ""),
    terminVyrizeni: typeof r.terminVyrizeni === "string" ? r.terminVyrizeni : null,
    reklamovaneOpravy: Array.isArray(r.reklamovaneOpravy) ? r.reklamovaneOpravy.filter((x): x is string => typeof x === "string") : [],
    fotky: Array.isArray(r.fotky) ? r.fotky.filter((x): x is string => typeof x === "string") : [],
    objednavka: r.objednavka && typeof r.objednavka === "object" && typeof r.objednavka.id === "string" && typeof r.objednavka.cislo === "string"
      ? { id: r.objednavka.id, cislo: r.objednavka.cislo, zdroj: typeof r.objednavka.zdroj === "string" ? r.objednavka.zdroj : null }
      : null,
    prijata: r.prijata && typeof r.prijata === "object" && typeof r.prijata.ticketId === "string"
      ? {
          ticketId: r.prijata.ticketId,
          kod: typeof r.prijata.kod === "string" ? r.prijata.kod : null,
          fotky: Array.isArray(r.prijata.fotky) ? r.prijata.fotky.filter((x): x is string => typeof x === "string") : [],
          smazat: r.prijata.smazat !== false,
        }
      : null,
  };
}

/** Je v konceptu něco rozepsaného? (Výchozí způsob převzetí se nepočítá.) */
export function jeKonceptRozepsany(k: KonceptReklamace): boolean {
  const v = vychoziKoncept(k.handoffMethod);
  if (k.zdroj || k.bezZakazky || k.customerId || k.objednavka || k.prijata || k.fotky.length > 0 || k.terminVyrizeni || k.reklamovaneOpravy.length > 0) return true;
  const pole: (keyof KonceptReklamace)[] = [
    "customerName", "customerPhone", "customerEmail", "addressStreet", "addressCity", "addressZip", "company", "ico", "customerInfo",
    "deviceLabel", "serialOrImei", "devicePasscode", "deviceCondition", "deviceAccessories", "popisZavady", "poznamkaTechnik",
  ];
  return pole.some((p) => String(k[p] ?? "").trim() !== String(v[p] ?? "").trim());
}

/** Zakázka, ze které se reklamace zakládá – stačí tvar TicketEx (bez Reactu). */
export type ZakazkaProReklamaci = {
  id: string;
  code?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  customerAddressStreet?: string | null;
  customerAddressCity?: string | null;
  customerAddressZip?: string | null;
  customerCompany?: string | null;
  customerIco?: string | null;
  customerInfo?: string | null;
  deviceLabel?: string | null;
  serialOrImei?: string | null;
  devicePasscode?: string | null;
  branchId?: string | null;
  warrantyUntil?: string | null;
  performedRepairs?: ReadonlyArray<{ id?: string | null; name?: string | null; price?: number | null }> | null;
  deviceBrand?: string | null;
  deviceModel?: string | null;
  deviceImei?: string | null;
  customerAddressCountry?: string | null;
  status?: string | null;
  deviceCondition?: string | null;
  deviceAccessories?: string | null;
  handoffMethod?: string | null;
  requestedRepair?: string | null;
  deviceNote?: string | null;
  firmaId?: string | null;
  diagnosticPhotosBefore?: ReadonlyArray<string> | null;
};

/** Provedené opravy zakázky jako nabídka k reklamaci (bez prázdných názvů). */
export function opravyZakazky(t: ZakazkaProReklamaci): ReklamovanaOprava[] {
  // Náhradní id podle pořadí v zakázce (ne po vyfiltrování) – zůstane stejné i po přenačtení.
  return (t.performedRepairs ?? [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => (r?.name ?? "").trim())
    .map(({ r, i }) => ({
      id: (r.id ?? "").trim() || `oprava-${i}`,
      name: (r.name ?? "").trim(),
      ...(typeof r.price === "number" && Number.isFinite(r.price) ? { price: r.price } : {}),
    }));
}

/**
 * Předvyplní koncept ze zdrojové zakázky: zákazník, zařízení, SN/IMEI,
 * heslo, pobočka a provedené opravy k zaškrtnutí. Co se týká reklamace
 * samotné (popis závady, poznámka, fotky, termín), zůstává. Stav zařízení
 * a příslušenství se nepřebírají – popisují zařízení při příjmu reklamace,
 * ne při původní opravě (stará „prasklý displej“ by na protokolu lhala).
 * Jediná provedená oprava se rovnou zaškrtne; víc oprav vybere uživatel.
 */
export function predvyplnZeZakazky(k: KonceptReklamace, t: ZakazkaProReklamaci): KonceptReklamace {
  const opravy = opravyZakazky(t);
  const s = (v: string | null | undefined) => (v ?? "").trim();
  return {
    ...k,
    zdroj: {
      ticketId: t.id,
      kod: t.code ?? null,
      zarukaDo: t.warrantyUntil ?? null,
      opravy,
      deviceBrand: t.deviceBrand ?? null,
      deviceModel: t.deviceModel ?? null,
      deviceImei: t.deviceImei ?? null,
      customerAddressCountry: t.customerAddressCountry ?? null,
    },
    bezZakazky: false,
    branchId: t.branchId ?? k.branchId,
    customerId: t.customerId ?? null,
    customerName: s(t.customerName),
    customerPhone: s(t.customerPhone),
    customerEmail: s(t.customerEmail),
    addressStreet: s(t.customerAddressStreet),
    addressCity: s(t.customerAddressCity),
    addressZip: s(t.customerAddressZip).replace(/\D/g, ""),
    company: s(t.customerCompany),
    ico: s(t.customerIco).replace(/\D/g, ""),
    customerInfo: s(t.customerInfo),
    deviceLabel: s(t.deviceLabel),
    serialOrImei: s(t.serialOrImei),
    devicePasscode: s(t.devicePasscode),
    reklamovaneOpravy: opravy.length === 1 ? [opravy[0].id] : [],
  };
}

/**
 * Je zakázka čerstvě přijatá (zařízení teprve přijelo), nebo jde o původní
 * opravu? Přijatá = neuzavřená a bez provedených oprav. Z takové zakázky
 * reklamace nevzniká „k ní“ – zákazník reklamuje dřívější opravu a tahle
 * zakázka je jen omylem založený příjem.
 */
export function jePrijataZakazka(t: ZakazkaProReklamaci, isFinal: (key: string) => boolean): boolean {
  if (t.status && isFinal(t.status)) return false;
  return opravyZakazky(t).length === 0;
}

/**
 * Koncept z přijaté zakázky: všechno z příjmu (zákazník, zařízení, SN,
 * heslo, stav, příslušenství, způsob převzetí, pobočka, fotky, závada).
 * Zdrojovou (původní) zakázku vybere uživatel, nebo se vybere sama.
 */
export function konceptZPrijateZakazky(k: KonceptReklamace, t: ZakazkaProReklamaci): KonceptReklamace {
  const s = (v: string | null | undefined) => (v ?? "").trim();
  return {
    ...k,
    zdroj: null,
    bezZakazky: false,
    objednavka: null,
    branchId: t.branchId ?? k.branchId,
    firmaId: t.firmaId ?? k.firmaId ?? null,
    customerId: t.customerId ?? null,
    customerName: s(t.customerName),
    customerPhone: s(t.customerPhone),
    customerEmail: s(t.customerEmail),
    addressStreet: s(t.customerAddressStreet),
    addressCity: s(t.customerAddressCity),
    addressZip: s(t.customerAddressZip).replace(/\D/g, ""),
    company: s(t.customerCompany),
    ico: s(t.customerIco).replace(/\D/g, ""),
    customerInfo: s(t.customerInfo),
    deviceLabel: s(t.deviceLabel),
    serialOrImei: s(t.serialOrImei) || s(t.deviceImei),
    devicePasscode: s(t.devicePasscode),
    deviceCondition: s(t.deviceCondition),
    deviceAccessories: s(t.deviceAccessories),
    handoffMethod: s(t.handoffMethod) || k.handoffMethod,
    popisZavady: s(t.requestedRepair) || k.popisZavady,
    poznamkaTechnik: s(t.deviceNote) || k.poznamkaTechnik,
    reklamovaneOpravy: [],
    prijata: {
      ticketId: t.id,
      kod: t.code ?? null,
      fotky: (t.diagnosticPhotosBefore ?? []).filter((u) => typeof u === "string" && u.trim()),
      smazat: true,
    },
  };
}

/**
 * Výběr původní zakázky ke konceptu z přijaté zakázky: zdroj, záruka
 * a opravy z původní, ale co je vyplněné z příjmu (dnešní stav zařízení,
 * převzetí, kontakt, SN…), zůstává – to platí teď, ne při původní opravě.
 */
export function predvyplnZachovatPrijem(k: KonceptReklamace, t: ZakazkaProReklamaci): KonceptReklamace {
  const z = predvyplnZeZakazky(k, t);
  const pole = [
    "customerName", "customerPhone", "customerEmail", "addressStreet", "addressCity", "addressZip",
    "company", "ico", "customerInfo", "deviceLabel", "serialOrImei", "devicePasscode",
  ] as const;
  const out: KonceptReklamace = { ...z, branchId: k.branchId ?? z.branchId, customerId: k.customerId ?? z.customerId };
  for (const p of pole) if (k[p].trim()) out[p] = k[p];
  return out;
}

/** Odpojí zdrojovou zakázku; vyplněné údaje zůstanou k ruční úpravě. */
export function odpojZdroj(k: KonceptReklamace): KonceptReklamace {
  return { ...k, zdroj: null, reklamovaneOpravy: [] };
}

export type MoznostiOvereni = {
  /** Nastavení → Průběh zakázky → Povinná pole a souhlasy: Telefon zákazníka povinný. */
  telefonPovinny: boolean;
};

/**
 * Chyby konceptu podle polí. Pravidla jako u příjmu zakázky
 * (useNovaZakazkaKoncept): zařízení povinné, telefon podle nastavení,
 * formát telefonu / e-mailu / PSČ / IČO; navíc povinný popis závady.
 */
export function chybyReklamace(k: KonceptReklamace, m: MoznostiOvereni): Record<string, string> {
  const e: Record<string, string> = {};
  if (m.telefonPovinny && !k.customerPhone.trim()) e.customerPhone = tr("Telefon je povinný.");
  else if (!isPhoneValid(k.customerPhone)) e.customerPhone = tr("Telefon vypadá neplatně.");
  if (!isEmailValid(k.customerEmail)) e.customerEmail = tr("E-mail vypadá neplatně.");
  if (!isZipValid(k.addressZip)) e.addressZip = tr("PSČ musí mít 5 číslic.");
  if (!isIcoValid(k.ico)) e.ico = tr("IČO musí mít 8 číslic.");
  if (!k.deviceLabel.trim()) e.deviceLabel = tr("Vyplňte zařízení.");
  if (!k.popisZavady.trim()) e.popisZavady = tr("Popište, co zákazník reklamuje.");
  return e;
}

/** Krátký důvod k tlačítku „Vytvořit reklamaci“ (pořadí jako ve formuláři). */
export function duvodBlokace(chyby: Record<string, string>): string | null {
  if (Object.keys(chyby).length === 0) return null;
  if (chyby.customerPhone) return chyby.customerPhone === tr("Telefon je povinný.") ? tr("Chybí telefon") : tr("Neplatný telefon");
  if (chyby.customerEmail) return tr("Neplatný e-mail");
  if (chyby.addressZip) return tr("Neplatné PSČ");
  if (chyby.ico) return tr("Neplatné IČO");
  if (chyby.deviceLabel) return tr("Chybí zařízení");
  if (chyby.popisZavady) return tr("Chybí popis závady");
  return tr("Zkontrolujte vyplněné údaje");
}

/** Zákonný termín vyřízení: přijetí + 30 dní. */
export function vychoziTerminVyrizeni(prijato: Date): string {
  const d = new Date(prijato.getTime());
  d.setDate(d.getDate() + LHUTA_VYRIZENI_DNI);
  return d.toISOString();
}

/** Termín je až po dni, kdy zákonných 30 dní od přijetí končí (v ten den je ještě v pořádku). */
export function terminZaLhutou(prijato: Date, termin: Date): boolean {
  const konec = new Date(prijato.getTime());
  konec.setDate(konec.getDate() + LHUTA_VYRIZENI_DNI);
  konec.setHours(23, 59, 59, 999);
  return termin.getTime() > konec.getTime();
}

const n = (v: string) => v.trim() || null;

/**
 * Koncept → řádek warranty_claims (bez service_id, kódu a stavu – ty
 * doplní useWarrantyClaims). Bez zadaného termínu se uloží zákonná lhůta.
 */
export function konceptNaReklamaci(k: KonceptReklamace, prijato: Date = new Date()): Omit<WarrantyClaimInsert, "service_id" | "code"> {
  const zdroj = k.zdroj;
  const vybrane = zdroj ? zdroj.opravy.filter((o) => k.reklamovaneOpravy.includes(o.id)) : [];
  return {
    source_ticket_id: zdroj?.ticketId ?? null,
    notes: k.popisZavady.trim(),
    received_at: prijato.toISOString(),
    expected_completion_at: k.terminVyrizeni || vychoziTerminVyrizeni(prijato),
    customer_id: k.customerId,
    customer_name: n(k.customerName),
    customer_phone: n(k.customerPhone),
    customer_email: n(k.customerEmail),
    customer_address_street: n(k.addressStreet),
    customer_address_city: n(k.addressCity),
    customer_address_zip: n(k.addressZip),
    customer_address_country: zdroj?.customerAddressCountry ?? null,
    customer_company: n(k.company),
    customer_ico: n(k.ico),
    customer_info: n(k.customerInfo),
    device_label: n(k.deviceLabel),
    device_brand: zdroj?.deviceBrand ?? null,
    device_model: zdroj?.deviceModel ?? null,
    device_serial: n(k.serialOrImei),
    device_imei: zdroj?.deviceImei ?? null,
    device_passcode: n(k.devicePasscode),
    device_condition: n(k.deviceCondition),
    device_accessories: n(k.deviceAccessories),
    device_note: n(k.poznamkaTechnik),
    handoff_method: n(k.handoffMethod),
    claimed_repairs: vybrane,
    ...(k.branchId ? { branch_id: k.branchId } : {}),
    // Reklamace k zakázce dostane firmu zakázky z databáze (trigger reklamace_firma).
    ...(!zdroj && k.firmaId ? { firma_id: k.firmaId } : {}),
  };
}

/** Sloupce z migrace 20261006100000 – starší databáze je nezná. */
export const NOVE_SLOUPCE_REKLAMACE = ["claimed_repairs", "intake_photos", "handoff_method", "converted_ticket_id", "converted_at"] as const;

/** Reklamované opravy uložené u reklamace (sloupec claimed_repairs). */
export function reklamovaneOpravyReklamace(claim: Pick<WarrantyClaimRow, "claimed_repairs"> | Partial<WarrantyClaimRow>): ReklamovanaOprava[] {
  const raw = (claim as { claimed_repairs?: unknown }).claimed_repairs;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is { id?: unknown; name?: unknown; price?: unknown } => !!x && typeof x === "object")
    .filter((x) => typeof x.name === "string" && x.name.trim())
    .map((x, i) => ({
      id: typeof x.id === "string" ? x.id : `oprava-${i}`,
      name: String(x.name),
      ...(typeof x.price === "number" ? { price: x.price } : {}),
    }));
}

/** Přijímací fotky reklamace (sloupec intake_photos). */
export function fotkyReklamace(claim: Partial<WarrantyClaimRow>): string[] {
  const raw = (claim as { intake_photos?: unknown }).intake_photos;
  return Array.isArray(raw) ? raw.filter((u): u is string => typeof u === "string" && !!u.trim()) : [];
}

/** Lze reklamaci převést na zakázku? Jen jednou a jen z neuzavřené. */
export function lzePrevestNaZakazku(
  claim: Pick<WarrantyClaimRow, "status"> & { converted_ticket_id?: string | null },
  isFinal: (key: string) => boolean,
): { ok: true } | { ok: false; duvod: string } {
  if (claim.converted_ticket_id || claim.status === STAV_PREVEDENO) return { ok: false, duvod: tr("Reklamace už je převedená na zakázku.") };
  if (claim.status && isFinal(claim.status)) return { ok: false, duvod: tr("Uzavřenou reklamaci nejde převést na zakázku.") };
  return { ok: true };
}

export type PodkladyPrevodu = {
  /** Výchozí způsoby převzetí / předání (Nastavení → Zakázky). */
  handoffDefault?: string;
  handbackDefault?: string;
  /** Kód zdrojové zakázky a její diagnostika (diagnostika reklamace se píše do ní). */
  zdrojKod?: string | null;
  zdrojDiagnostika?: string | null;
  /** Zákroky zapsané v reklamaci (resolution_summary). */
  zakroky?: ClaimResolutionItem[];
  /** Opravy, které zákazník reklamoval (claimed_repairs) – reklamaceNaZakazku je doplní samo. */
  reklamovane?: ReklamovanaOprava[];
};

// bez-prekladu-od: text se ukládá do diagnostiky zakázky a tiskne na protokol
/** Text diagnostiky nové zakázky: reklamované opravy, zákroky z reklamace a diagnostika zdrojové zakázky. */
export function diagnostikaZReklamace(claimCode: string, p: PodkladyPrevodu): string {
  const casti: string[] = [];
  const reklamovane = (p.reklamovane ?? []).filter((r) => r.name.trim());
  if (reklamovane.length > 0) {
    casti.push(
      `Reklamované opravy v reklamaci ${claimCode}:\n` +
        reklamovane.map((r) => `- ${r.name.trim()}${typeof r.price === "number" ? ` (${r.price} Kč)` : ""}`).join("\n"),
    );
  }
  const zakroky = (p.zakroky ?? []).filter((z) => z.name.trim());
  if (zakroky.length > 0) {
    casti.push(
      `Zákroky v reklamaci ${claimCode}:\n` +
        zakroky.map((z) => `- ${z.name.trim()}${typeof z.price === "number" ? ` (${z.price} Kč)` : ""}${z.description?.trim() ? ` – ${z.description.trim()}` : ""}`).join("\n"),
    );
  }
  const diag = (p.zdrojDiagnostika ?? "").trim();
  if (diag) {
    const odkud = p.zdrojKod?.trim() ? `Diagnostika ze zakázky ${p.zdrojKod.trim()}` : "Diagnostika původní zakázky";
    casti.push(`${odkud} (reklamace ${claimCode}):\n${diag}`);
  }
  return casti.join("\n\n");
}
// bez-prekladu-do

/** Řádek `ticket_comments` tak, jak ho převod čte ze zdrojové zakázky. */
export type KomentarKPrevodu = {
  author: string;
  author_id: string | null;
  author_nickname: string | null;
  author_avatar_url: string | null;
  content: string;
  pinned: boolean;
  created_at: string;
};

/**
 * Komentáře k nové zakázce vzniklé převodem reklamace: kopie komentářů
 * zakázky, ze které reklamace vznikla (detail reklamace ukazuje právě je –
 * bývá v nich třeba kontakt, s kým se komunikuje). Autor, datum i připnutí
 * zůstávají, text dostane předponu s kódem reklamace, ať je v nové zakázce
 * poznat, odkud komentář je. Prázdné texty se vynechají.
 */
export function komentareProPrevod(komentare: KomentarKPrevodu[], claimCode: string, serviceId: string, cilTicketId: string) {
  return komentare
    .filter((k) => k.content.trim())
    .map((k) => ({
      ticket_id: cilTicketId,
      service_id: serviceId,
      author: k.author,
      author_id: k.author_id,
      author_nickname: k.author_nickname,
      author_avatar_url: k.author_avatar_url,
      content: `[Z reklamace ${claimCode}] ${k.content}`,
      pinned: k.pinned,
      created_at: k.created_at,
    }));
}

/** Koncept zakázky vzniklé převodem reklamace – navíc text diagnostiky a hotové fotky. */
export type KonceptZakazkyZReklamace = NewOrderDraft & {
  /** Jde do tickets.diagnostic_text (createTicket čte newDraft.diagnosticText). */
  diagnosticText: string;
  /** Reklamace má kartu zákazníka: createTicket ji použije a nehledá podle telefonu. */
  kartaZReklamace: boolean;
  /** Už nahrané přijímací fotky (odkazy), jdou rovnou do diagnostic_photos_before. */
  hotoveFotkyPred: string[];
  /**
   * Sloupce zakázky, které formulář příjmu nemá, ale reklamace ano: IMEI
   * (když je i sériové číslo), značka a model zvlášť a datum přijetí –
   * zakázka má začínat dnem, kdy zákazník zařízení přinesl, ne dnem převodu.
   * createTicket je zapíše k první zakázce.
   */
  sloupceNavic: { device_imei: string | null; device_brand: string | null; device_model: string | null; created_at: string | null };
};

/**
 * Reklamace → koncept nové zakázky (cesta useOrderActions.createTicket):
 * zákazník, zařízení, SN/IMEI, popis závady jako požadovaná oprava, stav
 * a příslušenství, poznámka pro technika s odkazem na reklamaci, přijímací
 * fotky, diagnostika (zákroky + diagnostika zdrojové zakázky) a pobočka.
 * Cena a opravy se nepřebírají – zakázka se teprve nacení.
 */
export function reklamaceNaZakazku(claim: WarrantyClaimRow, p: PodkladyPrevodu = {}): KonceptZakazkyZReklamace {
  const s = (v: string | null | undefined) => (v ?? "").trim();
  // bez-prekladu: název zařízení se ukládá k zakázce
  const nazev = s(claim.device_label) || [s(claim.device_brand), s(claim.device_model)].filter(Boolean).join(" ") || "Zařízení z reklamace";
  const zarizeni: DeviceRow = {
    deviceLabel: nazev,
    serialOrImei: s(claim.device_serial) || s(claim.device_imei),
    devicePasscode: s(claim.device_passcode),
    deviceCondition: s(claim.device_condition),
    deviceAccessories: s(claim.device_accessories),
    warrantyClaim: false,
    purchaseDate: "",
    purchaseProof: "",
    findMyOff: false,
    requestedRepair: s(claim.notes),
    handoffMethod: s((claim as { handoff_method?: string | null }).handoff_method) || (p.handoffDefault ?? ""),
    handbackMethod: p.handbackDefault ?? "",
    // bez-prekladu: poznámka se ukládá k zakázce
    deviceNote: [s(claim.device_note), `Převedeno z reklamace ${claim.code} – nejde o reklamaci.`].filter(Boolean).join("\n"),
    externalId: "",
    estimatedPrice: undefined,
    expectedCompletionAt: undefined,
  };
  return {
    customerId: claim.customer_id ?? undefined,
    kartaZReklamace: !!claim.customer_id,
    customerName: s(claim.customer_name),
    customerPhone: s(claim.customer_phone),
    customerEmail: s(claim.customer_email),
    addressStreet: s(claim.customer_address_street),
    addressCity: s(claim.customer_address_city),
    addressZip: s(claim.customer_address_zip).replace(/\D/g, ""),
    company: s(claim.customer_company),
    ico: s(claim.customer_ico).replace(/\D/g, ""),
    customerInfo: s(claim.customer_info),
    devices: [zarizeni],
    branchId: claim.branch_id ?? null,
    diagnosticText: diagnostikaZReklamace(claim.code, { ...p, reklamovane: p.reklamovane ?? reklamovaneOpravyReklamace(claim) }),
    hotoveFotkyPred: fotkyReklamace(claim),
    sloupceNavic: {
      // IMEI zvlášť jen tehdy, když do pole SN/IMEI šlo sériové číslo.
      device_imei: s(claim.device_serial) && s(claim.device_imei) ? s(claim.device_imei) : null,
      device_brand: s(claim.device_brand) || null,
      device_model: s(claim.device_model) || null,
      created_at: claim.received_at || claim.created_at || null,
    },
  };
}

/**
 * Čas přijetí a z něj dopočtený termín se při každém kliknutí na Vytvořit
 * liší. Do otisku pokusu nepatří, jinak by opakování po výpadku založilo
 * reklamaci podruhé. Termín, který člověk zadal sám, v otisku zůstává.
 */
export function bezCasuPrijmu(r: { received_at?: string | null; expected_completion_at?: string | null }): { received_at: null; expected_completion_at: string | null } {
  const dopocteny = !!r.received_at && r.expected_completion_at === vychoziTerminVyrizeni(new Date(r.received_at));
  return { received_at: null, expected_completion_at: dopocteny ? null : r.expected_completion_at ?? null };
}
