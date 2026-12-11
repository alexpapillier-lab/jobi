/**
 * Přidání oboru k existujícímu servisu (E3): náhled a uložení.
 *
 * Náhled počítá klient ze šablony a z configu, jak ho načetl
 * (naplanujZmeny – jen přidává). Server ho uloží jen tehdy, když se config
 * mezitím nezměnil (otisk), jinak se náhled načte znovu.
 */
import { supabase } from "./supabaseClient";
import { jeKonflikt } from "./konflikt";
import {
  SABLONY,
  naplanujZmeny,
  typyZarizeniZConfigu,
  type CastSablony,
  type OborKlic,
  type PlanZmen,
  type TypZarizeni,
} from "../../supabase/functions/_shared/obory";

export type StavNahledu = { config: Record<string, unknown>; otisk: string; klicoveStavu: string[] };

export const NAZVY_CASTI: Record<CastSablony, string> = {
  stavy: "Stavy zakázek",
  typyZarizeni: "Typy zařízení a jejich pole",
  typyUkonu: "Návrhy úkonů (bez cen)",
  kontroly: "Kontroly po opravě",
  seznamyPrijmu: "Stav zařízení a příslušenství při příjmu",
};

export async function nactiStavProNahled(serviceId: string): Promise<StavNahledu> {
  if (!supabase) throw new Error("Aplikace není připojená ke cloudu.");
  const { data, error } = await (supabase as any).rpc("nastaveni_otisk", { p_service_id: serviceId });
  if (error) throw new Error(error.message);
  const r = Array.isArray(data) ? data[0] : data;
  return { config: (r?.config ?? {}) as Record<string, unknown>, otisk: String(r?.otisk ?? ""), klicoveStavu: (r?.klice_stavu ?? []) as string[] };
}

export class ZmenaBehemNahledu extends Error {}

export async function pouzijPlan(serviceId: string, otisk: string, plan: PlanZmen): Promise<void> {
  if (!supabase) throw new Error("Aplikace není připojená ke cloudu.");
  const { error } = await (supabase as any).rpc("obor_pridat", {
    p_service_id: serviceId,
    p_otisk: otisk,
    p_stavy: plan.noveStavy.map(({ key, label, bg, fg, isFinal }) => ({ key, label, bg, fg, isFinal })),
    p_patch: plan.config,
  });
  if (error) {
    if (jeKonflikt(error)) throw new ZmenaBehemNahledu(error.message);
    throw new Error(error.message);
  }
}

export function naplanuj(stav: StavNahledu, obory: OborKlic[], casti: CastSablony[]): PlanZmen {
  return naplanujZmeny({ klicoveStavu: stav.klicoveStavu, config: stav.config }, obory, casti);
}

/** Čitelný náhled: co přesně přibude (nic se nemaže ani nepřejmenovává). */
export function popisPlanu(plan: PlanZmen, configPred: Record<string, unknown>): Array<{ cast: string; polozky: string[] }> {
  const vysledek: Array<{ cast: string; polozky: string[] }> = [];
  if (plan.noveStavy.length) vysledek.push({ cast: NAZVY_CASTI.stavy, polozky: plan.noveStavy.map((s) => s.label) });
  if (plan.config.typyZarizeni) {
    const pred = typyZarizeniZConfigu(configPred, true);
    const polozky: string[] = [];
    for (const t of plan.config.typyZarizeni as TypZarizeni[]) {
      const p = pred.find((x) => x.id === t.id);
      if (!p) polozky.push(t.pole.length ? `${t.nazev} (${t.pole.map((x) => x.nazev).join(", ")})` : t.nazev);
      else {
        const nova = t.pole.filter((x) => !p.pole.some((y) => y.id === x.id));
        if (nova.length) polozky.push(`${p.nazev}: nová pole ${nova.map((x) => x.nazev).join(", ")}`);
      }
    }
    if (polozky.length) vysledek.push({ cast: NAZVY_CASTI.typyZarizeni, polozky });
  }
  const pridane = (klic: string, pred: unknown, cast: string) => {
    const novy = plan.config[klic] as unknown[] | undefined;
    if (!novy) return;
    const p = Array.isArray(pred) ? pred : [];
    const polozky = novy.slice(p.length).map((x) => (typeof x === "string" ? x : String((x as { nazev?: string }).nazev ?? "")));
    if (polozky.length) vysledek.push({ cast, polozky });
  };
  pridane("typyUkonu", configPred.typyUkonu, NAZVY_CASTI.typyUkonu);
  // Kontroly: servis bez vlastních vidí výchozí, ty se do náhledu nepočítají.
  if (plan.config.kontrolniSeznamy) {
    const pred = Array.isArray(configPred.kontrolniSeznamy) && configPred.kontrolniSeznamy.length ? (configPred.kontrolniSeznamy as Array<{ id: string }>) : [{ id: "telefon" }, { id: "pocitac" }, { id: "obecne" }];
    const polozky = (plan.config.kontrolniSeznamy as Array<{ id: string; nazev: string }>).filter((k) => !pred.some((p) => p.id === k.id)).map((k) => k.nazev);
    if (polozky.length) vysledek.push({ cast: NAZVY_CASTI.kontroly, polozky });
  }
  if (plan.config.deviceOptions) {
    const d = plan.config.deviceOptions as { deviceConditions: string[]; deviceAccessories: string[] };
    const p = (configPred.deviceOptions ?? {}) as { deviceConditions?: string[]; deviceAccessories?: string[] };
    const polozky = [...d.deviceConditions.slice((p.deviceConditions ?? []).length), ...d.deviceAccessories.slice((p.deviceAccessories ?? []).length)];
    if (polozky.length) vysledek.push({ cast: NAZVY_CASTI.seznamyPrijmu, polozky });
  }
  return vysledek;
}

/** Obory, které servis použil, a jestli je od té doby novější verze šablony. */
export function pouziteObory(config: Record<string, unknown>): Array<{ obor: OborKlic; nazev: string; verze: number; novejsi: boolean; pouzito: string }> {
  const zaznamy = Array.isArray(config.obory) ? (config.obory as Array<{ obor: string; verze: number; pouzito: string }>) : [];
  const vysledek: Array<{ obor: OborKlic; nazev: string; verze: number; novejsi: boolean; pouzito: string }> = [];
  for (const z of zaznamy) {
    const s = (SABLONY as Record<string, (typeof SABLONY)[keyof typeof SABLONY]>)[z.obor];
    if (!s) continue;
    const ex = vysledek.find((v) => v.obor === z.obor);
    if (ex && ex.verze >= z.verze) continue;
    const zaznam = { obor: s.obor, nazev: s.nazev, verze: z.verze, novejsi: s.verze > z.verze, pouzito: z.pouzito };
    if (ex) Object.assign(ex, zaznam);
    else vysledek.push(zaznam);
  }
  return vysledek;
}
