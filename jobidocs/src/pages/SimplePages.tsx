/** Tiskárna, Aktivity, O aplikaci – jednoduché stránky bez šablon. */
import { useCallback, useEffect, useState } from "react";
import { api, electron, type ActivityEntry, type Printer } from "../api";
import { JobiDocsUpdateCard } from "../components/JobiDocsUpdateCard";
import { DOC_TYPES, DOC_TYPE_LABELS } from "../../core/index";

/** „EPSON_XP_6000_Series“ → „EPSON XP 6000 Series“; k tisku jde dál původní název. */
const citelnyNazev = (name: string) => name.replace(/_+/g, " ").trim() || name;
const stejneKopie = (a: Record<string, number>, b: Record<string, number>) => DOC_TYPES.every((t) => (a[t] ?? 1) === (b[t] ?? 1));

export function PrinterPage({ serviceId, serviceName }: { serviceId: string | null; serviceName: string }) {
  const [printers, setPrinters] = useState<Printer[]>([]);
  const [selected, setSelected] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [kopie, setKopie] = useState<Record<string, number>>({});
  const [ulozeneKopie, setUlozeneKopie] = useState<Record<string, number>>({});
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const load = useCallback(async () => {
    setPrinters(await api.printers().catch(() => []));
    if (serviceId) {
      const s = await api.settings(serviceId).catch(() => ({}) as { preferred_printer_name?: string; copies?: Record<string, number> });
      setSaved(s.preferred_printer_name ?? null);
      setSelected(s.preferred_printer_name ?? "");
      setKopie(s.copies ?? {});
      setUlozeneKopie(s.copies ?? {});
    }
  }, [serviceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!serviceId) return;
    setState("saving");
    try {
      await api.saveSettings(serviceId, selected, kopie);
      setSaved(selected);
      setUlozeneKopie(kopie);
      setState("saved");
    } catch {
      setState("error");
    }
  };

  return (
    <div className="glass-panel" style={{ maxWidth: 640 }}>
      <h2 style={{ marginTop: 0 }}>Tiskárna</h2>
      <p style={{ color: "var(--muted)", fontSize: 13 }}>
        Na tuto tiskárnu půjdou dokumenty servisu <b>{serviceName || "—"}</b> tisknuté z jobi i zkušební tisky z editoru. Nastavení platí pro tento počítač.
      </p>
      <div className="in-row">
        <label>Tiskárna</label>
        <select className="ui-select" value={selected} onChange={(e) => setSelected(e.target.value)} disabled={!serviceId}>
          <option value="">Výchozí tiskárna systému</option>
          {printers.map((p) => (
            <option key={p.name} value={p.name}>
              {citelnyNazev(p.name)}
              {p.available ? "" : " (nedostupná)"}
            </option>
          ))}
        </select>
      </div>
      <h3 style={{ marginBottom: 4 }}>Počet kopií</h3>
      <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 0 }}>Kolikrát se doklad vytiskne při tisku z jobi – třeba zakázkový list dvakrát, jeden pro zákazníka. Zkušební tisk z editoru je vždy jednou.</p>
      {DOC_TYPES.map((t) => (
        <div className="in-row" key={t}>
          <label htmlFor={`kopie-${t}`}>{DOC_TYPE_LABELS[t]}</label>
          <select id={`kopie-${t}`} className="ui-select" style={{ width: "auto" }} value={String(kopie[t] ?? 1)} onChange={(e) => setKopie((k) => ({ ...k, [t]: Number(e.target.value) }))} disabled={!serviceId}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}×
              </option>
            ))}
          </select>
        </div>
      ))}
      <div className="in-actions">
        <button type="button" className="ui-btn ui-btn-primary" onClick={() => void save()} disabled={!serviceId || state === "saving" || (selected === (saved ?? "") && stejneKopie(kopie, ulozeneKopie))}>
          {state === "saving" ? "Ukládám…" : "Uložit"}
        </button>
        <button type="button" className="ui-btn" onClick={() => void load()}>
          Obnovit seznam
        </button>
        {state === "saved" && <span className="ed-status ok">Uloženo</span>}
        {state === "error" && <span className="ed-status err">Uložení selhalo</span>}
      </div>
    </div>
  );
}

