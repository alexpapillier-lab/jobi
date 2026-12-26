import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filtrujPrikazy, MIN_DOTAZ_ZAZNAMU, prikazyZeZaznamu, type Prikaz } from "../lib/paletaPrikazu";
import { tr, trD } from "../i18n/preklad";

/** Tlačítko v liště paletu otevírá touhle událostí – stav drží paleta sama. */
export const UDALOST_OTEVRIT_PALETU = "jobsheet:otevrit-paletu";

/**
 * Hledání a rychlý skok (⌘K / Ctrl+K). V obou vzhledech; styly má ve
 * společném styles/theme.css.
 */
export function PaletaPrikazu({ prikazy, serviceId, onVyber }: { prikazy: Prikaz[]; serviceId: string | null; onVyber: (klic: string, dotaz: string) => void }) {
  const [otevreno, setOtevreno] = useState(false);
  const [dotaz, setDotaz] = useState("");
  const [vyber, setVyber] = useState(0);
  const seznamRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const otevri = () => { setDotaz(""); setVyber(0); setOtevreno(true); };
    const naKlavesu = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setOtevreno((o) => { if (!o) { setDotaz(""); setVyber(0); } return !o; });
      }
    };
    window.addEventListener("keydown", naKlavesu, true);
    window.addEventListener(UDALOST_OTEVRIT_PALETU, otevri);
    return () => {
      window.removeEventListener("keydown", naKlavesu, true);
      window.removeEventListener(UDALOST_OTEVRIT_PALETU, otevri);
    };
  }, []);

  /* Konkrétní zakázky a zákazníci z databáze. Platí jen pro dotaz a servis,
     na které odpovídají – pozdní odpověď na starší text se nezobrazí. */
  const hledany = dotaz.trim();
  const [zaznamy, setZaznamy] = useState<{ dotaz: string; servis: string; polozky: Prikaz[] } | null>(null);
  /** Dotaz, který kvůli výpadku nedostal odpověď. */
  const [nehledano, setNehledano] = useState<string | null>(null);
  useEffect(() => {
    setNehledano(null);
    if (!otevreno || !serviceId || hledany.length < MIN_DOTAZ_ZAZNAMU) return;
    let zruseno = false;
    const t = window.setTimeout(() => {
      void Promise.all([
        import("../lib/chat").then((m) => m.napovezZminky(serviceId, hledany)),
        import("../lib/hledaniZaznamu").then((m) => m.najdiReklamace(serviceId, hledany)),
      ])
        .then((z) => z.flat())
        .then((z) => { if (!zruseno) setZaznamy({ dotaz: hledany, servis: serviceId, polozky: prikazyZeZaznamu(z) }); })
        // Bez spojení zůstává hledání v seznamu zakázek; prázdný výsledek ale neznamená „není tu“.
        .catch(() => { if (!zruseno) setNehledano(hledany); });
    }, 250);
    return () => { zruseno = true; window.clearTimeout(t); };
  }, [otevreno, serviceId, hledany]);

  const nalezene = useMemo(
    () => [...filtrujPrikazy(prikazy, dotaz), ...(zaznamy && zaznamy.dotaz === hledany && zaznamy.servis === serviceId ? zaznamy.polozky : [])],
    [prikazy, dotaz, zaznamy, hledany, serviceId],
  );

  useEffect(() => {
    seznamRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [vyber, otevreno]);

  if (!otevreno) return null;

  const potvrd = (p: Prikaz | undefined) => {
    if (!p) return;
    setOtevreno(false);
    onVyber(p.klic, dotaz.trim());
  };

  return createPortal(
    <div className="app-paleta-pozadi" onMouseDown={(e) => { if (e.target === e.currentTarget) setOtevreno(false); }}>
      <div className="app-paleta" role="dialog" aria-modal="true" aria-label={tr("Hledat nebo skočit")}>
        <input
          autoFocus
          className="app-paleta__pole"
          value={dotaz}
          onChange={(e) => { setDotaz(e.target.value); setVyber(0); }}
          placeholder={tr("Stránka, akce nebo číslo zakázky, jméno, zařízení…")}
          aria-label={tr("Hledat nebo skočit")}
          role="combobox"
          aria-expanded="true"
          aria-controls="app-paleta-seznam"
          aria-activedescendant={nalezene[vyber] ? `app-paleta-${nalezene[vyber].klic}` : undefined}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setVyber((v) => Math.min(v + 1, nalezene.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setVyber((v) => Math.max(v - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); potvrd(nalezene[vyber]); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOtevreno(false); }
          }}
        />
        <div className="app-paleta__seznam" id="app-paleta-seznam" role="listbox" ref={seznamRef}>
          {nalezene.map((p, i) => (
            <div
              key={p.klic}
              id={`app-paleta-${p.klic}`}
              role="option"
              aria-selected={i === vyber}
              className="app-paleta__polozka"
              onMouseEnter={() => setVyber(i)}
              onMouseDown={(e) => { e.preventDefault(); potvrd(p); }}
            >
              <span className="app-paleta__nazev">{p.nazev}{p.detail && <span className="app-paleta__detail"> · {p.detail}</span>}</span>
              {p.zkratka && <kbd className="app-paleta__zkratka">{p.zkratka}</kbd>}
              <span className="app-paleta__druh">{trD(p.druh)}</span>
            </div>
          ))}
        </div>
        {nehledano !== null && nehledano === hledany && (
          <div role="status" style={{ padding: "8px 14px", fontSize: 13, color: "var(--warning-text)" }}>
            {tr("Zakázky a zákazníky se teď nepodařilo prohledat. Zkontrolujte připojení a zkuste to znovu.")}
          </div>
        )}
        <div className="app-paleta__napoveda">{tr("↑↓ výběr · Enter otevřít · Esc zavřít")}</div>
      </div>
    </div>,
    document.body
  );
}
