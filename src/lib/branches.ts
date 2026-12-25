/**
 * Pobočky servisu.
 *
 * Pobočka je místo uvnitř servisu – ne nový servis. Nese adresu, telefon
 * a e-mail na dokumenty a do portálu, zkratku do čísla zakázky, vlastní
 * sklady a slouží jako filtr v Zakázkách, Kalendáři, Skladu a Statistikách.
 * Každý servis má aspoň jednu (výchozí) pobočku, kterou zakládá databáze.
 *
 * Tenhle modul je jediné místo s typy a přístupem k tabulce `branches`;
 * stav (aktivní pobočka, seznam) drží `BranchContext`.
 */
import { NIC_SE_NEZMENILO, nicSeNezmenilo } from "./nicSeNezmenilo";
import { primyZapis } from "./frontaZapisu";
import { supabase } from "./supabaseClient";
import { jenPoVypadku, odebirejZmeny } from "./zivyOdber";
import type { CompanyData } from "./companyData";
import { tr, trD } from "../i18n/preklad";

export type Branch = {
  id: string;
  serviceId: string;
  name: string;
  /** Zkratka v čísle zakázky, jen A–Z (max 3). Prázdná = bez zkratky. */
  code: string;
  addressStreet: string;
  addressCity: string;
  addressZip: string;
  phone: string;
  email: string;
  openingHours: string;
  /** Vlastní subjekt pobočky – prázdné = údaje firmy. */
  companyName: string;
  ico: string;
  dic: string;
  bankAccount: string;
  iban: string;
  defaultWarehouseId: string | null;
  isDefault: boolean;
  orderIndex: number;
  /**
   * Pozastavená pobočka (servis je nad limitem tarifu a vlastník ji nevybral
   * mezi aktivní). Data zůstávají, nové zakázky ani přesuny do ní nejdou.
   */
  pozastavena?: boolean;
  /**
   * Pobočka má pravidelný svoz PPL (registrovaná adresa účtu PPL). Zásilky
   * z ní mají v Zásilkách PPL jako výchozího dopravce.
   */
  pplSvoz?: boolean;
};

export type BranchInput = Omit<Branch, "id" | "serviceId" | "orderIndex" | "pozastavena"> & { id?: string; orderIndex?: number };

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function mapBranchRow(r: Record<string, unknown>): Branch {
  return {
    id: String(r.id),
    serviceId: String(r.service_id),
    name: str(r.name),
    code: str(r.code),
    addressStreet: str(r.address_street),
    addressCity: str(r.address_city),
    addressZip: str(r.address_zip),
    phone: str(r.phone),
    email: str(r.email),
    openingHours: str(r.opening_hours),
    companyName: str(r.company_name),
    ico: str(r.ico),
    dic: str(r.dic),
    bankAccount: str(r.bank_account),
    iban: str(r.iban),
    defaultWarehouseId: typeof r.default_warehouse_id === "string" ? r.default_warehouse_id : null,
    isDefault: r.is_default === true,
    orderIndex: typeof r.order_index === "number" ? r.order_index : 0,
    pozastavena: r.pozastavena === true,
    // undefined = sloupec v DB ještě není (starší databáze) – pak se ani neukládá.
    pplSvoz: typeof r.ppl_svoz === "boolean" ? r.ppl_svoz : undefined,
  };
}

/** Zkratka pobočky do čísla zakázky: velká písmena bez diakritiky, max 3. */
export function normalizeBranchCode(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 3);
}

export async function loadBranches(serviceId: string): Promise<{ branches: Branch[]; unavailable?: boolean; error?: string }> {
  if (!supabase) return { branches: [] };
  const { data, error } = await (supabase.from("branches") as any)
    .select("*")
    .eq("service_id", serviceId)
    .order("is_default", { ascending: false })
    .order("order_index", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) {
    // Tabulka ještě nemusí na serveru být (starší databáze) – pak se aplikace chová jako bez poboček.
    const msg = String(error.message ?? "");
    const unavailable = /relation .*branches.* does not exist|Could not find the table|schema cache/i.test(msg) || error.code === "42P01" || error.code === "PGRST205";
    return { branches: [], unavailable, error: msg };
  }
  return { branches: ((data ?? []) as Record<string, unknown>[]).map(mapBranchRow) };
}

