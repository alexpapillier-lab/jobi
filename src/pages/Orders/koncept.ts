/**
 * Rozepsaná nová zakázka (koncept) – klíče v localStorage, výchozí hodnoty,
 * načtení/uložení a zjištění, zda je koncept „špinavý“.
 * Vyneseno z Orders.tsx beze změny obsahu.
 */
import { getHandoffOptions } from "../../lib/handoffOptions";
import { normalizePhone } from "../../lib/phone";
import type { DeviceRow, NewOrderDraft } from "./typy";

export const NEW_ORDER_DRAFT_KEY = "jobsheet_new_order_draft_v1";
/** Zda je v okně Nová zakázka rozbalená sekce „Další údaje“. */
export const NEW_ORDER_MORE_OPEN_KEY = "jobsheet_new_order_more_open_v1";
/** Zda jsou u zařízení v nové zakázce rozbalené „Další údaje zařízení“. */
export const NEW_ORDER_DEVICE_MORE_OPEN_KEY = "jobsheet_new_order_device_more_open_v1";
export const NEW_ORDER_CUSTOMER_MORE_OPEN_KEY = "jobsheet_new_order_customer_more_open_v1";
/** Koncept odložený při přepnutí servisu. Maže se při odhlášení (předpona klíče). */
const klicServisu = (serviceId: string) => `${NEW_ORDER_DRAFT_KEY}__${serviceId}`;

export function safeLoadDraft(klic: string = NEW_ORDER_DRAFT_KEY): NewOrderDraft | null {
  try {
    const raw = localStorage.getItem(klic);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (Array.isArray(parsed.devices)) {
      const draft = parsed as NewOrderDraft;
      const firstExpected = draft.devices[0]?.expectedCompletionAt ?? (draft as any).expectedCompletionAt;
      const migrated = {
        ...draft,
        devices: draft.devices.map((d: DeviceRow) => ({
          ...d,
          expectedCompletionAt: d.expectedCompletionAt ?? firstExpected ?? undefined,
          // Rozepsaný příjem z doby před zárukou a Find My – pole musí být, jinak by inputy byly neřízené.
          warrantyClaim: d.warrantyClaim ?? false,
          purchaseDate: d.purchaseDate ?? "",
          purchaseProof: d.purchaseProof ?? "",
          findMyOff: d.findMyOff ?? false,
        })),
      };
      delete (migrated as any).expectedCompletionAt;
      return migrated;
    }
    const d = defaultDraft();
    const def = defaultDeviceRow();
    const migrated: NewOrderDraft = {
      ...d,
      customerId: parsed.customerId,
      customerName: parsed.customerName ?? "",
      customerPhone: parsed.customerPhone ?? "",
      customerEmail: parsed.customerEmail ?? "",
      addressStreet: parsed.addressStreet ?? "",
      addressCity: parsed.addressCity ?? "",
      addressZip: parsed.addressZip ?? "",
      company: parsed.company ?? "",
      ico: parsed.ico ?? "",
      customerInfo: parsed.customerInfo ?? "",
      devices: [{
        deviceLabel: parsed.deviceLabel ?? def.deviceLabel,
        serialOrImei: parsed.serialOrImei ?? def.serialOrImei,
        devicePasscode: parsed.devicePasscode ?? def.devicePasscode,
        deviceCondition: parsed.deviceCondition ?? def.deviceCondition,
        deviceAccessories: parsed.deviceAccessories ?? def.deviceAccessories,
        warrantyClaim: def.warrantyClaim,
        purchaseDate: def.purchaseDate,
        purchaseProof: def.purchaseProof,
        findMyOff: def.findMyOff,
        requestedRepair: parsed.requestedRepair ?? def.requestedRepair,
        handoffMethod: parsed.handoffMethod ?? def.handoffMethod,
        handbackMethod: parsed.handbackMethod ?? def.handbackMethod,
        deviceNote: parsed.deviceNote ?? def.deviceNote,
        externalId: parsed.externalId ?? def.externalId,
        estimatedPrice: parsed.estimatedPrice ?? def.estimatedPrice,
        expectedCompletionAt: (parsed as any).expectedCompletionAt ?? undefined,
      }],
      diagnosticPhotosBefore: parsed.diagnosticPhotosBefore,
    };
    return migrated;
  } catch {
    return null;
  }
}

export function safeSaveDraft(draft: NewOrderDraft | null, klic: string = NEW_ORDER_DRAFT_KEY) {
  try {
    if (!draft) localStorage.removeItem(klic);
    else localStorage.setItem(klic, JSON.stringify(draft));
  } catch {
    // ignore
  }
}

/**
 * Přepnutí servisu: rozepsaná zakázka se odloží ke svému servisu a vrátí se
 * ta, kterou má rozepsanou nový. Zákazník, pobočka ani opravy z ceníku do
 * jiného servisu nepatří.
 */
export function vymenKonceptPriPrepnuti(drivejsi: string, novy: string, rozepsany: NewOrderDraft): NewOrderDraft {
  safeSaveDraft(isDraftDirty(rozepsany) ? rozepsany : null, klicServisu(drivejsi));
  return vyzvedniOdlozenyKoncept(novy) ?? defaultDraft();
}

