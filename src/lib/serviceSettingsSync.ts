/**
 * Firemní údaje a nabídky (stavy zařízení, způsoby předání) sdílené mezi
 * všemi na servisu, v reálném čase.
 *
 * Do teď žily jen v localStorage – firemní údaje (IČO, DIČ, adresa,
 * bankovní účet) se přitom používají přímo při generování faktur, takže
 * se dvěma lidmi na dvou počítačích šlo mít na fakturách různé údaje.
 * Nabídky stavů/předání navíc neznaly ani servis – jeden seznam pro
 * všechny servisy na tom samém zařízení.
 *
 * Tabulka service_settings, RPC update_service_settings i RLS už
 * existovaly (config JSONB, merge, oprávnění owner/admin nebo member
 * s can_manage_documents pro kontaktní pole) – používaly se ale jen na
 * abbreviation a orders_show_claims_in_list. Tenhle modul přidává zbytek
 * jako další klíče ve stejném configu, žádná nová tabulka.
 *
 * localStorage zůstává jako rychlá čtecí cache pro místa, která dnes
 * čtou synchronně (Orders.tsx přes getDeviceOptions/getHandoffOptions,
 * dokumenty přes safeLoadCompanyData) – DB je zdroj pravdy, cache se
 * přepisuje při načtení i při realtime události.
 */
import { supabase } from "./supabaseClient";
import { sdilenePriStartu } from "./sdileneCteni";
import { jenPoVypadku, odebirejZmeny } from "./zivyOdber";
import { tr } from "../i18n/preklad";

export type ServiceConfig = {
  abbreviation?: string;
  orders_show_claims_in_list?: boolean;
  companyData?: Record<string, unknown>;
  deviceOptions?: Record<string, unknown>;
  handoffOptions?: Record<string, unknown>;
  [key: string]: unknown;
};

/**
 * Načtení configu se třemi stavy.
 *
 * „Nepodařilo se načíst“ a „servis zatím nic nemá“ se nesmí splést: sekce
 * nastavení pak ukáže prázdný seznam, uživatel do něj přidá jednu položku
 * a `mergeServiceConfig` nahradí celý klíč – zmizí všechno, co v databázi
 * bylo. Volající proto musí chybu poznat a v tom stavu neukládat.
 */
export type NactenyServiceConfig =
  | { stav: "ok"; config: ServiceConfig }
  | { stav: "prazdno" }
  | { stav: "chyba"; chyba: unknown };

/**
 * Aktuální config. Při startu se na něj ptá řada míst naráz – sdílejí jeden
 * dotaz (každý dostane vlastní kopii); uložení nastavení sdílení hned ukončí.
 */
export async function nactiServiceConfig(serviceId: string): Promise<NactenyServiceConfig> {
  const r = await sdilenePriStartu(`service_settings:${serviceId}`, () => nactiZDatabaze(serviceId), (v) => v.stav === "ok");
  if (r.stav !== "ok") return r;
  const text = JSON.stringify(r.config);
  for (const o of odberatele) if (o.serviceId === serviceId && o.videno === null) o.videno = text;
  return { stav: "ok", config: structuredClone(r.config) };
}

async function nactiZDatabaze(serviceId: string): Promise<NactenyServiceConfig> {
  if (!supabase) return { stav: "chyba", chyba: new Error(tr("Supabase není k dispozici")) };
  try {
    const { data, error } = await (supabase.from("service_settings") as any)
      .select("config")
      .eq("service_id", serviceId)
      .maybeSingle();
    if (error) return { stav: "chyba", chyba: error };
    if (!data) return { stav: "prazdno" };
    return { stav: "ok", config: (data.config as ServiceConfig) ?? {} };
  } catch (chyba) {
    return { stav: "chyba", chyba };
  }
}

/** Aktuální config servisu. `null` při chybě/neexistenci – kdo potřebuje rozlišit, použije `nactiServiceConfig`. */
export async function loadServiceConfig(serviceId: string): Promise<ServiceConfig | null> {
  const r = await nactiServiceConfig(serviceId);
  return r.stav === "ok" ? r.config : null;
}

/**
 * Uloží (merge) část configu. Stejná RPC, jaká se dnes používá pro
 * abbreviation – merguje se v databázi, ne read-modify-write z klienta,
 * takže dva lidi editující ve stejnou chvíli různá pole si nepřepíšou
 * navzájem změny.
 */
export async function mergeServiceConfig(
  serviceId: string,
  patch: Partial<ServiceConfig>,
): Promise<{ error?: string }> {
  if (!supabase) return { error: tr("Supabase není k dispozici") };
  const { error } = await (supabase as any).rpc("update_service_settings", {
    p_service_id: serviceId,
    p_patch: { config: patch },
  });
  if (error) return { error: error.message };
  // Stejná záložka se o změně dozví hned, i kdyby realtime zrovna mlčel
  // (App podle configu rozhoduje třeba o stránce Odměny v navigaci).
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(UDALOST_ZMENY_CONFIGU, { detail: { serviceId, patch } }));
  }
  return {};
}

/** Zápisy jedné části configu jdou po sobě: druhý musí číst výsledek prvního. */
const frontaZapisu = new Map<string, Promise<unknown>>();

/** Pole, která se v `nove` liší od `puvodni`. */
export function zmenenaPole<T extends object>(puvodni: T, nove: T): Partial<T> {
  const zmena: Partial<T> = {};
  for (const k of Object.keys(nove) as Array<keyof T>) {
    if (JSON.stringify(puvodni[k]) !== JSON.stringify(nove[k])) zmena[k] = nove[k];
  }
  return zmena;
}

