import type { CSSProperties } from "react";

export const border = "1px solid var(--border)";
export const dlazdice: CSSProperties = { flex: "1 1 200px", padding: 14, borderRadius: 14, border, background: "var(--panel)", minWidth: 0 };
export const popisek: CSSProperties = { fontSize: 12, color: "var(--muted)" };
export const velke: CSSProperties = { fontSize: 22, fontWeight: 900, color: "var(--text)", whiteSpace: "nowrap" };
export const th: CSSProperties = { padding: "8px 10px", borderBottom: border, fontWeight: 600, whiteSpace: "nowrap", textAlign: "left", color: "var(--muted)", fontSize: 12 };
export const td: CSSProperties = { padding: "8px 10px", borderBottom: border, fontSize: 13, whiteSpace: "nowrap" };
export const pole: CSSProperties = { padding: "8px 10px", borderRadius: 10, border, background: "var(--panel)", color: "var(--text)", fontSize: 13, fontFamily: "inherit" };
export const odkaz: CSSProperties = { background: "transparent", border: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: 12 };
export const tabulka: CSSProperties = { overflowX: "auto", border, borderRadius: 12, background: "var(--panel)" };
export const upozorneni: CSSProperties = { padding: "6px 8px", borderRadius: 8, background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.45)", lineHeight: 1.45 };
