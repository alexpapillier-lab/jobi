import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

/** SMS z vlastního čísla přes spárovaný iPhone (migrace 20270226100000). */
export type StavBrany = {
  /** Pobočka, za kterou telefon posílá; null = celý servis. */
  branch_id: string | null;
  cislo: string;
  sparovano: boolean;
  zarizeni: string | null;
  naposledy_at: string | null;
  pripraveno: boolean;
  online: boolean;
  ceka: number;
};

const KLIC = "jobi_iphone_sms";

/**
 * Aplikace Jobi SMS je zatím jen na zkoušku, proto se párování samo nenabízí:
 * ukáže se v prohlížeči otevřeném s `?iphone-sms=1`, nebo servisu, který už
 * telefon má.
 */
export function parovaniIphonuZapnute(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get("iphone-sms") === "1") window.localStorage.setItem(KLIC, "1");
    return window.localStorage.getItem(KLIC) === "1";
  } catch {
    return false;
  }
}

// Funkce nejsou v generovaných typech, dokud se po migraci nepřegenerují.
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
const rpc = (fn: string, args: Record<string, unknown>) => {
  if (!supabase) return Promise.resolve({ data: null, error: { message: "Bez připojení" } }); // bez-prekladu: vývojářská pojistka
  return (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args);
};

/** Telefony servisu (i rozpracovaná párování); chyba se vyhodí, ať se nezamění za „nemá telefon“. */
export async function nactiBrany(serviceId: string): Promise<StavBrany[]> {
  const { data, error } = await rpc("sms_brany_prehled", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return (data as StavBrany[] | null) ?? [];
}

/** Stav telefonu pro ikonku v liště (vidí ho každý člen servisu). */
export type TelefonStav = Pick<StavBrany, "branch_id" | "naposledy_at" | "pripraveno" | "online" | "ceka"> & { pobocka: string | null };

export async function nactiStavTelefonu(serviceId: string): Promise<TelefonStav[]> {
  const { data, error } = await rpc("sms_telefony_stav", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as TelefonStav[]) : [];
}

export type DruhStavu = "pripojeno" | "probudit" | "nemuze";
/** probudit = neozývá se, stačí otevřít aplikaci; nemuze = ozývá se, ale chybí signál, SIM nebo výchozí aplikace. */
export function druhStavu(t: Pick<TelefonStav, "online" | "pripraveno">): DruhStavu {
  return !t.online ? "probudit" : t.pripraveno ? "pripojeno" : "nemuze";
}

/** Vybraná pobočka hlídá svůj telefon; bez vlastního posílá z telefonu celého servisu. */
export function telefonyProPobocku(telefony: TelefonStav[], pobocka: string | null): TelefonStav[] {
  if (!pobocka) return telefony;
  const vlastni = telefony.filter((t) => t.branch_id === pobocka);
  return vlastni.length ? vlastni : telefony.filter((t) => t.branch_id === null);
}

export async function zalozParovani(serviceId: string, cislo: string, branchId: string | null): Promise<string> {
  const { data, error } = await rpc("sms_brana_zaloz", { p_service_id: serviceId, p_cislo: cislo, p_branch_id: branchId });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function odpojIphone(serviceId: string, branchId: string | null): Promise<void> {
  const { error } = await rpc("sms_brana_odpoj", { p_service_id: serviceId, p_branch_id: branchId });
  if (error) throw new Error(error.message);
}

/** Obsah párovacího QR. Stejný tvar čte aplikace Jobi SMS (Parovani.kodZOdkazu). */
export function odkazParovani(kod: string): string {
  return `jobisms://parovani?kod=${encodeURIComponent(kod)}`;
}

/** Ze kterého čísla zpráva odejde. `iphone` = servis má aspoň jeden spárovaný telefon. */
export type CisloNahled = { cislo?: string; druh?: string; iphone: boolean };

/**
 * Číslo pro náhled SMS (stejné pravidlo jako server). Při výpadku null: náhled
 * pak ukáže text bez diakritiky, o skutečném textu rozhoduje server.
 */
export function useCisloSms(serviceId: string | null | undefined, telefon?: string | null, ticketId?: string | null): CisloNahled | null {
  const klic = `${serviceId ?? ""}|${telefon ?? ""}|${ticketId ?? ""}`;
  const [stav, setStav] = useState<{ klic: string; data: CisloNahled } | null>(null);
  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    void rpc("sms_cislo_nahled", { p_service_id: serviceId, p_telefon: telefon || null, p_ticket_id: ticketId || null })
      .then(({ data, error }) => { if (!zruseno && !error && data) setStav({ klic, data: data as CisloNahled }); });
    return () => { zruseno = true; };
  }, [klic, serviceId, telefon, ticketId]);
  return stav?.klic === klic ? stav.data : null;
}

/** SMS po zmeškaném hovoru (migrace 20270304130000). */
export type SmsHovory = {
  zapnuto: boolean;
  text: string;
  od: string;
  do: string;
  vikend: boolean;
  /** Uložený text tak, jak opravdu odejde (s názvem servisu a STOP). */
  odejde: string;
  /** Všechny spárované telefony vidí na hovory. */
  telefon_vidi: boolean;
  poslano: number;
};

export async function nactiSmsHovory(serviceId: string): Promise<SmsHovory> {
  const { data, error } = await rpc("sms_hovory_nastaveni", { p_service_id: serviceId });
  if (error || !data) throw new Error(error?.message ?? "");
  return data as SmsHovory;
}

export async function ulozSmsHovory(serviceId: string, n: SmsHovory): Promise<void> {
  const { error } = await rpc("sms_hovory_uloz", { p_service_id: serviceId, p_zapnuto: n.zapnuto, p_text: n.text, p_od: n.od, p_do: n.do, p_vikend: n.vikend });
  if (error) throw new Error(error.message);
}
