import { useEffect, useMemo, useRef, useState } from "react";
import { NAZEV_FILTRU, odpovidaFiltru, odpovidaHledani, type Filtr, type SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";

const FILTRY: Filtr[] = ["aktivni", "k_reseni", "zkusebni", "vypnute", "vse"];

export function Servisy({ souhrny, nacitam }: { souhrny: SouhrnServisu[]; nacitam: boolean }) {
  const [dotaz, setDotaz] = useState("");
  const [filtr, setFiltr] = useState<Filtr>("aktivni");
  const pole = useRef<HTMLInputElement>(null);

  // „/“ skočí do hledání, pokud zrovna nepíšete jinam.
  useEffect(() => {
    const klavesa = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      pole.current?.focus();
    };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  }, []);

  const pocty = useMemo(() => Object.fromEntries(FILTRY.map((f) => [f, souhrny.filter((s) => odpovidaFiltru(s, f)).length])) as Record<Filtr, number>, [souhrny]);
  // Hledání jde vždy přes všechny servisy – filtr by hledaný servis schoval.
  const videt = useMemo(() => {
    const hleda = dotaz.trim() !== "";
    return souhrny
      .filter((s) => (hleda ? odpovidaHledani(s, dotaz) : odpovidaFiltru(s, filtr)))
      .sort((a, b) => a.nazev.localeCompare(b.nazev, "cs"));
  }, [souhrny, dotaz, filtr]);

  return (
    <>
      <div className="ad-hlava">
        <div><h1>Servisy</h1><p>Vše o jednom servisu na jednom místě.</p></div>
        <div className="ad-hlava-akce"><a className="ad-btn" data-hlavni href={sestavHash({ sekce: "servisy", servis: "novy" })}>Nový servis</a></div>
      </div>
      <div className="ad-nastroje">
        <input ref={pole} className="ad-pole" type="search" value={dotaz} onChange={(e) => setDotaz(e.target.value)} placeholder="Hledat podle názvu nebo ID" aria-label="Hledat servis" />
        <div className="ad-filtry" role="group" aria-label="Filtr servisů">
          {FILTRY.map((f) => (
            <button key={f} type="button" className="ad-filtr" aria-pressed={!dotaz.trim() && filtr === f} onClick={() => { setFiltr(f); setDotaz(""); }}>
              {NAZEV_FILTRU[f]} {pocty[f]}
            </button>
          ))}
        </div>
      </div>
      <div className="ad-karta">
        {nacitam && souhrny.length === 0 ? (
          <div className="ad-prazdno">Načítám…</div>
        ) : videt.length === 0 ? (
          <div className="ad-prazdno"><b>{dotaz.trim() ? "Žádný servis neodpovídá" : "V tomhle filtru nic není"}</b>{dotaz.trim() ? "Zkuste jiný název nebo začátek ID." : "Zkuste jiný filtr."}</div>
        ) : videt.map((s) => (
          <a key={s.id} className="ad-radek" href={sestavHash({ sekce: "servisy", servis: s.id })}>
            <span className="ad-radek-text"><b>{s.nazev}</b><small>{s.popis}</small></span>
            <span className="ad-stitek" data-ton={s.ton === "klid" ? undefined : s.ton}>{s.stitek}</span>
            <span className="ad-sipka" aria-hidden="true">›</span>
          </a>
        ))}
      </div>
    </>
  );
}
