/** Vstup pro objektivní signály příležitostí z dat, která Owner už načítá. */
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import type { CrmStav } from "./data";
import type { VstupSignalu } from "./model";

/** Vstup pro signály z dat, která Owner už načítá (seznam servisů, nároky, pobočky, CRM). */
export function vstupSignalu(s: SouhrnServisu, data: Pick<AdminData, "naroky" | "pobocek">, crm: Pick<CrmStav, "pozadavky" | "prilezitosti">, sms?: { segmenty: number; limit: number | null } | null): VstupSignalu {
  const narok = (m: string) => data.naroky.find((n) => n.service_id === s.id && n.module === m && n.active);
  const limitPobocek = narok("branches")?.quota ?? null;
  return {
    serviceId: s.id, nazev: s.nazev, obchodni: s.obchodni,
    clenu: s.clenu, limitClenu: narok("members")?.quota ?? null,
    pobocek: data.pobocek ? (data.pobocek[s.id] ?? null) : null, limitPobocek: typeof limitPobocek === "number" ? limitPobocek : null,
    sms: sms ?? null, zakazky30: s.zakazky30, zakazkyPred30: s.zakazkyPred30,
    pozadavky: crm.pozadavky.filter((p) => p.serviceId === s.id), prilezitosti: crm.prilezitosti,
  };
}
