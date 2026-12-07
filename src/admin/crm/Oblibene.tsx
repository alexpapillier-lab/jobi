/**
 * Oblíbené (připnuté) servisy – osobní nastavení v localStorage tohoto prohlížeče.
 * Sdílený stav bez provideru: hvězdička v detailu i seznam v postranním panelu se
 * aktualizují společně (i mezi záložkami přes událost „storage“).
 *
 * API: <HvezdaServisu id=… /> (do hlavičky detailu), <OblibeneVNavigaci servisy=… aktivni=… />.
 */
import { sestavHash } from "../smerovani";
import { Ikona } from "../ui";
import { prepniOblibene, useOblibene } from "./oblibeneStav";

const HVEZDA = <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />;

export function HvezdaServisu({ id }: { id: string }) {
  const oblibene = useOblibene();
  const je = oblibene.includes(id);
  return (
    <button type="button" className="ow-btn crm-hvezda" data-tichy data-ikona data-zapnuto={je ? "" : undefined} aria-pressed={je} onClick={() => prepniOblibene(id)}
      aria-label={je ? "Odepnout z oblíbených" : "Připnout mezi oblíbené"} title={je ? "Odepnout z oblíbených" : "Připnout mezi oblíbené (postranní panel)"}>
      <Ikona>{HVEZDA}</Ikona>
    </button>
  );
}

/** Nejvýš 5 oblíbených servisů v postranním panelu; na telefonu skryté (zbytek najde ⌘K). */
export function OblibeneVNavigaci({ servisy, aktivni }: { servisy: readonly { id: string; nazev: string }[]; aktivni: string | null }) {
  const oblibene = useOblibene();
  const nazvy = new Map(servisy.map((s) => [s.id, s.nazev]));
  const videt = oblibene.filter((id) => nazvy.has(id)).slice(-5).reverse();
  if (!videt.length) return null;
  return (
    <div className="ow-nav-group crm-oblibene ow-skryt-mobil">
      <div className="ow-nav-label">Oblíbené</div>
      {videt.map((id) => (
        <a key={id} className="ow-nav-item ow-nav-sub" href={sestavHash({ sekce: "servisy", servis: id })} aria-current={aktivni === id ? "page" : undefined} title={nazvy.get(id)}>
          <span className="crm-oblibeny-nazev">{nazvy.get(id)}</span>
        </a>
      ))}
    </div>
  );
}