/**
 * Uloží jen změněná pole jedné části configu (rezervace, připomínky…).
 *
 * `mergeServiceConfig` nahradí celou část tím, co má obrazovka v paměti. Kdo měl
 * Nastavení otevřené od rána, vrátil tak jedním přepínačem i otevírací dobu,
 * kterou mezitím změnil kolega. Tady se před zápisem načte aktuální stav
 * a přepíše se v něm jen to, co se opravdu změnilo. Beze změny se nezapisuje.
 */
export function ulozZmenuCasti<T extends object>(
  serviceId: string,
  klic: string,
  puvodni: T,
  nove: T,
): Promise<{ error?: string; hodnota?: Record<string, unknown> }> {
  const zmena = zmenenaPole(puvodni, nove);
  if (Object.keys(zmena).length === 0) return Promise.resolve({});
  const fronta = `${serviceId}:${klic}`;
  const zapis = async () => {
    const r = await nactiZDatabaze(serviceId);
    if (r.stav === "chyba") return { error: tr("Nepodařilo se načíst aktuální nastavení.") };
    const vDb = r.stav === "ok" ? r.config[klic] : undefined;
    const hodnota = vDb && typeof vDb === "object" && !Array.isArray(vDb) ? { ...vDb, ...zmena } : { ...nove };
    const { error } = await mergeServiceConfig(serviceId, { [klic]: hodnota });
    return error ? { error } : { hodnota: hodnota as Record<string, unknown> };
  };
  const slib = (frontaZapisu.get(fronta) ?? Promise.resolve()).then(zapis, zapis);
  frontaZapisu.set(fronta, slib);
  return slib;
}

/** Událost po úspěšném uložení configu v této záložce (detail: { serviceId, patch }). */
export const UDALOST_ZMENY_CONFIGU = "jobsheet:service-config-changed";

/** Kdo config odebírá a jakou podobu naposledy viděl (null = zatím neví). */
type Odberatel = { serviceId: string; videno: string | null };
const odberatele = new Set<Odberatel>();

/** Dočtení po výpadku: ozve se víc odběrů naráz, stačí jim jeden dotaz. */
const probihaDotazeni = new Map<string, Promise<NactenyServiceConfig>>();
function dotahniConfig(serviceId: string): Promise<NactenyServiceConfig> {
  let p = probihaDotazeni.get(serviceId);
  if (!p) {
    p = nactiZDatabaze(serviceId).finally(() => probihaDotazeni.delete(serviceId));
    probihaDotazeni.set(serviceId, p);
  }
  return p;
}

/** Pauzy mezi pokusy, když se config nenačte; pak už jen po poslední z nich. */
const PAUZY_NACTENI_MS = [3_000, 10_000, 30_000, 60_000];

/**
 * Načte config a při výpadku to zkouší dál. Bez toho by zapnutý modul zmizel
 * (nebo vypnutý se objevil) až do obnovení stránky. Při prvním neúspěchu dostane
 * `onConfig` null, ať platí výchozí stav a ne hodnota předchozího servisu.
 * Vrací funkci na ukončení.
 */
export function nactiConfigAzPujde(serviceId: string, onConfig: (config: ServiceConfig | null) => void): () => void {
  let zruseno = false;
  let casovac: ReturnType<typeof setTimeout> | undefined;
  const zkus = async (pokus: number) => {
    const r = await nactiServiceConfig(serviceId);
    if (zruseno) return;
    if (r.stav !== "chyba") { onConfig(r.stav === "ok" ? r.config : null); return; }
    if (pokus === 0) onConfig(null);
    casovac = setTimeout(() => void zkus(pokus + 1), PAUZY_NACTENI_MS[Math.min(pokus, PAUZY_NACTENI_MS.length - 1)]);
  };
  void zkus(0);
  return () => { zruseno = true; if (casovac) clearTimeout(casovac); };
}

/**
 * Realtime odběr změn configu daného servisu. Vrací funkci na odhlášení.
 * `onChange` dostane celý nový config (ne jen patch) při KAŽDÉ změně –
 * i té, kterou právě udělal tenhle klient, aby se nemuselo řešit
 * rozlišování "moje" vs "cizí" změna.
 */
export function subscribeServiceConfig(
  serviceId: string,
  onChange: (config: ServiceConfig) => void,
  /** Rozlišení kanálu, když config poslouchá víc míst naráz (Nastavení i Zakázky). */
  jmenoKanalu = "default",
): () => void {
  if (!supabase) return () => {};
  const odberatel: Odberatel = { serviceId, videno: null };
  odberatele.add(odberatel);
  let zruseno = false;
  // Po výpadku (uspaný počítač, síť) se config dočte. Předá se jen skutečná
  // změna – jinak by každé škobrtnutí sítě vrátilo rozepsaný formulář v Nastavení.
  const dotahni = async () => {
    const r = await dotahniConfig(serviceId);
    if (zruseno || r.stav !== "ok") return;
    const text = JSON.stringify(r.config);
    if (text === odberatel.videno) return;
    odberatel.videno = text;
    onChange(structuredClone(r.config));
  };
  const odhlasit = odebirejZmeny(
    `service_settings:${serviceId}:${jmenoKanalu}`,
    (kanal) =>
      kanal.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "service_settings", filter: `service_id=eq.${serviceId}` },
        (payload: any) => {
          const config = payload.new?.config;
          if (!config) return;
          odberatel.videno = JSON.stringify(config);
          onChange(config as ServiceConfig);
        },
      ),
    jenPoVypadku(() => void dotahni()),
  );
  return () => {
    zruseno = true;
    odberatele.delete(odberatel);
    odhlasit();
  };
}
