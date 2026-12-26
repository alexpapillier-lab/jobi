/**
 * Výsledek přijetí pozvánky z odkazu v e-mailu.
 *
 * Dřív o něm informoval jen toast „Pozvánka přijata“ (nebo technická
 * chyba), a kdo už měl účet s jiným servisem, nedostal nic – pozvánka se
 * potichu zahodila. Teď vidí, kam se přidal a s jakou rolí, nebo proč to
 * nešlo a co s tím: jiný účet → odhlásit a přihlásit se správným e-mailem,
 * propadlá pozvánka → požádat o novou.
 */
import { createPortal } from "react-dom";
import { Button } from "./ui";
import { nazevRolePozvanky } from "../lib/pozvanky";
import { tr } from "../i18n/preklad";

export type StavPrijeti =
  | { faze: "prijimam" }
  | { faze: "ok"; servis: string; role: string | null; uzClen: boolean }
  | { faze: "chyba"; text: string; kod: string | null };

const OBAL: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 10050,
  background: "rgba(0,0,0,0.45)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
};

const KARTA: React.CSSProperties = {
  width: "100%",
  maxWidth: 420,
  background: "var(--panel, #fff)",
  color: "var(--text, #101820)",
  border: "1px solid var(--border, #E1E7EC)",
  borderRadius: 18,
  padding: 28,
  boxShadow: "0 25px 60px rgba(0,0,0,0.22)",
  textAlign: "center",
  fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
};

function Ikona({ ok }: { ok: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{
        width: 56,
        height: 56,
        margin: "0 auto 16px",
        borderRadius: "50%",
        display: "grid",
        placeItems: "center",
        background: ok ? "var(--success-soft, rgba(34,197,94,0.14))" : "var(--danger-soft, rgba(239,68,68,0.14))",
        color: ok ? "var(--success-text, #15803d)" : "var(--danger-text, #b91c1c)",
      }}
    >
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {ok ? <path d="M20 6L9 17l-5-5" /> : <><path d="M12 8v5" /><path d="M12 16.5v.5" /><circle cx="12" cy="12" r="9" /></>}
      </svg>
    </div>
  );
}

export function PrijetiPozvanky({
  stav,
  onZavrit,
  onOdhlasit,
}: {
  stav: StavPrijeti | null;
  onZavrit: () => void;
  /** Pro pozvánku na jiný e-mail: odhlásit, ať se jde přihlásit správně. */
  onOdhlasit: () => void;
}) {
  if (!stav || stav.faze === "prijimam" || typeof document === "undefined") return null;

  const obsah =
    stav.faze === "ok" ? (
      <>
        <Ikona ok />
        <h2 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 800 }}>
          {stav.uzClen ? tr("Do servisu už patříte") : stav.servis ? tr("Vítejte v týmu {servis}", { servis: stav.servis }) : tr("Vítejte v týmu")}
        </h2>
        <p style={{ margin: "0 0 20px", fontSize: 14, lineHeight: 1.55, color: "var(--muted, #5B6872)" }}>
          {stav.uzClen
            ? tr("Servis {servis} máte v přepínači servisů. Pozvánka byla jen připomínka.", { servis: stav.servis || "" })
            : stav.role
              ? tr("Pozvánka je přijatá – jste tu jako {role}. Servis je otevřený a najdete ho i v přepínači servisů vlevo nahoře.", { role: nazevRolePozvanky(stav.role).toLowerCase() })
              : tr("Pozvánka je přijatá. Servis je otevřený a najdete ho i v přepínači servisů vlevo nahoře.")}
        </p>
        <Button variant="primary" size="lg" onClick={onZavrit} autoFocus>{tr("Začít pracovat")}</Button>
      </>
    ) : (
      <>
        <Ikona ok={false} />
        <h2 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 800 }}>
          {stav.kod === "email_mismatch" ? tr("Pozvánka je pro jiný účet") : tr("Pozvánku nejde přijmout")}
        </h2>
        <p style={{ margin: "0 0 20px", fontSize: 14, lineHeight: 1.55, color: "var(--muted, #5B6872)" }}>{stav.text}</p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
          {stav.kod === "email_mismatch" ? (
            <>
              <Button variant="ghost" onClick={onZavrit}>{tr("Zavřít")}</Button>
              <Button variant="primary" onClick={onOdhlasit} autoFocus>{tr("Odhlásit se")}</Button>
            </>
          ) : (
            <Button variant="primary" onClick={onZavrit} autoFocus>{tr("Rozumím")}</Button>
          )}
        </div>
      </>
    );

  return createPortal(
    <div style={OBAL} role="dialog" aria-modal="true" aria-label={tr("Pozvánka do servisu")} data-prijeti-pozvanky={stav.faze}>
      <div style={KARTA}>{obsah}</div>
    </div>,
    document.body,
  );
}

/** Obrazovka „Přidávám vás do servisu…“ – místo „Založte si servis“, dokud se pozvánka vyřizuje. */
export function PrijimamPozvanku() {
  return (
    <div style={{ position: "fixed", inset: 0, display: "grid", placeItems: "center", background: "var(--bg, #F5F7F9)", color: "var(--muted, #5B6872)", fontFamily: "system-ui, -apple-system, sans-serif", fontSize: 15 }}>
      {tr("Přidávám vás do servisu z pozvánky…")}
    </div>
  );
}
