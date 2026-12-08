/**
 * Výběr zdrojů z veřejné nápovědy pro agenta (E6). Běží v aplikaci nad
 * indexem web/napoveda/index.json – agent dostane jen tyhle veřejné úseky,
 * nic ze servisu. Server je ještě ověří (supabase/functions/_shared/napovedaZnalosti.ts).
 */
import { dokumentyZIndexu, hledej, pripravIndex, type DokumentNapovedy, type PripravenyIndex } from "./napovedaHledani";

type Index = Parameters<typeof dokumentyZIndexu>[0] & { synonyma?: Array<[string, string[]]> };
export type ZdrojKDotazu = { nazev: string; url: string; kotva?: string; nadpis?: string; text: string };

export function zdrojeKDotazu(index: Index, dotaz: string, limit = 4): ZdrojKDotazu[] {
  const docs: DokumentNapovedy[] = dokumentyZIndexu({ clanky: index.clanky });
  return zdrojeZIndexu(pripravIndex(docs, index.synonyma ?? []), dotaz, limit);
}

/** Totéž nad indexem, který už má panel nápovědy připravený. */
export function zdrojeZIndexu(index: PripravenyIndex, dotaz: string, limit = 4): ZdrojKDotazu[] {
  return hledej(index, dotaz, limit)
    .filter((v) => v.dokument.typ === "clanek")
    .map((v) => {
      const s = v.sekce ? v.dokument.sekce?.find((x) => x.id === v.sekce!.id) : undefined;
      return {
        nazev: v.dokument.nazev,
        url: v.dokument.url ?? `/napoveda/${v.dokument.id}`,
        ...(s ? { kotva: s.id, nadpis: s.nadpis } : {}),
        text: s?.text || v.dokument.shrnuti,
      };
    });
}
