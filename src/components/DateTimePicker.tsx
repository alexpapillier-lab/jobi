import { useCallback, useMemo, useRef, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../i18n/preklad";
import { datumText, denZkratka, nazevMesice } from "../i18n/format";

type DateTimePickerProps = {
  /** ISO string nebo null */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** Volitelné – předá se do kontejneru */
  style?: React.CSSProperties;
  /** Volitelné – třída pro inputy */
  inputStyle?: React.CSSProperties;
  disabled?: boolean;
  /** Zobrazit tlačítka Dnes 17:00, Zítra 12:00 (výchozí false pro zakládání zakázky) */
  showPresets?: boolean;
  "aria-label"?: string;
};

const calNavBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--panel-2)",
  color: "var(--text)",
  fontSize: 18,
  fontWeight: 700,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};
const calDayBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  padding: 0,
  borderRadius: 8,
  border: "none",
  background: "transparent",
  color: "var(--text)",
  fontSize: 13,
  cursor: "pointer",
  transition: "background 0.15s, color 0.15s",
};

const baseInput: React.CSSProperties = {
  width: "100%",
  padding: "10px 12px",
  borderRadius: 10,
  border: "1px solid var(--border)",
  outline: "none",
  background: "var(--panel)",
  color: "var(--text)",
  fontSize: 14,
  fontFamily: "system-ui, -apple-system, sans-serif",
};

const denMistne = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;

