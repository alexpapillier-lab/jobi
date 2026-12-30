import { HashIcon } from "../../components/icons";
import { formatCZ } from "../../components/tickets";
import type { StatusMeta } from "../../state/StatusesStore";
import type { TicketEx } from "./typy";
import { card } from "./styly";
import { tr } from "../../i18n/preklad";

/** Reklamace se stejným zařízením (v historii zakázky). */
export type ReklamaceZarizeni = { id: string; code: string | null; created_at: string; status: string | null; notes: string | null };

/**
 * Karta „Historie zařízení“: dřívější zakázky (a v detailu zakázky i
 * reklamace) se stejným SN / IMEI, nejnovější první. Každý řádek: číslo,
 * datum, stav a co se opravovalo; klepnutí otevře zakázku / reklamaci.
 * Sdílí ji detail zakázky i detail reklamace.
 */
export function HistorieZarizeni({
  zakazky,
  reklamace = [],
  getByKey,
  onOtevritZakazku,
  onOtevritReklamaci,
  zvyraznitId,
  popisekZvyraznene,
  dataTour,
}: {
  zakazky: TicketEx[];
  reklamace?: ReklamaceZarizeni[];
  getByKey: (key: string) => StatusMeta | undefined;
  onOtevritZakazku: (id: string) => void;
  onOtevritReklamaci?: (id: string) => void;
  /** Zakázka zvýrazněná rámečkem (u reklamace ta reklamovaná). */
  zvyraznitId?: string | null;
  popisekZvyraznene?: string;
  dataTour?: string;
}) {
  type Radek =
    | { typ: "zakazka"; id: string; datum: string; t: TicketEx }
    | { typ: "reklamace"; id: string; datum: string; r: ReklamaceZarizeni };
  const radky: Radek[] = [
    ...zakazky.map((t): Radek => ({ typ: "zakazka", id: t.id, datum: String(t.createdAt ?? ""), t })),
    ...reklamace.map((r): Radek => ({ typ: "reklamace", id: r.id, datum: r.created_at, r })),
  ].sort((a, b) => b.datum.localeCompare(a.datum));
  if (radky.length === 0) return null;

  return (
    <div style={{ ...card, gridColumn: "1 / -1" }} data-tour={dataTour}>
      <div style={{ fontWeight: 950, fontSize: 14, color: "var(--text)", marginBottom: 10 }}><HashIcon size={14} /> {tr("Historie zařízení ({pocet}×)", { pocet: radky.length })}</div>
      <div style={{ display: "grid", gap: 6 }}>
        {radky.map((x) => {
          const statusKey = x.typ === "zakazka" ? x.t.status : x.r.status;
          const stav = statusKey ? getByKey(statusKey) : undefined;
          const zvyraznit = x.id === zvyraznitId;
          const popis = x.typ === "zakazka"
            ? (() => {
                const opravy = (x.t.performedRepairs ?? []).map((o) => (o?.name ?? "").trim()).filter(Boolean);
                return opravy.length > 0 ? opravy.join(", ") : (x.t.requestedRepair || x.t.issueShort || "—");
              })()
            : (x.r.notes?.split("\n")[0] || "—");
          const otevrit = x.typ === "zakazka" ? () => onOtevritZakazku(x.id) : onOtevritReklamaci ? () => onOtevritReklamaci(x.id) : undefined;
          return (
            <button
              key={`${x.typ}-${x.id}`}
              type="button"
              onClick={otevrit}
              disabled={!otevrit}
              title={x.typ === "zakazka" ? tr("Otevřít zakázku") : tr("Otevřít reklamaci")}
              style={{ display: "grid", gap: 2, width: "100%", padding: "8px 12px", textAlign: "left", border: `1px solid ${zvyraznit ? "color-mix(in srgb, var(--accent) 45%, transparent)" : "var(--border)"}`, borderRadius: 10, background: "var(--panel-2)", color: "var(--text)", fontSize: 13, cursor: otevrit ? "pointer" : "default", fontFamily: "inherit" }}
            >
              <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <strong>{(x.typ === "zakazka" ? x.t.code : x.r.code) ?? "—"}</strong>
                <span style={{ color: "var(--muted)" }}>{x.datum ? formatCZ(x.datum) : ""}</span>
                {x.typ === "reklamace" && <span style={{ fontSize: 11, fontWeight: 700, padding: "1px 8px", borderRadius: 999, background: "rgba(20,184,166,0.14)", color: "var(--reklamace-text)" }}>{tr("reklamace")}</span>}
                {stav && <span style={{ fontSize: 11, fontWeight: 700, padding: "1px 8px", borderRadius: 999, background: stav.bg, color: stav.fg }}>{stav.label}</span>}
                {zvyraznit && popisekZvyraznene && <span style={{ fontSize: 11, fontWeight: 700, color: "var(--accent-citelny, var(--accent))" }}>{popisekZvyraznene}</span>}
              </span>
              <span style={{ color: "var(--muted)", fontSize: 12 }}>{popis}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
