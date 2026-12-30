import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { datumCasText } from "../i18n/format";
import { tr } from "../i18n/preklad";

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
  /** Sestavení aplikace a do kdy jde otevřít (TestFlight); chybí, dokud je telefon nenahlásí. */
  sestaveni?: string | null;
  testflight_do?: string | null;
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
export const rpcSms = (fn: string, args: Record<string, unknown>) => {
  if (!supabase) return Promise.resolve({ data: null, error: { message: "Bez připojení" } }); // bez-prekladu: vývojářská pojistka
  return (supabase.rpc.bind(supabase) as unknown as Rpc)(fn, args);
};

/** Telefony servisu (i rozpracovaná párování); chyba se vyhodí, ať se nezamění za „nemá telefon“. */
export async function nactiBrany(serviceId: string): Promise<StavBrany[]> {
  const { data, error } = await rpcSms("sms_brany_prehled", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return (data as StavBrany[] | null) ?? [];
}

/** Stav telefonu pro ikonku v liště (vidí ho každý člen servisu). */
export type TelefonStav = Pick<StavBrany, "branch_id" | "naposledy_at" | "pripraveno" | "online" | "ceka"> & { pobocka: string | null; zdravi?: ZdraviTelefonu | null };

/**
 * Kondice, kterou hlásí aplikace (migrace 20270304120000); null = údaj iOS nedal
 * a celé `zdravi` chybí u starší verze aplikace. Platí k času `naposledy_at`.
 */
export type ZdraviTelefonu = {
  /** zvuk = neslyšitelný zvuk na pozadí; nová aplikace ho nemá, starší ho ještě hlásí. */
  rezim: "zvuk" | "server" | "otevrena";
  baterie: number | null;
  nabijeni: boolean | null;
  usporny: boolean | null;
  oznameni: boolean | null;
  zvuk_chyba: boolean | null;
  duvod: "vychozi" | "sim" | "vyber_sim" | "sluzba" | null;
  verze: string | null;
};

export async function nactiStavTelefonu(serviceId: string): Promise<TelefonStav[]> {
  const { data, error } = await rpcSms("sms_telefony_stav", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as TelefonStav[]) : [];
}

export type DruhStavu = "pripojeno" | "probudit" | "nemuze";
/** probudit = neozývá se, stačí otevřít aplikaci; nemuze = ozývá se, ale chybí signál, SIM nebo výchozí aplikace. */
export function druhStavu(t: Pick<TelefonStav, "online" | "pripraveno">): DruhStavu {
  return !t.online ? "probudit" : t.pripraveno ? "pripojeno" : "nemuze";
}

/** Telefon funguje, ale brzy nemusí. Stejná pravidla má aplikace (Zdravi.varovani). */
export function varovaniTelefonu(z: ZdraviTelefonu | null | undefined): string[] {
  if (!z) return [];
  return [
    z.baterie !== null && z.baterie < 20 && z.nabijeni === false && tr("Telefon má slabou baterii. Připojte ho k nabíječce."),
    // Mimo nabíječku iOS aplikaci po vyčerpání energetického limitu nespustí, i když výzvu dostane (ověřeno 30. 12. 2026).
    z.rezim === "server" && z.nabijeni === false && (z.baterie === null || z.baterie >= 20) && tr("Telefon není na nabíječce. jobi ho pak nemusí probudit a SMS by čekaly."),
    z.rezim === "server" && z.usporny && tr("Vypněte v iPhonu režim nízké spotřeby, jinak ho jobi nemusí probudit."),
    z.rezim === "server" && z.oznameni === false && tr("Povolte v iPhonu oznámení pro Jobi SMS, jinak telefon neupozorní na čekající zprávu."),
    z.rezim === "zvuk" && z.zvuk_chyba && tr("Zvuk na pozadí se nepodařilo spustit. Nechte aplikaci Jobi SMS otevřenou a telefon nezamykejte."),
  ].filter((v): v is string => !!v);
}

/** Proč telefon nemůže posílat. Bez hlášeného důvodu obecná rada. */
export function duvodTelefonu(z: ZdraviTelefonu | null | undefined): string {
  switch (z?.duvod) {
    case "vychozi": return tr("Jobi SMS není v iPhonu nastavená jako výchozí aplikace pro zprávy.");
    case "sim": return tr("V telefonu není aktivní SIM karta.");
    case "vyber_sim": return tr("V aplikaci Jobi SMS vyberte SIM kartu, ze které se má posílat.");
    case "sluzba": return tr("iPhone hlásí, že SMS teď nejdou odeslat. Zkontrolujte signál a SIM kartu.");
    default: return tr("Zkontrolujte signál, SIM kartu a že je Jobi SMS v iPhonu nastavená jako výchozí aplikace pro zprávy.");
  }
}

/**
 * Čas posledního ozvání. Spící telefon (probuzení ze serveru) je v pořádku, i když
 * mlčí hodiny: bez času by jeho stará baterie vypadala jako dnešní.
 */
export function naposledySeOzval(naposledy: string | null, vPoradku: boolean, ted = Date.now()): string {
  if (!naposledy || (vPoradku && ted - new Date(naposledy).getTime() < 10 * 60_000)) return "";
  return tr("Naposledy se ozval {kdy}.", { kdy: datumCasText(new Date(naposledy), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) });
}

/** Údaje o telefonu po řádcích; co telefon nenahlásil, se vynechá. */
export function udajeTelefonu(z: ZdraviTelefonu | null | undefined): string[] {
  if (!z) return [];
  const rezim = { zvuk: tr("Neslyšitelný zvuk"), server: tr("Probuzení z Jobi"), otevrena: tr("Jen otevřená aplikace") }[z.rezim];
  return [
    z.baterie !== null && tr("Baterie: asi {n} %", { n: z.baterie }),
    z.nabijeni !== null && (z.nabijeni ? tr("Nabíječka: připojená") : tr("Nabíječka: odpojená")),
    z.usporny !== null && (z.usporny ? tr("Režim nízké spotřeby: zapnutý") : tr("Režim nízké spotřeby: vypnutý")),
    rezim && tr("Když je telefon zamčený: {rezim}", { rezim }),
    z.oznameni !== null && (z.oznameni ? tr("Oznámení: povolená") : tr("Oznámení: vypnutá")),
    z.verze && tr("Verze aplikace: {verze}", { verze: z.verze }),
  ].filter((v): v is string => !!v);
}

/** Vybraná pobočka hlídá svůj telefon; bez vlastního posílá z telefonu celého servisu. */
export function telefonyProPobocku(telefony: TelefonStav[], pobocka: string | null): TelefonStav[] {
  if (!pobocka) return telefony;
  const vlastni = telefony.filter((t) => t.branch_id === pobocka);
  return vlastni.length ? vlastni : telefony.filter((t) => t.branch_id === null);
}

export async function zalozParovani(serviceId: string, cislo: string, branchId: string | null): Promise<string> {
  const { data, error } = await rpcSms("sms_brana_zaloz", { p_service_id: serviceId, p_cislo: cislo, p_branch_id: branchId });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function odpojIphone(serviceId: string, branchId: string | null): Promise<void> {
  const { error } = await rpcSms("sms_brana_odpoj", { p_service_id: serviceId, p_branch_id: branchId });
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
    void rpcSms("sms_cislo_nahled", { p_service_id: serviceId, p_telefon: telefon || null, p_ticket_id: ticketId || null })
      .then(({ data, error }) => { if (!zruseno && !error && data) setStav({ klic, data: data as CisloNahled }); });
    return () => { zruseno = true; };
  }, [klic, serviceId, telefon, ticketId]);
  return stav?.klic === klic ? stav.data : null;
}

