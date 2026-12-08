import { useEffect, useMemo, useState } from "react";
import { aktualniOznameni, nactiOznameniProClena, nactiZavrena, zavritOznameni, type OznameniProClena } from "../lib/oznameni";

/**
 * Proužek s oznámeními od Jobi (novinky, plánované údržby, významné změny).
 *
 * ZATÍM NEZAPOJENO: komponentu nikde nevykreslujeme. Zapojení (např. pod
 * TrialBanner v App) je samostatný krok se schválením majitele. Data čte
 * jen pro otevřený servis (`src/lib/oznameni.ts`, RPC oznameni_pro_servis), zavření si pamatuje prohlížeč.
 */
const NAZEV_TYPU: Record<string, string> = { novinka: "Novinka", udrzba: "Plánovaná údržba", zmena: "Důležitá změna" };

export function OznameniZakaznikum({ prihlasen, serviceId }: { prihlasen: boolean; serviceId: string | null }) {
  const [seznam, setSeznam] = useState<OznameniProClena[]>([]);
  const [zavrena, setZavrena] = useState<Set<string>>(() => nactiZavrena());
  const [ted, setTed] = useState(() => new Date());

  useEffect(() => {
    if (!prihlasen || !serviceId) return;
    let zije = true;
    nactiOznameniProClena(serviceId).then((s) => { if (zije) { setSeznam(s); setTed(new Date()); } });
    return () => { zije = false; };
  }, [prihlasen, serviceId]);

  const zobrazit = useMemo(() => (prihlasen && serviceId ? aktualniOznameni(seznam, ted, zavrena).slice(0, 2) : []), [prihlasen, serviceId, seznam, ted, zavrena]);
  if (!zobrazit.length) return null;

  return (
    <div role="region" aria-label="Oznámení od Jobi">
      {zobrazit.map((o) => (
        <div
          key={o.id}
          role="status"
          style={{
            display: "flex", alignItems: "flex-start", gap: 10, padding: "8px 14px", fontSize: 13,
            background: o.typ === "udrzba" ? "var(--warning-soft, var(--accent-soft))" : "var(--accent-soft)",
            color: "var(--text)", borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{NAZEV_TYPU[o.typ] ?? "Oznámení"}: {o.nazev}</b>
            <div style={{ whiteSpace: "pre-wrap", marginTop: 2 }}>{o.text}</div>
            {o.odkaz && <a href={o.odkaz} target="_blank" rel="noreferrer noopener" style={{ color: "var(--accent)" }}>Více informací</a>}
          </div>
          <button
            type="button"
            aria-label="Zavřít oznámení"
            onClick={() => { zavritOznameni(o.id); setZavrena((z) => new Set(z).add(o.id)); }}
            style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", fontSize: 16, lineHeight: 1, padding: 4 }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
