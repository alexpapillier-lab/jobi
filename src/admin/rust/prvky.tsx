/** Společné prvky obrazovek růstu: stav načtení, výběr servisů, stažení souboru. */
import { useMemo, useState, type ReactNode } from "react";
import type { SouhrnServisu } from "../prehled";
import { odpovidaHledani } from "../prehled";
import { Prazdno } from "../ui";
import type { Nacteni } from "./data";

/** Chyba / nenasazená migrace / ukázkový režim – jednotně, nikdy jako nula. */
export function StavDat({ n, co, children }: { n: Pick<Nacteni<unknown>, "chyba" | "nenasazeno">; co: string; children?: ReactNode }) {
  if (n.nenasazeno) return <Prazdno nadpis={`${co}: na serveru chybí agregace`}>{n.chyba} Lokálně stačí pustit migrace proudu D; do produkce jdou jen se schválením.{children}</Prazdno>;
  if (n.chyba) return <Prazdno nadpis={`${co} se nepodařilo načíst`}>{n.chyba}{children}</Prazdno>;
  return null;
}

/** Hledání a výběr několika servisů (chipy s odebráním). */
export function VyberServisu({ souhrny, vybrane, nastav, max = 8, popis = "Přidat servis…" }: { souhrny: readonly SouhrnServisu[]; vybrane: readonly string[]; nastav: (ids: string[]) => void; max?: number; popis?: string }) {
  const [dotaz, setDotaz] = useState("");
  const podleId = useMemo(() => new Map(souhrny.map((s) => [s.id, s])), [souhrny]);
  const nabidka = useMemo(() => (dotaz.trim() ? souhrny.filter((s) => !vybrane.includes(s.id) && odpovidaHledani(s, dotaz)).slice(0, 12) : []), [dotaz, souhrny, vybrane]);
  return (
    <div className="ow-rs-vyber">
      {vybrane.map((id) => (
        <span key={id} className="ek-chip" aria-pressed="false">{podleId.get(id)?.nazev ?? id.slice(0, 8)}
          <button type="button" onClick={() => nastav(vybrane.filter((x) => x !== id))} aria-label={`Odebrat ${podleId.get(id)?.nazev ?? id}`}>✕</button>
        </span>
      ))}
      {vybrane.length < max && (
        <div className="ow-rs-hledani">
          <input className="ow-input" type="search" value={dotaz} onChange={(e) => setDotaz(e.target.value)} placeholder={popis} aria-label={popis}
            onKeyDown={(e) => { if (e.key === "Enter" && nabidka[0]) { nastav([...vybrane, nabidka[0].id]); setDotaz(""); } if (e.key === "Escape") setDotaz(""); }} />
          {nabidka.length > 0 && (
            <ul role="listbox" aria-label="Nalezené servisy">
              {nabidka.map((s) => <li key={s.id}><button type="button" role="option" aria-selected="false" onClick={() => { nastav([...vybrane, s.id]); setDotaz(""); }}>{s.nazev}</button></li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