export async function saveBranch(serviceId: string, input: BranchInput): Promise<{ branch?: Branch; error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const row: Record<string, unknown> = {
    service_id: serviceId,
    name: input.name.trim(),
    code: normalizeBranchCode(input.code),
    address_street: input.addressStreet.trim() || null,
    address_city: input.addressCity.trim() || null,
    address_zip: input.addressZip.trim() || null,
    phone: input.phone.trim() || null,
    email: input.email.trim() || null,
    opening_hours: input.openingHours.trim() || null,
    company_name: input.companyName.trim() || null,
    ico: input.ico.trim() || null,
    dic: input.dic.trim() || null,
    bank_account: input.bankAccount.trim() || null,
    iban: input.iban.trim() || null,
    default_warehouse_id: input.defaultWarehouseId || null,
    is_default: input.isDefault === true,
  };
  if (typeof input.orderIndex === "number") row.order_index = input.orderIndex;
  if (typeof input.pplSvoz === "boolean") row.ppl_svoz = input.pplSvoz;
  if (input.id) row.id = input.id;
  const { data, error } = await (supabase.from("branches") as any).upsert(row, { onConflict: "id" }).select("*").single();
  if (error) return { error: humanizeBranchError(error.message ?? String(error)) };
  return { branch: mapBranchRow(data as Record<string, unknown>) };
}

export async function deleteBranch(id: string): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("branches") as any).delete().eq("id", id).select("id");
  if (error) return { error: humanizeBranchError(error.message ?? String(error)) };
  return nicSeNezmenilo(data) ? { error: trD(NIC_SE_NEZMENILO) } : {};
}

export async function setBranchDefault(id: string): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { data, error } = await (supabase.from("branches") as any).update({ is_default: true }).eq("id", id).select("id");
  if (error) return { error: humanizeBranchError(error.message ?? String(error)) };
  return nicSeNezmenilo(data) ? { error: trD(NIC_SE_NEZMENILO) } : {};
}

/** Přesun zakázky na jinou pobočku. */
export async function setTicketBranch(ticketId: string, branchId: string): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const zapsano = primyZapis("tickets", ticketId);
  const { data, error } = await (supabase.from("tickets") as any).update({ branch_id: branchId }).eq("id", ticketId).select("id");
  if (error) return { error: error.message };
  if (nicSeNezmenilo(data)) return { error: trD(NIC_SE_NEZMENILO) };
  zapsano({ branch_id: branchId });
  return {};
}

/** Domovská pobočka člena (sám sobě, nebo owner/admin komukoli). */
export async function setMemberHomeBranch(serviceId: string, userId: string, branchId: string | null): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { error } = await (supabase as any).rpc("set_member_home_branch", {
    p_service_id: serviceId,
    p_user_id: userId,
    p_branch_id: branchId,
  });
  return error ? { error: error.message } : {};
}

export async function loadMyHomeBranch(serviceId: string, userId: string): Promise<string | null> {
  return (await loadMyBranchAccess(serviceId, userId)).homeBranchId;
}

export type MujPristupKPobockam = {
  homeBranchId: string | null;
  /** Staré „jen vlastní pobočka“ – dnes už jen záloha, rozhoduje `allowedBranchIds`. */
  branchOnly: boolean;
  /** Pobočky, na které člen vidí; null = všechny (majitel, správce, neomezený člen). */
  allowedBranchIds: string[] | null;
  /** Přístup se nepodařilo zjistit – nebrat jako „vidí všechno“. */
  chyba?: boolean;
};

/**
 * Domovská pobočka a omezení člena na pobočky (`service_memberships.branch_ids`,
 * hlídá ho i databáze přes pobocka_povolena). Správce a majitel omezení nemají.
 * Staré `capabilities.branch_only` bez množiny se čte jako „jen domovská“.
 */
export async function loadMyBranchAccess(serviceId: string, userId: string): Promise<MujPristupKPobockam> {
  const nic: MujPristupKPobockam = { homeBranchId: null, branchOnly: false, allowedBranchIds: null };
  if (!supabase) return nic;
  const { data, error } = await (supabase.from("service_memberships") as any)
    .select("home_branch_id, role, capabilities, branch_ids")
    .eq("service_id", serviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return { ...nic, chyba: true };
  if (!data) return nic;
  const role = typeof data.role === "string" ? data.role : "";
  const spravce = role === "owner" || role === "admin";
  const home = typeof data.home_branch_id === "string" ? data.home_branch_id : null;
  const branchOnly = !spravce && (data.capabilities as Record<string, unknown> | null)?.branch_only === true;
  let allowedBranchIds: string[] | null = null;
  if (!spravce) {
    if (Array.isArray(data.branch_ids)) allowedBranchIds = data.branch_ids.filter((x: unknown): x is string => typeof x === "string");
    else if (branchOnly) allowedBranchIds = home ? [home] : [];
  }
  return { homeBranchId: home, branchOnly, allowedBranchIds };
}

/** Nastaví členovi pobočky, na které vidí; null = všechny. Jen majitel a správce (hlídá databáze). */
export async function setMemberBranches(serviceId: string, userId: string, branchIds: string[] | null): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { error } = await (supabase as any).rpc("set_member_branches", {
    p_service_id: serviceId,
    p_user_id: userId,
    p_branch_ids: branchIds,
  });
  return error ? { error: error.message } : {};
}

