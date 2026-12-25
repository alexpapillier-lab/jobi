import { Card } from "../../lib/settingsUi";
import { showToast } from "../../components/Toast";
import { type ShortcutId, isModifierOnlyKey, keyEventToCombo, setShortcut, formatShortcutForDisplay, resetShortcuts, ALL_SHORTCUT_IDS, getShortcut, DEFAULT_SHORTCUTS, SHORTCUT_LABELS, SHORTCUTS_CHANGED_EVENT, shortcutConflicts, shortcutIdsUsing } from "../../lib/keyboardShortcuts";
import { useState, useEffect } from "react";
import { tr, trD } from "../../i18n/preklad";

export function ShortcutsSettingsSection() {
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [, forceUpdate] = useState(0);

  // Zkratka změněná na jiném zařízení se propíše i sem, pokud je stránka otevřená.
  useEffect(() => {
    const onChanged = () => forceUpdate((n) => n + 1);
    window.addEventListener(SHORTCUTS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(SHORTCUTS_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    if (recordingId === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (isModifierOnlyKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const combo = keyEventToCombo(e);
      if (combo === "Escape") {
        setRecordingId(null);
        return;
      }
      // Dvě akce na stejné klávese se navzájem přebijí a jedna „přestane
      // fungovat“ – proto se druhé přiřazení rovnou odmítne.
      const kolize = shortcutIdsUsing(combo, recordingId);
      if (kolize.length > 0) {
        setRecordingId(null);
        showToast(tr("{combo} už používá „{akce}“. Zvolte jinou kombinaci.", { combo: formatShortcutForDisplay(combo), akce: trD(SHORTCUT_LABELS[kolize[0]]) }), "error");
        return;
      }
      setShortcut(recordingId, combo);
      setRecordingId(null);
      forceUpdate((n) => n + 1);
      showToast(tr("Zkratka nastavena: {combo}", { combo: formatShortcutForDisplay(combo) }), "success");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recordingId]);

  const handleReset = () => {
    resetShortcuts();
    forceUpdate((n) => n + 1);
    showToast(tr("Zkratky obnoveny na výchozí"), "success");
  };

  const konflikty = [...shortcutConflicts().entries()];
  const border = "1px solid var(--border)";
  return (
    <Card>
      <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 12, color: "var(--text)" }}>{tr("Klávesové zkratky")}</div>
      <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 16 }}>
        {tr("Klikněte na zkratku a stiskněte novou kombinaci kláves. Na macOS použijte Cmd místo Ctrl, Escape nahrávání zruší. Zkratky platí, jen když nepíšete do pole.")}
      </div>
      {konflikty.length > 0 && (
        <div style={{ marginBottom: 16, padding: "10px 12px", borderRadius: 10, background: "var(--danger-soft)", color: "var(--danger-text)", fontSize: 12, fontWeight: 600 }}>
          {tr("Stejnou kombinaci má víc akcí, takže část z nich nefunguje: {konflikty}", { konflikty: konflikty.map(([combo, ids]) => `${formatShortcutForDisplay(combo)} → ${ids.map((i) => trD(SHORTCUT_LABELS[i])).join(", ")}`).join(" · ") })}
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {ALL_SHORTCUT_IDS.map((id) => {
          const isRecording = recordingId === id;
          const current = getShortcut(id);
          const isDefault = current === DEFAULT_SHORTCUTS[id];
          return (
            <div
              key={id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 16,
                padding: "12px 14px",
                borderRadius: 10,
                border,
                background: isRecording ? "var(--accent-soft)" : "var(--panel)",
                transition: "background 0.15s ease",
              }}
            >
              <span style={{ color: "var(--text)", fontSize: 13, flex: 1 }}>{trD(SHORTCUT_LABELS[id])}</span>
              <button
                type="button"
                onClick={() => setRecordingId(isRecording ? null : id)}
                style={{
                  padding: "6px 12px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: isRecording ? "var(--accent)" : "var(--bg)",
                  color: isRecording ? "var(--accent-fg)" : "var(--text)",
                  fontSize: 12,
                  fontFamily: "monospace",
                  cursor: "pointer",
                  minWidth: 100,
                }}
              >
                {isRecording ? tr("Stiskněte klávesy…") : formatShortcutForDisplay(current)}
              </button>
              {!isDefault && (
                <button
                  type="button"
                  onClick={() => {
                    setShortcut(id, DEFAULT_SHORTCUTS[id]);
                    forceUpdate((n) => n + 1);
                  }}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 8,
                    border: "none",
                    background: "var(--panel-2)",
                    color: "var(--muted)",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                  title={tr("Obnovit výchozí")}
                >
                  {tr("Výchozí")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 16 }}>
        <button
          type="button"
          onClick={handleReset}
          style={{
            padding: "10px 16px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            background: "var(--panel-2)",
            color: "var(--text)",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {tr("Obnovit všechny výchozí zkratky")}
        </button>
      </div>
    </Card>
  );
}
