/**
 * Předplatné servisu (Stripe).
 *
 * Aplikace se Stripe nikdy neptá přímo – co je zapnuté, ví z nároků
 * (`service_entitlements`). Tenhle modul jen ukáže stav a pošle člověka do
 * Stripe Checkout nebo do zákaznického portálu.
 *
 * Dokud nejsou klíče nastavené, edge funkce vrací 503 a `notConfigured`;
 * obrazovky s tím počítají a nabídnou napsat nám.
 */
import { supabase, supabaseUrl, supabaseFetch } from "./supabaseClient";

import { textChyby } from "../utils/errorNormalizer";
export type BillingRow = {
  service_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: string | null;
  plan: string | null;
  branches_quantity: number;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
};

export const PODPORA_EMAIL = "info@appjobi.com";

export async function loadBilling(serviceId: string): Promise<BillingRow | null> {
  if (!supabase) return null;
  const { data, error } = await (supabase.from("service_billing") as any)
    .select("*")
    .eq("service_id", serviceId)
    .maybeSingle();
  if (error || !data) return null;
  return data as BillingRow;
}

type Odpoved = { url?: string; error?: string; notConfigured?: boolean };

/** Tarif z ceníku – částky chodí ze Stripe, ať se nikde neopisují. */
export type Plan = {
  lookup_key: string;
  label: string;
  tier: "starter" | "business" | "enterprise";
  interval: "month" | "year";
  modules: string[];
  branchesIncluded: number;
  /** Kolik lidí smí být v servisu; `null` = bez omezení. */
  membersIncluded: number | null;
  amount: number | null;
  currency: string;
};

export type Cenik = { plans: Plan[]; addons: Array<{ lookup_key: string; amount: number | null; currency: string }> };

/** Ceník ze Stripe. `null` = platby zatím nejsou spuštěné. */
export async function loadCenik(): Promise<Cenik | null> {
  if (!supabase || !supabaseUrl) return null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const res = await supabaseFetch(`${supabaseUrl}/functions/v1/billing-prices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: "{}",
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.configured === false) return null;
    return { plans: data.plans ?? [], addons: data.addons ?? [] };
  } catch {
    return null;
  }
}

/** Kč z haléřů, jak je vrací Stripe. */
export function castka(amount: number | null, currency = "czk"): string {
  if (amount === null) return "";
  return new Intl.NumberFormat("cs-CZ", { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0 }).format(amount / 100);
}

async function volat(fn: "billing-checkout" | "billing-portal", body: Record<string, unknown>): Promise<Odpoved> {
  if (!supabase || !supabaseUrl) return { error: "Aplikace není připojená ke cloudu." };
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) return { error: "Nepřihlášeno." };
  try {
    const res = await supabaseFetch(`${supabaseUrl}/functions/v1/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ return_url: window.location.origin + window.location.pathname, ...body }),
    });
    const raw = await res.text();
    const data = raw ? JSON.parse(raw) : {};
    if (res.status === 503) return { error: data?.error ?? "Platby zatím nejsou spuštěné.", notConfigured: true };
    if (!res.ok) return { error: data?.error ?? `Chyba ${res.status}` };
    return { url: data?.url as string | undefined };
  } catch (e) {
    return { error: textChyby(e) };
  }
}

/** Vytvoří platební sezení a vrátí adresu Stripe Checkout. */
export function startCheckout(serviceId: string, opts?: { plan?: string; branches?: number; sms?: boolean }): Promise<Odpoved> {
  return volat("billing-checkout", { service_id: serviceId, plan: opts?.plan, branches: opts?.branches, sms: opts?.sms });
}

/** Odkaz do zákaznického portálu Stripe (karta, faktury, zrušení). */
export function openPortal(serviceId: string): Promise<Odpoved> {
  return volat("billing-portal", { service_id: serviceId });
}

/** Co který modul znamená na obrazovce Předplatné. */
export const MODUL_POPIS: Record<string, string> = {
  access: "Zakázky, zákazníci, sklad, tisk",
  invoices: "Faktury",
  accounting: "Napojení na iDoklad a Fakturoid",
  sms: "SMS zákazníkům",
  branches: "Pobočky",
  api_catalog: "Veřejné API – ceník",
  api_inventory: "Veřejné API – sklad",
  consolidated: "Statistiky přes všechny servisy",
  web_formulare: "Jobi Web – formulář na web",
  web_cenik: "Jobi Web – ceník na web",
  rezervace_ceny: "Jobi Web – rezervace s cenou",
  tym: "Týmový chat, odměny, PIN, oprávnění",
  vice_ico: "Více IČO",
  pdf_reporty: "Automatické PDF reporty",
};

/**
 * Co který tarif zapíná. Ceny se v aplikaci zásadně neopisují (chodí ze
 * Stripe), ale obsah tarifu ano – jinak by obrazovka Předplatné před spuštěním
 * plateb ukazovala tři prázdná tlačítka a nikdo by nevěděl, co si vybírá.
 * Zdroj pravdy je `PLANS` v supabase/functions/_shared/stripe.ts.
 */
export type TarifInfo = {
  tier: "starter" | "business" | "enterprise";
  label: string;
  popis: string;
  modules: string[];
  branchesIncluded: number;
  smsIncluded: number;
  /** Kolik lidí smí být v servisu; `null` = bez omezení. Starter je pro jednoho. */
  membersIncluded: number | null;
};

const ZAKLAD = ["access", "invoices"];
// Stripe není aktivní; zrcadlí jobi_tarif_naroky (tarify a doplňky 12/2026).
const BUSINESS = [...ZAKLAD, "accounting", "sms", "branches", "web_formulare", "web_cenik", "rezervace_ceny", "tym", "vice_ico", "pdf_reporty"];
const ENTERPRISE = [...BUSINESS, "api_catalog", "api_inventory", "consolidated"];

export const TARIFY: TarifInfo[] = [
  {
    tier: "starter",
    label: "Starter",
    popis: "Pro jednoho člověka a jednu provozovnu – pořádek v zakázkách a fakturách. Víc lidí v týmu má Business.",
    modules: ZAKLAD,
    branchesIncluded: 1,
    smsIncluded: 0,
    membersIncluded: 1,
  },
  {
    tier: "business",
    label: "Business",
    popis: "Pro servis, který posílá zákazníkům SMS a účtuje přes iDoklad nebo Fakturoid.",
    modules: BUSINESS,
    branchesIncluded: 1,
    smsIncluded: 300,
    membersIncluded: null,
  },
  {
    tier: "enterprise",
    label: "Enterprise",
    popis: "Pro víc poboček, veřejné API a přehled přes všechny servisy dohromady.",
    modules: ENTERPRISE,
    branchesIncluded: 2,
    smsIncluded: 600,
    membersIncluded: null,
  },
];

/** Kolik procent ušetří roční platba. Musí sedět s cenami ve Stripe. */
export const SLEVA_ROCNE = 15;

export const STATUS_LABELS: Record<string, string> = {
  trialing: "Zkušební období",
  active: "Aktivní",
  past_due: "Po splatnosti",
  canceled: "Zrušeno",
  unpaid: "Nezaplaceno",
  incomplete: "Nedokončeno",
  incomplete_expired: "Vypršelo",
};
