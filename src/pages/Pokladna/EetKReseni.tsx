import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { STAV_TEXT, nactiTrzbyKReseni, odeslatZnovuEet, trzbaKReseni, type EetTrzba } from "../../lib/eet";
import { kc } from "./format";

/**
 * Seznam tržeb EET, které vyžadují řešení – bez ohledu na období a vybranou
 * pokladnu v Historii (tam by starší tržba z jiného dne vidět nebyla).
 * U každé: kdy, kolik, za koho, proč visí, a „Odeslat znovu“.
 */
export function EetKReseni({ serviceId, onZmena }: { serviceId: string; onZmena: () => void }) {
  const [trzby, setTrzby] = useState<EetTrzba[] | null>(null);
  const [posilam, setPosilam] = useState<string | null>(null);

  const nacti = useCallback(async () => {
    try {
      setTrzby((await nactiTrzbyKReseni(serviceId)).filter((t) => trzbaKReseni(t)));
    } catch (e) {
      setTrzby([]);
      showToast(e instanceof Error ? e.message : "Tržby EET se nepodařilo načíst.", "error");
    }
  }, [serviceId]);
  useEffect(() => { void nacti(); }, [nacti]);

  const znovu = async (t: EetTrzba) => {
    setPosilam(t.id);
    try {
      const v = await odeslatZnovuEet(t.id);
      showToast(v?.stav === "potvrzeno" ? "EET: evidováno." : `EET: ${v?.chyba ?? STAV_TEXT[(v?.stav ?? "ceka") as EetTrzba["stav"]]}`, v?.stav === "potvrzeno" ? "success" : "error");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "EET se nepodařilo odeslat.", "error");
    } finally {
      setPosilam(null);
      await nacti();
      onZmena();
    }
  };

  if (!trzby) return <div style={{ fontSize: 13, color: "var(--muted)" }}>Načítám…</div>;
  if (!trzby.length) return <div style={{ fontSize: 13, color: "var(--muted)" }}>Nic nevyžaduje řešení.</div>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, width: "100%" }} aria-label="Tržby EET k řešení">
      {trzby.map((t) => {
        const kdy = new Date(t.datTrzby);
        const hodin = Math.floor((Date.now() - kdy.getTime()) / 3_600_000);
        return (
          <li key={t.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13, padding: "6px 10px", borderRadius: 10, background: "var(--panel)", border: "1px solid var(--border)" }}>
            <span style={{ minWidth: 120 }}>{kdy.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
            <strong style={{ minWidth: 80 }}>{kc(t.celkTrzba)}</strong>
            <span style={{ color: "var(--muted)" }}>{t.eic} · {t.poradCis}{t.prostredi === "playground" ? " · Playground" : ""}</span>
            <span style={{ flex: 1, minWidth: 180, color: hodin >= 40 ? "var(--danger-text, var(--danger))" : undefined }}>
              {STAV_TEXT[t.stav]}{t.chybaText ? ` – ${t.chybaText}` : ""}{hodin >= 1 ? ` (${hodin} h od platby)` : ""}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void znovu(t)} disabled={posilam !== null}>{posilam === t.id ? "Odesílám…" : "Odeslat znovu"}</Button>
          </li>
        );
      })}
    </ul>
  );
}