/** Zmeškané hovory: v SMS chatech a automatická SMS (migrace 20270305100000 a 20270306100000). */
export type SmsHovory = {
  /** Zmeškané hovory jsou v SMS chatu volajícího. */
  zobrazovat: boolean;
  /** Po zmeškaném hovoru odejde SMS. */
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
  const { data, error } = await rpcSms("sms_hovory_nastaveni", { p_service_id: serviceId });
  if (error || !data) throw new Error(error?.message ?? "");
  return data as SmsHovory;
}

export async function ulozSmsHovory(serviceId: string, n: SmsHovory): Promise<void> {
  const { error } = await rpcSms("sms_hovory_uloz", { p_service_id: serviceId, p_zapnuto: n.zapnuto, p_text: n.text, p_od: n.od, p_do: n.do, p_vikend: n.vikend, p_zobrazovat: n.zobrazovat });
  if (error) throw new Error(error.message);
}

/** Smí spárovaný iPhone číst SMS chaty a aktivní zakázky? (migrace 20270311100000) */
export async function nactiSmsAplikaci(serviceId: string): Promise<boolean> {
  const { data, error } = await rpcSms("sms_app_nastaveni", { p_service_id: serviceId });
  if (error || !data) throw new Error(error?.message ?? "");
  return (data as { cteni?: unknown }).cteni === true;
}

export async function ulozSmsAplikaci(serviceId: string, cteni: boolean): Promise<void> {
  const { error } = await rpcSms("sms_app_nastav", { p_service_id: serviceId, p_cteni: cteni });
  if (error) throw new Error(error.message);
}
