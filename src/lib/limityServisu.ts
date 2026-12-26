import { supabase } from "./supabaseClient";
import { tr, trN } from "../i18n/preklad";

/**
 * Limity tarifu (aktivní členové a pobočky) a výběr, kdo zůstane aktivní.
 *
 * Když servis přejde na nižší tarif (třeba ze zkušebního období na Starter
 * s jedním členem), nic se nemaže: databáze servis přepne jen na čtení,
 * dokud vlastník nevybere, kdo a co zůstane aktivní. Ostatní se pozastaví
 * a jdou kdykoli zapnout zpátky, jakmile to tarif dovolí.
 *
 * Skutečná kontrola je na serveru (servisy_kde_smim_pracovat, triggery
 * kvót, servis_zamceni_duvod v edge funkcích). Tohle je jen obrazovka.
 */

export type ClenVyberu = {
  userId: string;
  role: string;
  pozastaveno: boolean;
  jmeno: string | null;
  email: string | null;
};

export type PobockaVyberu = {
  id: string;
  nazev: string;
  vychozi: boolean;
  pozastavena: boolean;
};

export type LimityServisu = {
  /** null = bez omezení */
  limitClenu: number | null;
  limitPobocek: number | null;
  aktivnichClenu: number;
  aktivnichPobocek: number;
  vLimitu: boolean;
  jsemPozastaveny: boolean;
  smimVybirat: boolean;
  /** Jen pro vlastníka nebo správce. */
  clenove?: ClenVyberu[];
  pobocky?: PobockaVyberu[];
};

/** Co z limitů plyne pro aplikaci: pustit dál, nebo ukázat obrazovku. */
export function stavLimitu(l: LimityServisu | null): "ok" | "pozastaveny" | "vybrat" | "cekat-na-vlastnika" {
  if (!l) return "ok";
  if (l.jsemPozastaveny) return "pozastaveny";
  if (l.vLimitu) return "ok";
  return l.smimVybirat ? "vybrat" : "cekat-na-vlastnika";
}

/** Výchozí výběr: dosud aktivní, vlastníci napřed, oříznuté na limit. */
export function vychoziVyber(l: LimityServisu, jaUserId: string | null): { clenove: string[]; pobocky: string[] } {
  const clenove = [...(l.clenove ?? [])]
    .filter((c) => !c.pozastaveno)
    .sort((a, b) => Number(b.userId === jaUserId) - Number(a.userId === jaUserId) || Number(b.role === "owner") - Number(a.role === "owner"))
    .map((c) => c.userId);
  const pobocky = [...(l.pobocky ?? [])]
    .filter((p) => !p.pozastavena)
    .sort((a, b) => Number(b.vychozi) - Number(a.vychozi))
    .map((p) => p.id);
  return {
    clenove: l.limitClenu == null ? clenove : clenove.slice(0, l.limitClenu),
    pobocky: l.limitPobocek == null ? pobocky : pobocky.slice(0, l.limitPobocek),
  };
}

/** Kolik členů tarif dovoluje, do věty „Tarif dovoluje … a …“; null = bez omezení. */
export const clenuVeVete = (n: number | null) => (n == null ? tr("neomezeně členů") : trN(n, "jednoho aktivního člena", "{n} aktivní členy", "{n} aktivních členů"));
/** Totéž pro pobočky. */
export const pobocekVeVete = (n: number | null) => (n == null ? tr("neomezeně poboček") : trN(n, "jednu pobočku", "{n} pobočky", "{n} poboček"));

/** Proč výběr ještě nejde uložit; null = jde. Stejná pravidla jako servis_vyber_aktivni. */
export function chybaVyberu(l: LimityServisu, clenove: string[], pobocky: string[], jaUserId: string | null, jsemRoot = false): string | null {
  if (l.limitClenu != null && clenove.length > l.limitClenu) {
    return trN(l.limitClenu, "Tarif dovoluje jednoho aktivního člena.", "Tarif dovoluje nejvýš {n} aktivní členy.", "Tarif dovoluje nejvýš {n} aktivních členů.");
  }
  if (l.limitPobocek != null && pobocky.length > l.limitPobocek) {
    return trN(l.limitPobocek, "Tarif dovoluje jednu pobočku.", "Tarif dovoluje nejvýš {n} pobočky.", "Tarif dovoluje nejvýš {n} poboček.");
  }
  const vlastnici = (l.clenove ?? []).filter((c) => c.role === "owner").map((c) => c.userId);
  if (vlastnici.length > 0 && !clenove.some((id) => vlastnici.includes(id))) return tr("Aktivní musí zůstat aspoň jeden vlastník.");
  if (!jsemRoot && jaUserId && !clenove.includes(jaUserId)) return tr("Sebe pozastavit nemůžete – vyberte se mezi aktivní.");
  const vychozi = (l.pobocky ?? []).find((p) => p.vychozi);
  if (vychozi && !pobocky.includes(vychozi.id)) return tr("Výchozí pobočka musí zůstat aktivní.");
  return null;
}

export async function nactiLimity(serviceId: string): Promise<LimityServisu> {
  if (!supabase) throw new Error(tr("Chybí připojení k databázi."));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
  const { data, error } = await (supabase as any).rpc("servis_limity", { p_service_id: serviceId });
  if (error) throw error;
  return data as LimityServisu;
}

export async function ulozitVyber(serviceId: string, clenove: string[] | null, pobocky: string[] | null): Promise<LimityServisu> {
  if (!supabase) throw new Error(tr("Chybí připojení k databázi."));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
  const { data, error } = await (supabase as any).rpc("servis_vyber_aktivni", {
    p_service_id: serviceId,
    p_clenove: clenove,
    p_pobocky: pobocky,
  });
  if (error) throw error;
  return data as LimityServisu;
}