export function subscribeBranches(serviceId: string, onChange: () => void): () => void {
  return odebirejZmeny(`branches:${serviceId}`, (kanal) =>
    kanal.on("postgres_changes", { event: "*", schema: "public", table: "branches", filter: `service_id=eq.${serviceId}` }, () => onChange()),
  jenPoVypadku(onChange));
}

const VYCHOZI_NEJDE_SMAZAT = /Výchozí pobočku nelze smazat/; // bez-prekladu: hlášení databáze

function humanizeBranchError(msg: string): string {
  if (/uq_branches_code/.test(msg)) return tr("Tuhle zkratku už má jiná pobočka.");
  if (/branches_code_check/.test(msg)) return tr("Zkratka smí mít jen velká písmena A–Z, nejvýš tři.");
  if (VYCHOZI_NEJDE_SMAZAT.test(msg)) return tr("Výchozí pobočku nelze smazat. Nejdřív nastavte jako výchozí jinou pobočku.");
  if (/row-level security/i.test(msg)) return tr("Pobočky může měnit jen majitel nebo správce servisu.");
  return msg;
}

/**
 * Firemní údaje pro dokument dané pobočky: co má pobočka vyplněné (adresa,
 * telefon, e-mail, případně vlastní subjekt s IČO, DIČ a účtem), má přednost;
 * zbytek zůstává firemní. Výchozí pobočka bez vyplněných polí se chová jako dřív.
 */
/** IČO jen jako číslice – „123 45 678“ a „12345678“ je totéž. */
export function jenCislice(v: unknown): string {
  return String(v ?? "").replace(/\D/g, "");
}

export function companyDataForBranch<T extends CompanyData | Record<string, unknown>>(cd: T, branch: Branch | null | undefined): T {
  if (!branch) return cd;
  const out: Record<string, unknown> = { ...(cd as Record<string, unknown>) };
  const hasAddress = branch.addressStreet.trim() || branch.addressCity.trim() || branch.addressZip.trim();
  if (hasAddress) {
    out.addressStreet = branch.addressStreet;
    out.addressCity = branch.addressCity;
    out.addressZip = branch.addressZip;
  }
  if (branch.phone.trim()) out.phone = branch.phone;
  if (branch.email.trim()) out.email = branch.email;
  // Vlastní subjekt pobočky: název, IČO, DIČ a účet mají přednost, když jsou vyplněné.
  if (branch.companyName.trim()) out.name = branch.companyName;
  if (branch.ico.trim()) {
    // Pobočka může mít vyplněné totéž IČO jako firma (stejný subjekt, jen jiná
    // provozovna) – pak jí zůstává DIČ i zápis v rejstříku firmy.
    const stejnySubjekt = jenCislice(branch.ico) === jenCislice((cd as Record<string, unknown>).ico);
    out.ico = branch.ico;
    if (!stejnySubjekt) {
      // Jiné IČO = jiný plátce; DIČ firmy by na dokladu bylo špatně i prázdné.
      out.dic = branch.dic;
      // Jiné IČO = jiný subjekt: zápis v rejstříku hlavní firmy na jeho doklad nepatří
      // (pobočka vlastní zápis nemá – subjekt s vlastním zápisem se zakládá v Nastavení → Firmy).
      out.registration = "";
    } else if (branch.dic.trim()) {
      out.dic = branch.dic;
    }
  } else if (branch.dic.trim()) {
    out.dic = branch.dic;
  }
  if (branch.bankAccount.trim() || branch.iban.trim()) {
    out.bankAccount = branch.bankAccount;
    out.iban = branch.iban;
  }
  return out as T;
}

// ---------------------------------------------------------------------------
// Synchronní cache pro místa, která pobočky potřebují mimo React (tisk
// dokumentů v Orders.tsx pracuje se synchronním safeLoadCompanyData).
// Plní ji BranchContext při každém načtení.

let cachedByService = new Map<string, Branch[]>();

export function setCachedBranches(serviceId: string, branches: Branch[]): void {
  cachedByService = new Map(cachedByService);
  cachedByService.set(serviceId, branches);
}

export function getCachedBranch(serviceId: string | null | undefined, branchId: string | null | undefined): Branch | null {
  if (!serviceId || !branchId) return null;
  return cachedByService.get(serviceId)?.find((b) => b.id === branchId) ?? null;
}

export function getCachedBranches(serviceId: string | null | undefined): Branch[] {
  if (!serviceId) return [];
  return cachedByService.get(serviceId) ?? [];
}
