/**
 * Statistiky členů na stránce Nastavení → Tým a oprávnění.
 *
 * Nic nového se nesbírá ani neukládá. Čísla jsou ze stávajících zdrojů:
 *  - `statistiky_technici` (stejná funkce jako Statistiky → Členové):
 *    přijaté a dokončené zakázky a odpracované hodiny. Funkce v databázi
 *    sama ověří členství, právo na statistiky (správce a majitel ho mají
 *    vždy) a pobočky – technik omezený na pobočky by dostal jen svá čísla.
 *  - `ticket_history` přes RLS: kdy člen naposledy něco v zakázkách změnil.
 *
 * Stránku Tým vidí jen správce a majitel (strukturaNastaveni: vidi admin)
 * a statistiky se načítají jen pro ně (`smiVidetStatistikyTymu`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { nactiTechnici } from "../../../lib/statistikyServer";
import { cisloText, datumText } from "../../../i18n/format";
import { tr, trText, type TextKPrekladu } from "../../../i18n/preklad";

export type ObdobiTymu = "7d" | "30d" | "mesic";

export const OBDOBI_TYMU: Array<{ value: ObdobiTymu; label: TextKPrekladu; popis: TextKPrekladu }> = [
  { value: "7d", label: trText("7 dní"), popis: trText("za 7 dní") },
  { value: "30d", label: trText("30 dní"), popis: trText("za 30 dní") },
  { value: "mesic", label: trText("Tento měsíc"), popis: trText("tento měsíc") },
];

export type StatistikaClena = {
  prijato: number;
  dokonceno: number;
  odpracovanoHodin: number;
};

export type StatistikyTymu = {
  podleClena: Record<string, StatistikaClena>;
  /** Součet za celý servis včetně zakázek bez člena (portál, automat). */
  celkem: StatistikaClena;
};

/** Začátek období; konec je vždy „teď“. */
export function zacatekObdobi(obdobi: ObdobiTymu, ted: Date = new Date()): Date {
  if (obdobi === "mesic") return new Date(ted.getFullYear(), ted.getMonth(), 1);
  const dni = obdobi === "7d" ? 7 : 30;
  return new Date(ted.getTime() - dni * 24 * 60 * 60 * 1000);
}

/** Statistiky vidí jen ten, kdo smí spravovat tým (majitel, správce, majitel aplikace). */
export function smiVidetStatistikyTymu(role: string | null | undefined, jeRootOwner: boolean): boolean {
  return jeRootOwner || role === "owner" || role === "admin";
}

export async function nactiStatistikyTymu(
  client: SupabaseClient,
  serviceId: string,
  obdobi: ObdobiTymu,
  ted: Date = new Date(),
): Promise<StatistikyTymu> {
  const radky = await nactiTechnici(client, { serviceIds: [serviceId], od: zacatekObdobi(obdobi, ted), do: ted, branchId: null });
  const podleClena: Record<string, StatistikaClena> = {};
  const celkem: StatistikaClena = { prijato: 0, dokonceno: 0, odpracovanoHodin: 0 };
  for (const r of radky) {
    celkem.prijato += r.prijato;
    celkem.dokonceno += r.dokonceno;
    celkem.odpracovanoHodin += r.odpracovanoHodin;
    if (!r.userId) continue;
    const s = podleClena[r.userId] ?? { prijato: 0, dokonceno: 0, odpracovanoHodin: 0 };
    s.prijato += r.prijato;
    s.dokonceno += r.dokonceno;
    s.odpracovanoHodin += r.odpracovanoHodin;
    podleClena[r.userId] = s;
  }
  return { podleClena, celkem };
}

/**
 * Poslední změna v zakázkách podle člena. Jeden dotaz na člena (tým má
 * jednotky lidí), každý jen jeden řádek přes index created_at.
 */
export async function nactiPosledniAktivitu(
  client: SupabaseClient,
  serviceId: string,
  userIds: string[],
): Promise<Record<string, string>> {
  const vysledky = await Promise.all(
    userIds.map(async (uid) => {
      const { data, error } = await client
        .from("ticket_history")
        .select("created_at")
        .eq("service_id", serviceId)
        .eq("changed_by", uid)
        .order("created_at", { ascending: false })
        .limit(1);
      if (error || !Array.isArray(data) || data.length === 0) return null;
      const cas = (data[0] as { created_at?: unknown }).created_at;
      return typeof cas === "string" ? ([uid, cas] as const) : null;
    }),
  );
  const mapa: Record<string, string> = {};
  for (const v of vysledky) if (v) mapa[v[0]] = v[1];
  return mapa;
}

/** „dnes 9:12“, „včera“, „před 5 dny“, „3. 11. 2026“. */
export function formatNaposledy(iso: string | null | undefined, ted: Date = new Date()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const den = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const rozdil = Math.round((den(ted) - den(d)) / (24 * 60 * 60 * 1000));
  if (rozdil <= 0) return tr("dnes {cas}", { cas: `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}` });
  if (rozdil === 1) return tr("včera");
  if (rozdil < 31) return tr("před {n} dny", { n: rozdil });
  return datumText(d, { day: "numeric", month: "numeric", year: "numeric" });
}

/** Hodiny na stránce: „—“, „0,5 h“, „41 h“. */
export function formatHodiny(h: number): string {
  if (!h || h < 0.05) return "—";
  if (h < 10) return `${cisloText(Math.round(h * 10) / 10)} h`;
  return `${Math.round(h)} h`;
}
