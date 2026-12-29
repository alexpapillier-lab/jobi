import { useEffect, useRef, useState } from "react";
import { BoltIcon } from "./icons";
import { loadRules } from "../lib/automations";
import { NAZVY_ZDROJU, nactiPromenne, dosaditDoOdpovedi, nahledSablony, rychleOdpovediZPravidel, type RychlaOdpoved, type ZdrojOdpovedi } from "../lib/rychleOdpovedi";
import { reportError } from "../lib/reportError";
import { tr, trD } from "../i18n/preklad";

/**
 * Tlačítko „Rychlé odpovědi“ u pole zprávy v SMS chatu (stránka SMS chaty
 * i vlákno v detailu zakázky). Výběr text jen vloží do pole – neodesílá.
 *
 * Odpovědi se spravují v Nastavení → Komunikace se zákazníkem → Automatizace (karta
 * Rychlé odpovědi v SMS chatu); nabídka ukazuje i texty automatických SMS.
 */
export function SmsRychleOdpovedi({
  serviceId,
  ticketId,
  disabled,
  onVlozit,
}: {
  serviceId: string;
  ticketId: string | null;
  disabled?: boolean;
  /** Hotový text (proměnné dosazené) a místa, která doplnit nešlo. */
  onVlozit: (text: string, chybi: string[]) => void;
}) {
  const [otevreno, setOtevreno] = useState(false);
  const [nacitam, setNacitam] = useState(false);
  const [vkladam, setVkladam] = useState<string | null>(null);
  const [odpovedi, setOdpovedi] = useState<RychlaOdpoved[] | null>(null);
  const obal = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!otevreno) return;
    let zruseno = false;
    setNacitam(true);
    void loadRules(serviceId).then((pravidla) => {
      if (zruseno) return;
      setOdpovedi(rychleOdpovediZPravidel(pravidla));
      setNacitam(false);
    });
    const mimo = (e: MouseEvent) => {
      if (obal.current && !obal.current.contains(e.target as Node)) setOtevreno(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOtevreno(false); };
    document.addEventListener("mousedown", mimo);
    document.addEventListener("keydown", esc);
    return () => {
      zruseno = true;
      document.removeEventListener("mousedown", mimo);
      document.removeEventListener("keydown", esc);
    };
  }, [otevreno, serviceId]);

  const vyber = async (o: RychlaOdpoved) => {
    setVkladam(o.id);
    try {
      const promenne = await nactiPromenne({ serviceId, ticketId, sablona: o.text });
      const { text, chybi } = dosaditDoOdpovedi(o.text, promenne);
      onVlozit(text, chybi);
      setOtevreno(false);
    } catch (error) {
      reportError({ code: "sms.rychla_odpoved_failed", error, userMessage: tr("Rychlou odpověď se nepodařilo připravit"), source: "SmsRychleOdpovedi", serviceId });
    } finally {
      setVkladam(null);
    }
  };

  const otevritNastaveni = () => {
    setOtevreno(false);
    window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "communication_automations" } }));
  };

  const skupiny: ZdrojOdpovedi[] = ["rucni", "automatizace", "recenze"];

  return (
    <div ref={obal} style={{ position: "relative", flexShrink: 0 }}>
      <button
        type="button"
        className="zpr-nastroj"
        data-tour="sms-rychle-odpovedi"
        data-testid="sms-rychle-odpovedi"
        disabled={disabled}
        onClick={() => setOtevreno((o) => !o)}
        aria-label={tr("Rychlé odpovědi")}
        aria-expanded={otevreno}
        aria-haspopup="menu"
        title={tr("Rychlé odpovědi – vloží hotový text, neodešle ho")}
        style={{
          width: 40,
          height: 40,
          borderRadius: "50%",
          border: "1px solid var(--border)",
          background: otevreno ? "var(--panel)" : "var(--panel-2)",
          color: "var(--accent-pismo, var(--accent))",
          cursor: disabled ? "not-allowed" : "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <BoltIcon size={18} />
      </button>
      {otevreno && (
        <div
          role="menu"
          aria-label={tr("Rychlé odpovědi")}
          data-testid="sms-rychle-odpovedi-nabidka"
          style={{
            position: "absolute",
            left: 0,
            bottom: "calc(100% + 8px)",
            width: "min(360px, calc(100vw - 72px))",
            maxHeight: 360,
            overflowY: "auto",
            background: "var(--panel)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            boxShadow: "var(--shadow)",
            zIndex: 60,
            padding: 6,
          }}
        >
          <div style={{ padding: "6px 8px", fontSize: 12, color: "var(--muted)" }}>
            {tr("Vybraný text se vloží do pole zprávy. Před odesláním ho můžete upravit.")}
          </div>
          {nacitam && !odpovedi ? (
            <div style={{ padding: 12, fontSize: 13, color: "var(--muted)" }}>{tr("Načítám…")}</div>
          ) : !odpovedi || odpovedi.length === 0 ? (
            <div style={{ padding: 12, fontSize: 13, color: "var(--text)" }}>
              {tr("Zatím nemáte žádné rychlé odpovědi.")}
            </div>
          ) : (
            skupiny.map((z) => {
              const polozky = odpovedi.filter((o) => o.zdroj === z);
              if (polozky.length === 0) return null;
              return (
                <div key={z} style={{ marginTop: 4 }}>
                  <div style={{ padding: "6px 8px 2px", fontSize: 11, fontWeight: 800, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4 }}>{trD(NAZVY_ZDROJU[z])}</div>
                  {polozky.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="menuitem"
                      disabled={vkladam !== null}
                      onClick={() => void vyber(o)}
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        padding: "8px 10px",
                        border: "none",
                        borderRadius: 8,
                        background: vkladam === o.id ? "var(--panel-2)" : "transparent",
                        color: "var(--text)",
                        cursor: vkladam ? "wait" : "pointer",
                        fontFamily: "inherit",
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = "var(--panel-2)"; }}
                      onMouseLeave={(e) => { if (vkladam !== o.id) e.currentTarget.style.background = "transparent"; }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{o.nazev}</div>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{nahledSablony(o.text)}</div>
                    </button>
                  ))}
                </div>
              );
            })
          )}
          <div style={{ borderTop: "1px solid var(--border)", marginTop: 6, padding: "6px 8px 2px" }}>
            <button
              type="button"
              onClick={otevritNastaveni}
              style={{ border: "none", background: "none", padding: 0, color: "var(--accent-pismo, var(--accent))", fontSize: 12, cursor: "pointer", textDecoration: "underline", fontFamily: "inherit" }}
            >
              {tr("Upravit rychlé odpovědi (Nastavení → Automatizace)")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