/** Odložený koncept servisu; vyzvednutím se z úložiště odebere. */
export function vyzvedniOdlozenyKoncept(serviceId: string): NewOrderDraft | null {
  const odlozeny = safeLoadDraft(klicServisu(serviceId));
  if (odlozeny) safeSaveDraft(null, klicServisu(serviceId));
  return odlozeny;
}
export function defaultDeviceRow(): DeviceRow {
  const handoffOpts = getHandoffOptions();
  // bez-prekladu-od: hodnoty uložené v zakázkách
  const defaultReceive = handoffOpts.receiveMethods.includes("Osobně") ? "Osobně" : "";
  const defaultReturn = handoffOpts.returnMethods.includes("Osobně") ? "Osobně" : "";
  // bez-prekladu-do
  return {
    deviceLabel: "",
    serialOrImei: "",
    devicePasscode: "",
    deviceCondition: "",
    deviceAccessories: "",
    warrantyClaim: false,
    purchaseDate: "",
    purchaseProof: "",
    findMyOff: false,
    requestedRepair: "",
    handoffMethod: defaultReceive,
    handbackMethod: defaultReturn,
    deviceNote: "",
    externalId: "",
    estimatedPrice: undefined,
    expectedCompletionAt: undefined,
  };
}

export function defaultDraft(): NewOrderDraft {
  return {
    customerId: undefined,
    customerName: "",
    customerPhone: "",
    customerEmail: "",
    addressStreet: "",
    addressCity: "",
    addressZip: "",
    company: "",
    ico: "",
    customerInfo: "",

    devices: [defaultDeviceRow()],

    diagnosticPhotosBefore: undefined,
  };
}

export function isDraftDirty(d: NewOrderDraft) {
  const def = defaultDraft();
  const norm = (v: any) => (typeof v === "string" ? v.trim() : v);
  for (const k of ["customerId", "customerName", "customerPhone", "customerEmail", "addressStreet", "addressCity", "addressZip", "company", "ico", "customerInfo"]) {
    if (norm((d as any)[k]) !== norm((def as any)[k])) return true;
  }
  if (d.fotoToken) return true;
  if ((d.diagnosticPhotosBefore?.length ?? 0) !== (def.diagnosticPhotosBefore?.length ?? 0)) return true;
  if (d.devices.length !== def.devices.length) return true;
  for (let i = 0; i < d.devices.length; i++) {
    const dev = d.devices[i];
    const devDef = def.devices[i] ?? defaultDeviceRow();
    for (const k of Object.keys(devDef) as (keyof DeviceRow)[]) {
      if (norm((dev as any)[k]) !== norm((devDef as any)[k])) return true;
    }
  }
  return false;
}

/** Zákazník z databáze, jak ho předvyplňuje „+ Nová zakázka“ z karty zákazníka. */
export type ZakaznikDoKonceptu = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  ico: string | null;
  address_street: string | null;
  address_city: string | null;
  address_zip: string | null;
  note: string | null;
};

/**
 * Patří rozepsaná zakázka někomu jinému než tomuhle zákazníkovi?
 * Samotný zákazník bez zařízení (formulář se jen otevřel a zavřel) se jako
 * rozepsaná práce nepočítá.
 */
export function konceptJinehoZakaznika(d: NewOrderDraft, z: ZakaznikDoKonceptu): boolean {
  const jiny = d.customerId ? d.customerId !== z.id : d.customerName.trim() !== "" && d.customerName.trim() !== (z.name ?? "").trim();
  if (!jiny) return false;
  const bezZakaznika = { ...defaultDraft(), devices: d.devices, diagnosticPhotosBefore: d.diagnosticPhotosBefore };
  return isDraftDirty(bezZakaznika);
}

/**
 * Souhlasy se SMS patří k telefonnímu číslu. Vybere-li se jiný zákazník s jiným
 * číslem, zaškrtnutí od předchozího se zahodí (předem zaškrtávané druhy se
 * podle nastavení servisu doplní znovu).
 */
export function bezCizichSouhlasu(d: NewOrderDraft, novyTelefon: string | null | undefined): NewOrderDraft {
  const drive = normalizePhone(d.customerPhone);
  if (!drive || drive === normalizePhone(novyTelefon ?? "")) return d;
  return { ...d, smsSouhlasy: undefined, smsSouhlasyPredvyplneno: undefined };
}

/**
 * Doplní zákazníka do konceptu. U téhož zákazníka zůstává, co už je napsané,
 * a doplní se jen prázdná pole. U jiného se vymění všechny údaje najednou:
 * dřív se vyměnila jen vazba (customerId) a zakázka zákazníka B nesla jméno
 * a telefon zákazníka A z předchozího otevření formuláře.
 */
export function konceptSeZakaznikem(d: NewOrderDraft, z: ZakaznikDoKonceptu): NewOrderDraft {
  const stejny = d.customerId === z.id;
  const vyber = (rozepsane: string, zKarty: string | null) => (stejny && rozepsane.trim() ? rozepsane : zKarty ?? "");
  const customerPhone = vyber(d.customerPhone, z.phone);
  return {
    ...bezCizichSouhlasu(d, customerPhone),
    customerId: z.id,
    customerName: vyber(d.customerName, z.name),
    customerPhone,
    customerEmail: vyber(d.customerEmail, z.email),
    addressStreet: vyber(d.addressStreet, z.address_street),
    addressCity: vyber(d.addressCity, z.address_city),
    addressZip: vyber(d.addressZip, z.address_zip),
    company: vyber(d.company, z.company),
    ico: vyber(d.ico, z.ico),
    customerInfo: vyber(d.customerInfo, z.note),
  };
}