export function ActivityPage() {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const load = useCallback(async () => setEntries(await api.activity().catch(() => [])), []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load]);
  const shown = entries.filter((e) => !onlyErrors || e.status === "error");
  return (
    <div className="glass-panel">
      <div className="ed-toolbar" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Aktivity</h2>
        <span className="spacer" />
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
          <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} /> Jen chyby
        </label>
        <button type="button" className="ui-btn ui-btn-sm" onClick={() => void load()}>
          Obnovit
        </button>
      </div>
      {shown.length === 0 ? (
        <p style={{ color: "var(--muted)", fontSize: 13 }}>Zatím žádné tisky ani exporty od spuštění aplikace.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 11, textTransform: "uppercase" }}>
                <th style={{ padding: 8 }}>Čas</th>
                <th style={{ padding: 8 }}>Akce</th>
                <th style={{ padding: 8 }}>Stav</th>
                <th style={{ padding: 8 }}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e, i) => (
                <tr key={i} style={{ borderTop: "1px solid var(--border)" }}>
                  <td style={{ padding: 8, whiteSpace: "nowrap" }}>{new Date(e.ts).toLocaleString("cs-CZ")}</td>
                  <td style={{ padding: 8 }}>{e.action === "print" ? "Tisk" : "Export"}</td>
                  <td style={{ padding: 8, color: e.status === "error" ? "var(--danger-text)" : e.status === "ok" ? "var(--success-text)" : "var(--muted)", fontWeight: 600 }}>{e.status === "ok" ? "Hotovo" : e.status === "error" ? "Chyba" : "Probíhá"}</td>
                  <td style={{ padding: 8, color: "var(--muted)", wordBreak: "break-all" }}>{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AboutPage({ version }: { version: string }) {
  const bridge = electron();
  const [updateState, setUpdateState] = useState<{ version: string; downloaded: boolean; progress: number } | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [channel, setChannel] = useState<"stable" | "beta">("stable");

  useEffect(() => {
    if (!bridge) return;
    bridge.update.getChannel?.().then(setChannel).catch(() => {});
    void bridge.update.getState().then(setUpdateState);
    void bridge.update.getError().then(setUpdateError);
    const off1 = bridge.update.onState(setUpdateState);
    const off2 = bridge.update.onError(setUpdateError);
    return () => {
      off1();
      off2();
    };
  }, [bridge]);

  return (
    <div className="glass-panel" style={{ maxWidth: 640 }}>
      <h2 style={{ marginTop: 0 }}>O aplikaci</h2>
      <p style={{ fontSize: 13 }}>
        <b>JobiDocs {version}</b> – tisk a export dokumentů z jobi. Šablony dokumentů se ukládají pro celý servis, tiskárna pro tento počítač.
      </p>
      <h3 style={{ fontSize: 15 }}>Aktualizace</h3>
      {bridge && (
        <div className="in-row" style={{ maxWidth: 320 }}>
          <label>Kanál aktualizací</label>
          <select
            className="ui-select"
            value={channel}
            onChange={async (e) => {
              const c = e.target.value as "stable" | "beta";
              const saved = await bridge.update.setChannel(c);
              setChannel(saved);
            }}
          >
            <option value="stable">Stabilní (doporučeno)</option>
            <option value="beta">Beta (testovací verze dřív)</option>
          </select>
          <span className="hint">Beta dostává nové verze k vyzkoušení před ostatními. Přepnutí platí jen pro tento počítač.</span>
        </div>
      )}
      {bridge ? (
        <JobiDocsUpdateCard
          updateState={updateState}
          updateError={updateError}
          updateChecking={checking}
          updateDownloading={downloading}
          onCheck={async () => {
            setChecking(true);
            try {
              await bridge.update.check();
            } finally {
              setChecking(false);
            }
          }}
          onDownload={async () => {
            setDownloading(true);
            try {
              await bridge.update.download();
            } finally {
              setDownloading(false);
            }
          }}
          onRestart={() => void bridge.update.quitAndInstall()}
        />
      ) : (
        <p style={{ color: "var(--muted)", fontSize: 13 }}>Aktualizace jsou dostupné jen v nainstalované aplikaci.</p>
      )}
    </div>
  );
}
