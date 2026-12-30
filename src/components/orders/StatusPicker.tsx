import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { MenuItem } from "../ui";
import { createPortal } from "react-dom";
import { type StatusMeta } from "../../state/StatusesStore";
import { CheckIcon, ChatIcon, PrintIcon } from "../icons";
import { tr } from "../../i18n/preklad";

type StatusPickerProps = {
  value: string;
  statuses: StatusMeta[];
  getByKey: (k: string) => StatusMeta | undefined;
  onChange: (k: string) => void;
  size?: "sm" | "md";
  /**
   * Co se při přepnutí na daný stav stane automaticky (klíč stavu → popisky,
   * např. „Vytiskne se záruční list“, „Odešle se SMS zákazníkovi“).
   * U takových stavů se v nabídce ukáže malá ikona a po najetí i popisky.
   */
  actionsByStatus?: Record<string, string[]>;
};

export function StatusPicker({ value, statuses, getByKey, onChange, size = "md", actionsByStatus }: StatusPickerProps) {
  const [open, setOpen] = useState(false);
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const current = getByKey(value);

  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  }>({
    top: 0,
    left: 0,
    width: 320,
    maxHeight: 420,
    openUp: false,
  });

  const padY = size === "sm" ? 8 : 10;
  const padX = size === "sm" ? 10 : 12;
  const fontSize = size === "sm" ? 12 : 13;

  const recompute = () => {
    const btn = btnRef.current;
    if (!btn) return;

    const r = btn.getBoundingClientRect();

    const margin = 10;
    const gap = 8;
    /* Pevných 320 px se na iPhonu SE (displej 320 px) nevešlo ani s odsazením
       – nabídka končila za okrajem obrazovky. */
    const w = Math.min(320, window.innerWidth - margin * 2);

    let left = r.right - w;
    left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));

    const spaceBelow = window.innerHeight - r.bottom - margin;
    const spaceAbove = r.top - margin;

    const wantHeight = 420;
    const openUp = spaceBelow < Math.min(220, wantHeight) && spaceAbove > spaceBelow;

    const maxHeight = Math.max(160, Math.min(wantHeight, openUp ? spaceAbove - gap : spaceBelow - gap));

    const top = openUp ? Math.max(margin, r.top - gap - maxHeight) : r.bottom + gap;

    setPos({ top, left, width: w, maxHeight, openUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    recompute();

  }, [open, value, size]);

  useEffect(() => {
    if (!open) {
      setHoverKey(null);
      return;
    }

    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      const wrap = wrapRef.current;
      const menu = menuRef.current;

      if (wrap?.contains(t)) return;
      if (menu?.contains(t)) return;

      setOpen(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    const onScroll = () => recompute();
    const onResize = () => recompute();

    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };

  }, [open]);

  const actionsFor = (key: string): string[] => actionsByStatus?.[key] ?? [];

  const menu = open ? (
    <div
      ref={menuRef}
      role="listbox"
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.top,
        width: pos.width,
        borderRadius: 14,
        border: "1px solid var(--border)",
        background: "var(--panel)",
        boxShadow: "0 25px 60px rgba(0,0,0,0.22)",
        padding: 6,
        zIndex: 10000,
        maxHeight: pos.maxHeight,
        overflowY: "auto",
      }}
    >
      {statuses.map((s) => {
        const active = s.key === value;
        const actions = actionsFor(s.key);
        const hasPrint = actions.some((a) => !/sms/i.test(a));
        const hasSms = actions.some((a) => /sms/i.test(a));
        const showActions = hoverKey === s.key && actions.length > 0;

        return (
          <MenuItem
            layout="row"
            key={s.key}
            onClick={() => {
              onChange(s.key);
              setOpen(false);
            }}
            onMouseEnter={() => setHoverKey(s.key)}
            onFocus={() => setHoverKey(s.key)}
            title={actions.length > 0 ? actions.join(" · ") : undefined}
          >
            <span
              style={{
                width: 4,
                height: 26,
                borderRadius: 999,
                background: s.bg ?? "rgba(0,0,0,0.12)",
                boxShadow: s.bg ? `0 0 8px ${s.bg}40` : "none",
              }}
            />
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: 999,
                background: s.bg ?? "rgba(0,0,0,0.12)",
                boxShadow: s.bg ? `0 2px 8px ${s.bg}30` : "none",
                border: `1px solid ${s.bg ? `${s.bg}60` : "transparent"}`,
              }}
            />

            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: 950, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {s.label}
              </div>
              {showActions && (
                <div style={{ fontSize: 11, fontWeight: 500, color: "var(--muted)", marginTop: 2, whiteSpace: "normal", lineHeight: 1.3 }}>
                  {actions.join(" · ")}
                </div>
              )}
            </div>

            {(hasPrint || hasSms) && (
              <span style={{ display: "inline-flex", gap: 4, color: "var(--muted)", flex: "0 0 auto" }} aria-hidden="true">
                {hasPrint && <PrintIcon size={13} />}
                {hasSms && <ChatIcon size={13} />}
              </span>
            )}

            {active && <CheckIcon size={14} />}
          </MenuItem>
        );
      })}
    </div>
  ) : null;

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        ref={btnRef}
        type="button"
        className="zk-stav-volba"
        data-velikost={size}
        onClick={() => setOpen((v) => !v)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 10,
          padding: `${padY}px ${padX}px`,
          borderRadius: 12,
          border: "1px solid var(--border)",
          // Pod panelem je podklad stránky: v barevných motivech je panel průsvitný
          // a barva řádku by prosvítala pod písmem.
          background: "linear-gradient(var(--panel), var(--panel)), var(--bg)",
          color: "var(--text)",
          fontWeight: 900,
          fontSize,
          cursor: "pointer",
          boxShadow: "0 10px 25px rgba(0,0,0,0.06)",
          transition: "transform 120ms ease, box-shadow 160ms ease",
          userSelect: "none",
          whiteSpace: "nowrap",
          /* V seznamu má každá zakázka výběr stejně široký – dřív se šířka
             řídila délkou názvu stavu a sloupec s cenami a tiskem skákal. */
          width: size === "sm" ? 156 : undefined,
          boxSizing: "border-box",
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.transform = "translateY(-1px)";
          e.currentTarget.style.boxShadow = "0 16px 34px rgba(0,0,0,0.10)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.transform = "translateY(0)";
          e.currentTarget.style.boxShadow = "0 10px 25px rgba(0,0,0,0.06)";
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={tr("Změnit stav")}
      >
        <span
          className="zk-stav-volba__tecka"
          style={{
            width: 12,
            height: 12,
            borderRadius: 999,
            background: current?.bg ?? "rgba(0,0,0,0.15)",
            boxShadow: current?.bg
              ? `0 0 0 2px ${current.bg}40, 0 2px 8px ${current.bg}30`
              : "0 0 0 3px rgba(0,0,0,0.06)",
            flex: "0 0 auto",
            border: `1px solid ${current?.bg ? `${current.bg}60` : "transparent"}`,
          }}
        />
        <span style={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", flex: size === "sm" ? 1 : undefined, minWidth: 0, textAlign: "left" }}>{current?.label ?? tr("Status")}</span>
        <span style={{ opacity: 0.65, fontWeight: 900, marginLeft: size === "sm" ? "auto" : 2 }}>▾</span>
      </button>

      {open ? createPortal(menu, document.body) : null}
    </div>
  );
}
