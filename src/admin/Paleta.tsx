import { useEffect, useMemo, useRef, useState } from "react";
import { bezDiakritiky, odpovidaHledani, type SouhrnServisu } from "./prehled";
import { CASTI, NAZEV_SEKCE, SEKCE, sestavHash, type Cesta } from "./smerovani";
import { NAZEV_OBCHODU } from "./prehled";
import { usePolozkyCrm } from "./crm/paleta";
import { useZapisPlatby } from "./finance/kontext";

/** `akce` místo přechodu (např. otevře zápis platby nad aktuální obrazovkou). */
type Polozka = { klic: string; nazev: string; druh: string; cil: Cesta; akce?: () => void };

/** Rychlý skok (⌘K / Ctrl+K): servisy a obrazovky adminu, ovládání klávesnicí. */
export function Paleta({ servisy, onZavrit }: { servisy: SouhrnServisu[]; onZavrit: () => void }) {
  const [dotaz, setDotaz] = useState("");
  const [vyber, setVyber] = useState(0);
  const seznamRef = useRef<HTMLDivElement>(null);
  const crm = usePolozkyCrm(dotaz, servisy);
  const { otevri: zapisPlatbu } = useZapisPlatby();

  const polozky = useMemo<Polozka[]>(() => {
    const obrazovky: Polozka[] = SEKCE.flatMap((s): Polozka[] => CASTI[s].length === 0
      ? [{ klic: s, nazev: NAZEV_SEKCE[s], druh: "Obrazovka", cil: { sekce: s } }]
      : CASTI[s].map((c) => ({ klic: `${s}/${c.id}`, nazev: `${NAZEV_SEKCE[s]} › ${c.nazev}`, druh: "Obrazovka", cil: { sekce: s, cast: c.id } })));
    obrazovky.push({ klic: "novy", nazev: "Založit nový servis", druh: "Akce", cil: { sekce: "servisy", servis: "novy" } });
    const d = bezDiakritiky(dotaz);
    const nalezeneServisy: Polozka[] = servisy
      .filter((s) => odpovidaHledani(s, dotaz))
      .slice(0, d ? 12 : 6)
      .map((s) => ({ klic: s.id, nazev: s.nazev, druh: NAZEV_OBCHODU[s.obchod], cil: { sekce: "servisy", servis: s.id } }));
    // Rychlé akce nad nejlépe odpovídajícím servisem: hledání + Enter → rovnou úkon,
    // bez přechodu na detail (proud I, bod 29).
    const prvni = d ? servisy.find((s) => odpovidaHledani(s, dotaz)) : undefined;
    const rychle: Polozka[] = prvni ? [
      { klic: `platba:${prvni.id}`, nazev: `Zapsat platbu – ${prvni.nazev}`, druh: "Akce", cil: { sekce: "servisy", servis: prvni.id }, akce: () => zapisPlatbu({ serviceId: prvni.id }) },
      { klic: `ukol:${prvni.id}`, nazev: `Nový úkol – ${prvni.nazev}`, druh: "Akce", cil: { sekce: "obchod", cast: "ukoly", parametry: { novy: "1", s: prvni.id } } },
      { klic: `predplatne:${prvni.id}`, nazev: `Upravit předplatné – ${prvni.nazev}`, druh: "Akce", cil: { sekce: "servisy", servis: prvni.id, zalozka: "moduly", parametry: { dialog: "predplatne" } } },
    ] : [];
    return [...(d ? [] : crm.pred), ...nalezeneServisy.slice(0, 1), ...rychle, ...nalezeneServisy.slice(1), ...(d ? crm.pred : []), ...obrazovky.filter((o) => !d || bezDiakritiky(o.nazev).includes(d)), ...crm.po];
  }, [dotaz, servisy, crm, zapisPlatbu]);

  useEffect(() => {
    seznamRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [vyber]);

  const otevri = (p: Polozka | undefined) => {
    if (!p) return;
    if (p.akce) p.akce();
    else window.location.hash = sestavHash(p.cil);
    onZavrit();
  };

  return (
    <div className="ow-paleta-pozadi" onMouseDown={(e) => { if (e.target === e.currentTarget) onZavrit(); }}>
      <div className="ow-paleta" role="dialog" aria-modal="true" aria-label="Rychlý skok">
        <input
          autoFocus
          value={dotaz}
          onChange={(e) => { setDotaz(e.target.value); setVyber(0); }}
          placeholder="Servis, zájemce, úkol, faktura nebo obrazovka…"
          aria-label="Hledat servis nebo obrazovku"
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onZavrit(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setVyber((v) => Math.min(v + 1, polozky.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setVyber((v) => Math.max(v - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); otevri(polozky[vyber]); }
          }}
        />
        <div className="ow-paleta-seznam" role="listbox" ref={seznamRef}>
          {polozky.length === 0 && <div className="ow-paleta-nic">Nic takového tu není.</div>}
          {polozky.map((p, i) => (
            <button key={p.klic} type="button" role="option" aria-selected={i === vyber} className="ow-paleta-polozka" onMouseEnter={() => setVyber(i)} onClick={() => otevri(p)}>
              <span>{p.nazev}</span>
              <small>{p.druh}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
