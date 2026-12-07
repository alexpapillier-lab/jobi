import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { Card } from "../../lib/settingsUi";
import { textChyby } from "../../utils/errorNormalizer";

/**
 * Spotřeba servisů pro majitele aplikace: úložiště (denní měření) a SMS
 * tento měsíc. Jen přehled – žádné limity úložiště ani e-mailů se nevynucují.
 */
type ServisSpotreba = {
  serviceId: string;
  nazev: string;
  bajtu: number | null;
  souboru: number | null;
  bajtuPred30: number | null;
  buckety: Record<string, number> | null;
  smsSegmenty: number;
  smsBezRezervace: number;
  smsLimit: number | null;
  smsZapnuto: boolean;
};
type Prehled = { mereno: string | null; servisy: ServisSpotreba[]; bezServisu: number | null };

export function velikost(b: number | null | undefined): string {
  if (b == null) return "–";
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} kB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1).replace(".", ",")} MB`;
  return `${(b / 1024 ** 3).toFixed(2).replace(".", ",")} GB`;
}

export function SpotrebaPanel() {
  const [data, setData] = useState<Prehled | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [vse, setVse] = useState(false);

  const nacti = useCallback(async () => {
    if (!supabase) return;
    // deno-lint-ignore no-explicit-any
    const { data: d, error } = await (supabase as any).rpc("jobi_spotreba_prehled");
    if (error) { setChyba(textChyby(error)); return; }
    setChyba(null);
    setData(d as Prehled);
  }, []);
  useEffect(() => { void nacti(); }, [nacti]);

  const border = "1px solid var(--border)";
  const th: React.CSSProperties = { padding: "6px 8px", borderBottom: border, fontWeight: 600, textAlign: "left", color: "var(--muted)", fontSize: 12, whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "6px 8px", borderBottom: border, fontSize: 13, color: "var(--text)", whiteSpace: "nowrap" };
  const servisy = (data?.servisy ?? []).filter((s) => vse || (s.bajtu ?? 0) > 0 || s.smsSegmenty > 0 || s.smsBezRezervace > 0);

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
        <div>
          <div style={{ fontWeight: 950, fontSize: 14, color: "var(--text)" }}>Spotřeba servisů</div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Úložiště se měří jednou denně{data?.mereno ? ` (naposledy ${new Date(`${data.mereno}T12:00:00`).toLocaleDateString("cs-CZ")})` : " – zatím neměřeno"}. SMS za tento měsíc. Jen přehled, nic se neomezuje.
          </div>
        </div>
        <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={vse} onChange={(e) => setVse(e.target.checked)} /> Všechny servisy
        </label>
      </div>
      {chyba && <div style={{ fontSize: 12, color: "var(--danger-text)" }}>{chyba}</div>}
      {data && (
        <div style={{ overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Servis", "Úložiště", "Souborů", "Za 30 dní", "SMS tento měsíc"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {servisy.map((s) => {
                const narust = s.bajtu != null && s.bajtuPred30 != null ? s.bajtu - s.bajtuPred30 : null;
                const sms = s.smsSegmenty + s.smsBezRezervace;
                return (
                  <tr key={s.serviceId}>
                    <td style={{ ...td, whiteSpace: "normal" }}>{s.nazev}</td>
                    <td style={td} title={s.buckety ? Object.entries(s.buckety).map(([k, v]) => `${k}: ${velikost(v)}`).join("\n") : undefined}>{velikost(s.bajtu)}</td>
                    <td style={td}>{s.souboru ?? "–"}</td>
                    <td style={td}>{narust == null ? "–" : `${narust >= 0 ? "+" : "−"}${velikost(Math.abs(narust))}`}</td>
                    <td style={td}>
                      {s.smsZapnuto ? `${sms}${s.smsLimit != null ? ` / ${s.smsLimit}` : " (bez stropu)"}` : sms > 0 ? `${sms} (modul vypnutý)` : "–"}
                    </td>
                  </tr>
                );
              })}
              {servisy.length === 0 && <tr><td colSpan={5} style={{ ...td, textAlign: "center", color: "var(--muted)" }}>Zatím žádná spotřeba.</td></tr>}
            </tbody>
          </table>
          {(data.bezServisu ?? 0) > 0 && (
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>Mimo servisy (podpisy z portálu apod.): {velikost(data.bezServisu)}</div>
          )}
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>SMS: rezervované segmenty + starší zprávy bez rezervace (po jedné).</div>
        </div>
      )}
    </Card>
  );
}
