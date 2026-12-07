/**
 * Uložené pohledy (filtry, řazení, hledání a u servisů i skryté sloupce).
 * Ukládají se do localStorage tohoto prohlížeče – Owner má jediného uživatele
 * (root) a pohled je osobní nastavení obrazovky, ne obchodní data. Proto bez DB.
 *
 * API: <UlozenePohledy oblast="servisy" cesta={cesta} sloupce={{ skryte, nastav }} />
 */
import { useState } from "react";
import { nastavParametry, type Cesta } from "../smerovani";
import { Nabidka } from "../ui";
import { PARAMETRY_POHLEDU, jeAktivniPohled, parsujPohledy, pridejPohled, vyberParametry, type OblastPohledu, type UlozenyPohled } from "./model";

const klicUloziste = (o: OblastPohledu) => `jobi_owner_pohledy_v1_${o}`;
function nactiPohledy(o: OblastPohledu): UlozenyPohled[] {
  try { return parsujPohledy(localStorage.getItem(klicUloziste(o))); } catch { return []; }
}
function ulozPohledy(o: OblastPohledu, p: UlozenyPohled[]): void {
  try { localStorage.setItem(klicUloziste(o), JSON.stringify(p)); } catch { /* úložiště nedostupné */ }
}

export function UlozenePohledy({ oblast, cesta, sloupce }: { oblast: OblastPohledu; cesta: Cesta; sloupce?: { skryte: string[]; nastav: (skryte: string[]) => void } }) {
  const [pohledy, setPohledy] = useState(() => nactiPohledy(oblast));
  const [nazev, setNazev] = useState("");
  const aktivni = pohledy.find((p) => jeAktivniPohled(p, oblast, cesta.parametry, sloupce?.skryte));
  const zmen = (p: UlozenyPohled[]) => { setPohledy(p); ulozPohledy(oblast, p); };
  const pouzij = (p: UlozenyPohled) => {
    const zmeny: Record<string, string | null> = Object.fromEntries(PARAMETRY_POHLEDU[oblast].map((k) => [k, p.parametry[k] ?? null]));
    nastavParametry(cesta, { ...zmeny, strana: null });
    if (sloupce && p.skryteSloupce) sloupce.nastav(p.skryteSloupce);
  };
  const uloz = () => {
    if (!nazev.trim()) return;
    zmen(pridejPohled(pohledy, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, nazev, parametry: vyberParametry(oblast, cesta.parametry), ...(sloupce ? { skryteSloupce: [...sloupce.skryte] } : {}) }));
    setNazev("");
  };
  return (
    <span className="crm-pohledy">
      <Nabidka popis="Uložené pohledy" nechOtevrene tlacitko={aktivni ? `Pohled: ${aktivni.nazev}` : "Pohledy"}>
        {pohledy.length === 0 && <p className="crm-menu-text">Zatím žádný uložený pohled. Nastavte filtry a řazení a uložte je pod názvem.</p>}
        {pohledy.map((p) => (
          <div key={p.id} className="crm-pohled-radek">
            <button type="button" className="ow-menu-polozka" aria-current={aktivni?.id === p.id ? "true" : undefined} onClick={() => pouzij(p)}>{aktivni?.id === p.id ? "✓ " : ""}{p.nazev}</button>
            <button type="button" className="ow-btn" data-tichy data-maly aria-label={`Smazat pohled ${p.nazev}`} title="Smazat pohled" onClick={() => zmen(pohledy.filter((x) => x.id !== p.id))}>×</button>
          </div>
        ))}
        <div className="ow-menu-oddel" />
        <form className="crm-pohled-novy" onSubmit={(e) => { e.preventDefault(); uloz(); }}>
          <input className="ow-input" value={nazev} maxLength={60} onChange={(e) => setNazev(e.target.value)} placeholder="Název pohledu" aria-label="Název nového pohledu" />
          <button type="submit" className="ow-btn" data-maly disabled={!nazev.trim()}>Uložit</button>
        </form>
        <p className="crm-menu-text">Uloží aktuální filtry, řazení{sloupce ? " a sloupce" : ""}. Jen v tomto prohlížeči.</p>
      </Nabidka>
    </span>
  );
}