export function DateTimePicker({
  value,
  onChange,
  style,
  inputStyle = {},
  disabled = false,
  showPresets = false,
  "aria-label": popisek,
}: DateTimePickerProps) {
  const d = value ? new Date(value) : null;
  // Místní datum: přes toISOString by termín krátce po půlnoci ukázal předchozí den.
  const dateStr = d ? denMistne(d) : "";
  const hour = d ? d.getHours() : 12;
  const minute = d ? d.getMinutes() : 0;
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => (d ? new Date(d.getFullYear(), d.getMonth(), 1) : new Date()));
  const containerRef = useRef<HTMLDivElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  /*
   * Kalendář se vykresluje portálem do <body> s pevnou pozicí. Jako
   * absolutně umístěný potomek ho překrývaly další karty formuláře
   * (v nové zakázce sekce „Další údaje“), protože ty mají vlastní
   * vrstvu vykreslování a z-index uvnitř karty proti nim nepomůže.
   */
  const [popupPos, setPopupPos] = useState<{ top: number; left: number; openUp: boolean }>({ top: 0, left: 0, openUp: false });
  const placePopup = useCallback(() => {
    const el = dateBtnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const popupH = 340;
    const openUp = window.innerHeight - r.bottom < popupH + 12 && r.top > popupH + 12;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 280));
    setPopupPos({ top: openUp ? r.top - 4 : r.bottom + 4, left, openUp });
  }, []);
  useEffect(() => {
    if (!calendarOpen) return;
    placePopup();
    const onMove = () => placePopup();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [calendarOpen, placePopup]);

  useEffect(() => {
    // Závislost na hodnotě, ne na objektu Date: ten je při každém vykreslení
    // nový, takže se kalendář dokola vracel na vybraný měsíc a šipky nefungovaly.
    if (!calendarOpen || !value) return;
    const vybrany = new Date(value);
    setCalendarMonth(new Date(vybrany.getFullYear(), vybrany.getMonth(), 1));
  }, [calendarOpen, value]);

  useEffect(() => {
    if (!calendarOpen) return;
    const onOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (containerRef.current?.contains(t) || popupRef.current?.contains(t)) return;
      setCalendarOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [calendarOpen]);

  const setTime = useCallback(
    (h: number, m: number) => {
      const base = d ? new Date(d) : new Date();
      base.setHours(h, m, 0, 0);
      onChange(base.toISOString());
    },
    [d, onChange]
  );

  const presetToday = useCallback(() => {
    const t = new Date();
    t.setHours(17, 0, 0, 0);
    onChange(t.toISOString());
  }, [onChange]);

  const presetTomorrow = useCallback(() => {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    t.setHours(12, 0, 0, 0);
    onChange(t.toISOString());
  }, [onChange]);

  const clear = useCallback(() => onChange(null), [onChange]);

  const dateInputStyle = useMemo(
    () => ({ ...baseInput, ...inputStyle }),
    [inputStyle]
  );

  const timeCellStyle = useMemo(
    () => ({
      ...baseInput,
      ...inputStyle,
      padding: "10px 8px",
      textAlign: "center" as const,
      minWidth: 0,
    }),
    [inputStyle]
  );

  const presetBtnStyle: React.CSSProperties = {
    padding: "6px 12px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--panel)",
    color: "var(--text)",
    fontSize: 12,
    fontWeight: 500,
    cursor: "pointer",
  };

  const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const ted = new Date();
  const dnesStr = denMistne(ted);
  const firstDay = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1).getDay();
  const startOffset = firstDay === 0 ? 6 : firstDay - 1;
  const days: (number | null)[] = [...Array(startOffset).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];

  const pickDay = (day: number) => {
    const next = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day);
    next.setHours(hour, minute, 0, 0);
    onChange(next.toISOString());
    setCalendarOpen(false);
  };

  const prevMonth = () => setCalendarMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1));
  const nextMonth = () => setCalendarMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1));

  const displayDate = dateStr
    ? datumText(new Date(dateStr + "T12:00:00"), { day: "numeric", month: "short", year: "numeric" })
    : tr("Vyberte datum");

  return (
    <div ref={containerRef} style={{ display: "flex", flexDirection: "column", gap: 10, ...style }}>
      <style>{`[data-dt-cal] button:hover:not([data-selected]) { background: var(--panel-2) !important; }`}</style>
      <div style={{ display: "flex", gap: 8, alignItems: "stretch", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px", minWidth: 0, position: "relative" }}>
          <button
            ref={dateBtnRef}
            type="button"
            onClick={() => !disabled && setCalendarOpen((o) => !o)}
            disabled={disabled}
            style={{
              ...dateInputStyle,
              cursor: disabled ? "not-allowed" : "pointer",
              textAlign: "left",
              appearance: "none",
            }}
            title={tr("Datum")}
            aria-label={popisek ? `${popisek}: ${displayDate}` : undefined}
          >
            {displayDate}
          </button>
          {calendarOpen && createPortal(
            <div
              ref={popupRef}
              data-dt-cal
              style={{
                position: "fixed",
                top: popupPos.openUp ? undefined : popupPos.top,
                bottom: popupPos.openUp ? window.innerHeight - popupPos.top : undefined,
                left: popupPos.left,
                zIndex: 1400,
                minWidth: 260,
                padding: 12,
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: 12,
                boxShadow: "0 8px 24px rgba(0,0,0,0.15)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <button type="button" onClick={prevMonth} aria-label={tr("Předchozí měsíc")} style={calNavBtn}>‹</button>
                <span style={{ fontWeight: 700, fontSize: 14, color: "var(--text)" }}>
                  {nazevMesice(calendarMonth.getMonth())} {calendarMonth.getFullYear()}
                </span>
                <button type="button" onClick={nextMonth} aria-label={tr("Další měsíc")} style={calNavBtn}>›</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
                {Array.from({ length: 7 }, (_, i) => (
                  <div key={`d-${i}`} style={{ textAlign: "center", fontSize: 11, fontWeight: 600, color: "var(--muted)", padding: "4px 0" }}>{denZkratka(i)}</div>
                ))}
                {days.map((day, i) => {
                  if (day === null) return <div key={`e-${i}`} />;
                  const den = `${calendarMonth.getFullYear()}-${String(calendarMonth.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const vybrany = dateStr === den;
                  // Dnešek orámovaný, ať je vidět, od kdy termín počítat (vybraný den má přednost).
                  const dnesni = den === dnesStr;
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => pickDay(day)}
                      data-selected={vybrany ? "" : undefined}
                      aria-current={dnesni ? "date" : undefined}
                      title={dnesni ? tr("Dnes") : undefined}
                      style={{
                        ...calDayBtn,
                        ...(dnesni && !vybrany ? { boxShadow: "inset 0 0 0 2px var(--accent)", color: "var(--accent-pismo, var(--accent))", fontWeight: 800 } : {}),
                        ...(vybrany ? { background: "var(--accent)", color: "var(--accent-fg)", fontWeight: 700 } : {}),
                      }}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, flex: "0 0 auto" }}>
          <input
            type="number"
            min={0}
            max={23}
            value={dateStr ? hour : ""}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (dateStr) setTime(isNaN(v) ? 0 : Math.min(23, Math.max(0, v)), minute);
            }}
            disabled={disabled || !dateStr}
            placeholder="h"
            style={timeCellStyle}
            title={tr("Hodiny")}
          />
          <span style={{ color: "var(--muted)", fontWeight: 700, fontSize: 14 }}>:</span>
          <input
            type="number"
            min={0}
            max={59}
            step={5}
            value={dateStr ? String(minute).padStart(2, "0") : ""}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (dateStr) setTime(hour, isNaN(v) ? 0 : Math.min(59, Math.max(0, v)));
            }}
            disabled={disabled || !dateStr}
            placeholder="m"
            style={timeCellStyle}
            title={tr("Minuty")}
          />
        </div>
      </div>
      {(showPresets || !!value) && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {showPresets && (
            <>
              <button type="button" onClick={presetToday} disabled={disabled} style={presetBtnStyle}>
                {tr("Dnes 17:00")}
              </button>
              <button type="button" onClick={presetTomorrow} disabled={disabled} style={presetBtnStyle}>
                {tr("Zítra 12:00")}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={clear}
            disabled={disabled || !value}
            style={{
              ...presetBtnStyle,
              cursor: value ? "pointer" : "not-allowed",
              opacity: value ? 1 : 0.6,
            }}
          >
            {tr("Smazat", undefined, "datum")}
          </button>
        </div>
      )}
    </div>
  );
}
