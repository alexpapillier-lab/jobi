import { useEffect, useMemo, useRef, useState } from "react";
import { bezDiakritiky, odpovidaHledani, type SouhrnServisu } from "./prehled";
import { NAZEV_SEKCE, SEKCE, ZALOZKY, sestavHash, type Cesta } from "./smerovani";

type Polozka = { klic: string; nazev: string; druh: string; cil: Cesta };

/** Rychlý skok (⌘K / Ctrl+K): servisy a obrazovky adminu, ovládání klávesnicí. */
export function Paleta({ servisy, onZavrit }: { servisy: SouhrnServisu[]; onZavrit: () => void }) {
  const [dotaz, setDotaz] = useState("");
  const [vyber, setVyber] = useState(0);
  const seznamRef = useRef<HTMLDivElement>(null);

  const polozky = useMemo<Polozka[]>(() => {
    const obrazovky: Polozka[] = SEKCE.flatMap((s) => {
      const hlavni: Polozka = { klic: s, nazev: NAZEV_SEKCE[s], druh: "Obrazovka", cil: { sekce: s } };
      if (s === "servisy") return [hlavni];
      return [hlavni, ...ZALOZKY[s].slice(1).map((z) => ({ klic: `${s}/${z.id}`, nazev: `${NAZEV_SEKCE[s]} – ${z.nazev}`, druh: "Obrazovka", cil: { sekce: s, zalozka: z.id } }))];
    });
    const d = bezDiakritiky(dotaz);
    const nalezeneServisy: Polozka[] = servisy
      .filter((s) => odpovidaHledani(s, dotaz))
      .slice(0, d ? 12 : 6)
      .map((s) => ({ klic: s.id, nazev: s.nazev, druh: s.stitek, cil: { sekce: "servisy", servis: s.id } }));
    return [...nalezeneServisy, ...obrazovky.filter((o) => !d || bezDiakritiky(o.nazev).includes(d))];
  }, [dotaz, servisy]);

  useEffect(() => {
    seznamRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [vyber]);

  const otevri = (p: Polozka | undefined) => {
    if (!p) return;
    window.location.hash = sestavHash(p.cil);
    onZavrit();
  };

  return (
    <div className="ad-paleta-pozadi" onMouseDown={(e) => { if (e.target === e.currentTarget) onZavrit(); }}>
      <div className="ad-paleta" role="dialog" aria-modal="true" aria-label="Rychlý skok">
        <input
          autoFocus
          value={dotaz}
          onChange={(e) => { setDotaz(e.target.value); setVyber(0); }}
          placeholder="Servis nebo obrazovka…"
          aria-label="Hledat servis nebo obrazovku"
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onZavrit(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setVyber((v) => Math.min(v + 1, polozky.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setVyber((v) => Math.max(v - 1, 0)); }
            else if (e.key === "Enter") { e.preventDefault(); otevri(polozky[vyber]); }
          }}
        />
        <div className="ad-paleta-seznam" role="listbox" ref={seznamRef}>
          {polozky.length === 0 && <div className="ad-prazdno">Nic takového tu není.</div>}
          {polozky.map((p, i) => (
            <button key={p.klic} type="button" role="option" aria-selected={i === vyber} className="ad-paleta-polozka" onMouseEnter={() => setVyber(i)} onClick={() => otevri(p)}>
              <span>{p.nazev}</span>
              <small>{p.druh}</small>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
