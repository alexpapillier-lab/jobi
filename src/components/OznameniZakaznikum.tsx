import { useEffect, useMemo, useState } from "react";
import { aktualniOznameni, nactiOznameniProClena, nactiZavrena, zavritOznameni, type OznameniProClena } from "../lib/oznameni";
import { tr, trD, trText } from "../i18n/preklad";

/**
 * Proužek s oznámeními od Jobi (novinky, plánované údržby, významné změny).
 *
 * Vykresluje se v AppLayout pod TrialBannerem (zapojeno se schválením majitele
 * 8. 12. 2026). Data čte jen pro otevřený servis (`src/lib/oznameni.ts`, RPC
 * oznameni_pro_servis), zavření si pamatuje prohlížeč. Seznam se obnovuje
 * každých 5 minut a po návratu do okna, aby se naplánované oznámení ukázalo
 * i bez znovunačtení stránky.
 */
const OBNOVA_MS = 5 * 60_000;
const NAZEV_TYPU: Record<string, string> = { novinka: trText("Novinka"), udrzba: trText("Plánovaná údržba"), zmena: trText("Důležitá změna") };

export function OznameniZakaznikum({ prihlasen, serviceId }: { prihlasen: boolean; serviceId: string | null }) {
  const [seznam, setSeznam] = useState<OznameniProClena[]>([]);
  const [zavrena, setZavrena] = useState<Set<string>>(() => nactiZavrena());
  const [ted, setTed] = useState(() => new Date());

  useEffect(() => {
    if (!prihlasen || !serviceId) return;
    let zije = true;
    const nacti = () => { nactiOznameniProClena(serviceId).then((s) => { if (zije) { setSeznam(s); setTed(new Date()); } }); };
    nacti();
    const interval = window.setInterval(nacti, OBNOVA_MS);
    const priNavratu = () => { if (document.visibilityState === "visible") nacti(); };
    document.addEventListener("visibilitychange", priNavratu);
    return () => { zije = false; window.clearInterval(interval); document.removeEventListener("visibilitychange", priNavratu); };
  }, [prihlasen, serviceId]);

  const zobrazit = useMemo(() => (prihlasen && serviceId ? aktualniOznameni(seznam, ted, zavrena).slice(0, 2) : []), [prihlasen, serviceId, seznam, ted, zavrena]);
  if (!zobrazit.length) return null;

  return (
    <div role="region" aria-label={tr("Oznámení od Jobi")}>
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
            <b>{NAZEV_TYPU[o.typ] ? trD(NAZEV_TYPU[o.typ]) : tr("Oznámení")}: {o.nazev}</b>
            <div style={{ whiteSpace: "pre-wrap", marginTop: 2 }}>{o.text}</div>
            {o.odkaz && <a href={o.odkaz} target="_blank" rel="noreferrer noopener" style={{ color: "var(--accent-pismo, var(--accent))" }}>{tr("Více informací")}</a>}
          </div>
          <button
            type="button"
            aria-label={tr("Zavřít oznámení")}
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
