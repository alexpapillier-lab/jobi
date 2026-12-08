/**
 * Peníze → Ekonomika: řídicí pohled na příjmy, náklady, ziskovost servisů a SaaS metriky.
 * Čtyři pohledy (parametr z): Přehled, Náklady, Ziskovost servisů, SaaS analytika.
 * Období je v adrese (o, k, od, do), pohled peněžní/manažerský v parametru p.
 * Není to účetní ani daňový výsledek – metodika je v popoverech „i“ a v jobi-interni:docs/OWNER_2.md.
 */
import { useMemo } from "react";
import "../ekonomika/ekonomika.css";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, type Cesta } from "../smerovani";
import { Prazdno } from "../ui";
import { obdobiZParametru, predchoziObdobi } from "../ekonomika/model";
import { Info, VolbaObdobi } from "../ekonomika/prvky";
import { useEkonomikaObdobi } from "../ekonomika/vypocet";
import { PrehledEkonomiky } from "../ekonomika/PrehledEkonomiky";
import { Naklady } from "../ekonomika/Naklady";
import { Ziskovost } from "../ekonomika/Ziskovost";
import { SaasAnalytika } from "../ekonomika/SaasAnalytika";

const POHLEDY = [
  { id: "prehled", nazev: "Přehled" },
  { id: "naklady", nazev: "Náklady" },
  { id: "ziskovost", nazev: "Ziskovost servisů" },
  { id: "saas", nazev: "SaaS analytika" },
] as const;
type Zalozka = (typeof POHLEDY)[number]["id"];

export function Ekonomika({ data, souhrny, cesta }: { data: AdminData; souhrny: SouhrnServisu[]; cesta: Cesta }) {
  const par = cesta.parametry ?? {};
  const zalozka: Zalozka = POHLEDY.some((p) => p.id === par.z) ? (par.z as Zalozka) : "prehled";
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const { o: pO, k: pK, od: pOd, do: pDo } = par;
  const o = useMemo(() => obdobiZParametru({ o: pO, k: pK, od: pOd, do: pDo }, dnes), [pO, pK, pOd, pDo, dnes]);
  const pred = useMemo(() => predchoziObdobi(o), [o]);
  const stav = useEkonomikaObdobi(data, o, pred);
  const kPotvrzeni = useMemo(() => {
    const t = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
    return (stav.ek.data?.naklady ?? []).filter((n) => n.stav === "ocekavany" && n.obdobiOd.slice(0, 7) <= t).length;
  }, [stav.ek.data, dnes]);
  const ukazObdobi = zalozka !== "saas";

  return (
    <>
      <div className="ek-hlava">
        <div>
          <h1>Ekonomika
            <Info nadpis="Co Ekonomika je a není">
              <p>Řídicí pohled majitele Jobi: kolik peněz přišlo a odešlo, z čeho a kolik zbývá. Není to účetní ani daňový výsledek – nezná odpisy, DPH přiznání ani časové rozlišení podle zákona.</p>
              <p>Peněžní pohled = kdy peníze skutečně přišly a odešly. Manažerský pohled = k jakému měsíci se příjem nebo náklad vztahuje (roční licence se může rozpočítat po 1/12).</p>
              <p>Provize jsou proměnlivý příjem: do přijatých se počítají jen doložené platby, nikdy do MRR.</p>
            </Info>
          </h1>
          <p>Příjmy, náklady, ziskovost servisů a růst předplatného.</p>
        </div>
        {ukazObdobi && <div className="ek-hlava-akce"><VolbaObdobi cesta={cesta} o={o} /></div>}
      </div>
      <div className="ow-tabs ek-tabs" role="tablist" aria-label="Pohledy Ekonomiky">
        {POHLEDY.map((p) => (
          <button key={p.id} type="button" role="tab" className="ow-tab" aria-selected={zalozka === p.id} aria-pressed={zalozka === p.id} onClick={() => nastavParametry(cesta, { z: p.id === "prehled" ? null : p.id, f: null, n: null, q: null })}>
            {p.nazev}{p.id === "naklady" && kPotvrzeni > 0 && <b title="Očekávané platby čekají na potvrzení">{kPotvrzeni}</b>}
          </button>
        ))}
      </div>
      {stav.ek.data?.nenasazeno.length ? (
        <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 14 }}>
          <div data-ton="klid"><span>Na tomto serveru ještě nejsou migrace Ekonomiky ({stav.ek.data.nenasazeno.join(", ")}). Ukazuje se jen to, co má zdroj – nic se nedopočítává.</span></div>
        </div>
      ) : null}
      {stav.ek.chyba || stav.fin.chyba
        ? <div className="ow-box"><Prazdno nadpis="Ekonomiku se nepodařilo načíst">{stav.ek.chyba ?? stav.fin.chyba}</Prazdno></div>
        : zalozka === "naklady" ? <Naklady data={data} cesta={cesta} o={o} stav={stav} />
        : zalozka === "ziskovost" ? <Ziskovost data={data} cesta={cesta} o={o} stav={stav} />
        : zalozka === "saas" ? <SaasAnalytika data={data} souhrny={souhrny} stav={stav} />
        : <PrehledEkonomiky data={data} souhrny={souhrny} cesta={cesta} o={o} pred={pred} stav={stav} />}
    </>
  );
}
