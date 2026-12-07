/**
 * Most CRM → analytika růstu (Zdraví zákazníků, Konverze, Měsíční report).
 * Analytika CRM jen čte: zákaznické požadavky (poznámky typu „požadavek“ za posledních
 * 90 dní; CRM u nich stav vyřízení nevede), zdroj získání zákazníka a otevřené příležitosti.
 * Bez nasazené migrace CRM vrací null – obrazovky to vysvětlí, nic si nevymýšlejí.
 */
import { useMemo } from "react";
import type { VstupCrm } from "../rust/model";
import type { CrmStav } from "./data";
import { useCrm } from "./data";
import { jeOtevrenaPrilezitost } from "./model";

export function vstupCrm(s: Pick<CrmStav, "pozadavky" | "zakaznici" | "prilezitosti" | "nacteno" | "nenasazeno" | "chyba">): VstupCrm {
  if (!s.nacteno || s.nenasazeno || s.chyba) return null;
  const otevrenePozadavky = new Map<string, { pocet: number; nejstarsi: string | null }>();
  for (const p of s.pozadavky) {
    if (!p.serviceId) continue;
    const x = otevrenePozadavky.get(p.serviceId) ?? { pocet: 0, nejstarsi: null };
    x.pocet += 1;
    if (!x.nejstarsi || p.createdAt < x.nejstarsi) x.nejstarsi = p.createdAt;
    otevrenePozadavky.set(p.serviceId, x);
  }
  const zdrojeZiskani = new Map<string, string>();
  for (const z of s.zakaznici) if (z.zdroj) zdrojeZiskani.set(z.serviceId, z.zdroj);
  const prilezitosti = s.prilezitosti
    .filter((p) => jeOtevrenaPrilezitost(p.stav))
    .map((p) => ({ serviceId: p.serviceId, nazev: p.nazev, hodnota: p.mrrNavyseni, stav: p.stav }));
  return { otevrenePozadavky, zdrojeZiskani, prilezitosti };
}

/** Hook pro obrazovky analytiky; načtení CRM se sdílí s ostatními obrazovkami. */
export function useVstupCrm(): VstupCrm {
  const crm = useCrm();
  return useMemo(() => vstupCrm(crm), [crm]);
}
