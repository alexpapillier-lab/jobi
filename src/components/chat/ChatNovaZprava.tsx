import { useEffect, useMemo, useRef, useState } from "react";
import type { Kanal } from "../../lib/chat";
import { EditIcon } from "../icons";
import { Avatar } from "./ChatZprava";
import { tr } from "../../i18n/preklad";

/** Lidé pro výběr: podle jména, hledání bez ohledu na velikost písmen a diakritiku. */
export function vyberLidi(kanaly: readonly Kanal[], dotaz: string): Kanal[] {
  const bez = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const d = bez(dotaz);
  return kanaly
    .filter((k) => k.typ === "dm" && (d === "" || bez(k.nazev).includes(d)))
    .slice()
    .sort((a, b) => a.nazev.localeCompare(b.nazev, "cs"));
}

/**
 * „Nová zpráva“ v hlavičce chatu týmu (nový vzhled): jasná cesta k soukromé
 * zprávě kolegovi. Dřív šlo jen najít člověka ve skupině „Lidé“ v seznamu
 * konverzací, který na úzkém panelu není vidět. Nic nového neposílá ani
 * nezakládá – jen otevře soukromou konverzaci, kterou chat už nabízí.
 */
export function ChatNovaZprava({ kanaly, onVyber, sPopiskem }: { kanaly: readonly Kanal[]; onVyber: (kanal: string) => void; sPopiskem: boolean }) {
  const [otevreno, setOtevreno] = useState(false);
  const [dotaz, setDotaz] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const lide = useMemo(() => vyberLidi(kanaly, dotaz), [kanaly, dotaz]);
  const jsouLide = useMemo(() => kanaly.some((k) => k.typ === "dm"), [kanaly]);

  useEffect(() => {
    if (!otevreno) return;
    const naKlik = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOtevreno(false); };
    window.addEventListener("mousedown", naKlik);
    return () => window.removeEventListener("mousedown", naKlik);
  }, [otevreno]);

  if (!jsouLide) return null;
  const vyber = (kanal: string) => { setOtevreno(false); setDotaz(""); onVyber(kanal); };
  return (
    <div ref={ref} className="chat-nova">
      <button type="button" className="chat-nova__tl" aria-label={tr("Nová zpráva kolegovi")} aria-haspopup="dialog" aria-expanded={otevreno} title={tr("Napsat soukromou zprávu kolegovi")} onClick={() => setOtevreno((v) => !v)}>
        <EditIcon size={15} />
        {sPopiskem && <span>{tr("Nová zpráva")}</span>}
      </button>
      {otevreno && (
        <div className="chat-nova__okno" role="dialog" aria-label={tr("Komu napsat")}>
          <input
            autoFocus
            type="search"
            value={dotaz}
            onChange={(e) => setDotaz(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOtevreno(false); }
              if (e.key === "Enter" && lide.length > 0) { e.preventDefault(); vyber(lide[0].kanal); }
            }}
            placeholder={tr("Komu napsat…")}
            aria-label={tr("Hledat kolegu")}
          />
          <div className="chat-nova__seznam">
            {lide.map((k) => (
              <button key={k.kanal} type="button" onClick={() => vyber(k.kanal)}>
                <Avatar jmeno={k.nazev} url={k.avatarUrl} velikost={26} />
                <span>{k.nazev}</span>
              </button>
            ))}
            {lide.length === 0 && <p>{tr("Nikdo takový v servisu není.")}</p>}
          </div>
          <small>{tr("Soukromou zprávu vidíte jen vy dva.")}</small>
        </div>
      )}
    </div>
  );
}
