/**
 * Společný vzhled obrazovek před vstupem do aplikace: přihlášení, registrace
 * a založení prvního servisu. Barvy jsou barvy webu appjobi.com
 * (web/kalibr-v3.css), ne motiv aplikace – člověk sem přichází z webu a motiv
 * si ještě nevybral. Proto jsou tu pevné hodnoty a ne proměnné motivu.
 */
import type { CSSProperties } from "react";

export const B = {
  ink: "#101820",
  text2: "#34414B",
  text3: "#5B6872",
  brand: "#2EC8FF",
  brandHover: "#62D8FF",
  /** Text a obrysy na světlém pozadí; samotná --c-brand má na bílé jen 1,9 : 1. */
  accentText: "#00698F",
  soft: "#EAF8FF",
  surface: "#F5F7F9",
  line: "#E1E7EC",
  focusRing: "0 0 0 3px rgba(46, 200, 255, 0.3)",
};

export const PISMO = "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";

/**
 * Obal přes celé okno. Karta se v něm středí okrajem `margin: auto`, ne
 * `align-items: center`: obsah vyšší než okno tak začíná nahoře a obal se
 * posouvá, místo aby karta přetekla nahoru i dolů a hlavička nešla dojet.
 */
export const OBAL: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  background: `
    radial-gradient(900px 520px at 10% -8%, #D9F3FF 0%, transparent 62%),
    radial-gradient(760px 520px at 100% 100%, ${B.soft} 0%, transparent 60%),
    ${B.surface}
  `,
  display: "flex",
  padding: 24,
  overflowY: "auto",
  WebkitOverflowScrolling: "touch",
};

export const KARTA: CSSProperties = {
  width: "100%",
  maxWidth: 440,
  margin: "auto",
  background: "#ffffff",
  borderRadius: 20,
  padding: "clamp(28px, 6vw, 44px) clamp(20px, 6vw, 40px)",
  boxShadow: "0 1px 2px rgba(16, 24, 32, 0.04), 0 16px 48px rgba(16, 24, 32, 0.08)",
  border: `1px solid ${B.line}`,
  position: "relative",
  zIndex: 1,
};

export const POLE: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "16px 18px",
  borderRadius: 12,
  border: "1px solid #e2e8f0",
  background: "#ffffff",
  color: "#1e293b",
  fontSize: 15,
  fontFamily: PISMO,
  outline: "none",
  boxShadow: "none",
  transition: "border-color 0.2s ease, box-shadow 0.2s ease",
};

export const HLAVNI_TLACITKO: CSSProperties = {
  width: "100%",
  padding: "18px",
  borderRadius: 12,
  border: "none",
  background: B.brand,
  color: B.ink,
  fontSize: 16,
  fontWeight: 700,
  fontFamily: PISMO,
  cursor: "pointer",
  boxShadow: "0 1px 2px rgba(16, 24, 32, 0.12)",
};

/** Zvýraznění pole při zaměření – pole má styl přímo na prvku, `:focus` v něm napsat nejde. */
export const priZamereni = {
  onFocus: (e: { currentTarget: HTMLElement }) => {
    e.currentTarget.style.borderColor = B.accentText;
    e.currentTarget.style.boxShadow = B.focusRing;
  },
  onBlur: (e: { currentTarget: HTMLElement }) => {
    e.currentTarget.style.borderColor = "#e2e8f0";
    e.currentTarget.style.boxShadow = "none";
  },
};
