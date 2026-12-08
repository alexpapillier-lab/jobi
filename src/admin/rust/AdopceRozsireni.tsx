/**
 * Rozšíření Využití funkcí (bod 21): trychtýř oprávněné → aktivované →
 * nakonfigurované → používané, vývoj počtu používajících servisů po
 * měsících, první/poslední použití a produktový přehled „kam investovat“.
 * Jednotkou je vždy počet servisů – různé jednotky použití se nesčítají.
 */
import { useMemo } from "react";
import "./rust.css";
import type { AdminData } from "../data";
import { nastavParametry, type Cesta } from "../smerovani";
import { cislo, datum, predCasem } from "../format";
import { Skelet } from "../ui";
import { FUNKCE, type FiltrAdopce, type FunkceServisu } from "../analytika/funkce";
import { mesiceMezi, nazevMesice } from "../ekonomika/model";
import { posunMesic, type Mesic } from "../finance/model";
import { Info } from "../ekonomika/prvky";
import { POPIS_DOPORUCENI, kamInvestovat, klicMiry, noviUzivatele, trychtyrFunkci } from "./model";
import { nactiAdopciMesicne, nactiPouziti, zacatekMesice, mesicTed, useNacteni } from "./data";
import { StavDat } from "./prvky";

const MESICU = 13;

export function AdopceRozsireni({ cesta, data, servisy, ids }: { cesta: Cesta; data: AdminData; servisy: Map<string, FunkceServisu[]> | null; ids: string[] }) {
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const tento = mesicTed(ted);
  const mesice = useMemo<Mesic[]>(() => mesiceMezi(posunMesic(tento, -(MESICU - 1)), tento), [tento]);
  const klicIds = useMemo(() => `${ids.length}:${ids.slice(0, 3).join(",")}:${ids.slice(-1)[0] ?? ""}`, [ids]);
  const hodina = data.nacteno ? data.nacteno.toISOString().slice(0, 13) : null;
  const trend = useNacteni(hodina && ids.length ? `rust:adopce-mes:${mesice[0]}:${klicIds}:${hodina}` : null, () => nactiAdopciMesicne(zacatekMesice(mesice[0]), ids));
  const historie = useNacteni(hodina && ids.length ? `rust:pouziti-hist:${klicIds}:${hodina}` : null, () => nactiPouziti(null, null, ids));

  const trychtyr = useMemo(() => (servisy ? trychtyrFunkci(servisy.values()) : null), [servisy]);
  const investice = useMemo(() => (trychtyr ? kamInvestovat(trychtyr, trend.data, mesice) : null), [trychtyr, trend.data, mesice]);
  const mnozina = useMemo(() => new Set(ids), [ids]);
  const casy = useMemo(() => {
    if (!historie.data) return null;
    return new Map(FUNKCE.map((f) => {
      const k = klicMiry(f.id, f.mira.id);
      let prvni: string | null = null, posledni: string | null = null;
      for (const [id, m] of historie.data!) {
        if (!mnozina.has(id)) continue;
        const x = m.get(k);
        if (x?.prvni && (!prvni || x.prvni < prvni)) prvni = x.prvni;
        if (x?.posledni && (!posledni || x.posledni > posledni)) posledni = x.posledni;
      }
      return [f.id, { prvni, posledni, novi90: noviUzivatele(historie.data!, mnozina, k, ted, 90) }];
    }));
  }, [historie.data, mnozina, ted]);

  const drill = (funkce: string, filtr: FiltrAdopce | null) => nastavParametry(cesta, { funkce, filtr });
  const max = Math.max(1, ...[...(trend.data?.values() ?? [])].flatMap((m) => [...m.values()]));

  return (
    <>
      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Trychtýř a vývoj adopce
          <span>počty servisů · {cislo(ids.length)} hodnocených</span>
          <Info nadpis="Co trychtýř ukazuje" vpravo>
            <p><b>Oprávněné</b> = servisy s nárokem (u funkcí v základu všechny). <b>Aktivované</b> = funkci zapnuly (jen kde se zapíná). <b>Nakonfigurované</b> = mají hotové nastavení. <b>Používané</b> = doložené použití ve zvoleném období nahoře.</p>
            <p><b>Vývoj</b> = kolik servisů funkci v daném měsíci aspoň jednou použilo (posledních {MESICU} měsíců, šrafovaný je rozběhnutý měsíc). Počítá se ze stejných událostí jako matice.</p>
            <p>První a poslední použití je za celou historii vybraných servisů.</p>
          </Info>
        </div>
        <StavDat n={trend} co="Vývoj adopce" />
        <StavDat n={historie} co="Historie použití" />
        <div className="ow-tabulka-obal" style={{ border: 0, borderRadius: 0 }}>
          <table className="ow-tabulka ow-rs-funnel" data-husta>
            <thead><tr>
              <th>Funkce</th>
              <th className="ow-vpravo" data-desktop>Oprávněné</th>
              <th className="ow-vpravo" data-desktop>Aktivované</th>
              <th className="ow-vpravo" data-desktop>Nakonfig.</th>
              <th className="ow-vpravo">Používané</th>
              <th className="ow-vpravo" title="Z aktivovaných (nebo oprávněných, kde se nezapíná) ji v období používá">Aktivace → použití</th>
              <th data-desktop>Vývoj {MESICU} měs.</th>
              <th className="ow-vpravo" data-desktop>Poprvé</th>
              <th className="ow-vpravo" data-desktop>Naposledy</th>
              <th className="ow-vpravo" data-desktop title="Servisy, které funkci poprvé použily v posledních 90 dnech">Nově 90 d</th>
            </tr></thead>
            <tbody>
              {!trychtyr ? Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={10}><Skelet sirka={240} /></td></tr>)
                : trychtyr.map((t) => {
                  const f = FUNKCE.find((x) => x.id === t.funkceId)!;
                  const rada = trend.data?.get(klicMiry(f.id, f.mira.id));
                  const zaklad = t.aktivovane ?? t.opravnene;
                  const c = casy?.get(f.id);
                  return (
                    <tr key={t.funkceId} onClick={() => drill(t.funkceId, null)}>
                      <td className="ow-nazev">{t.nazev}</td>
                      <td className="ow-vpravo" data-desktop>{cislo(t.opravnene)}</td>
                      <td className="ow-vpravo" data-desktop>{t.aktivovane === null ? <span className="ow-dim" title="Funkce se nezapíná">–</span> : cislo(t.aktivovane)}</td>
                      <td className="ow-vpravo" data-desktop>{t.nakonfigurovane === null ? <span className="ow-dim" title="Funkce nemá krok nastavení">–</span> : cislo(t.nakonfigurovane)}</td>
                      <td className="ow-vpravo" onClick={(e) => e.stopPropagation()}><button type="button" className="ow-cislo-odkaz" disabled={t.pouzivane === 0} onClick={() => drill(t.funkceId, "pouziva")}>{cislo(t.pouzivane)}</button>{t.nevime > 0 && <small className="ow-dim" title="U části servisů data chybí"> +{t.nevime}?</small>}</td>
                      <td className="ow-vpravo">{zaklad > 0 ? `${Math.round((Math.min(t.pouzivane, zaklad) / zaklad) * 100)} %` : <span className="ow-dim">–</span>}</td>
                      <td data-desktop>{trend.data ? <Trend hodnoty={mesice.map((m) => rada?.get(m) ?? 0)} mesice={mesice} max={max} /> : trend.nacitam ? <Skelet sirka={80} /> : <span className="ow-dim">–</span>}</td>
                      <td className="ow-vpravo ow-num" data-desktop>{c?.prvni ? datum(c.prvni) : <span className="ow-dim">–</span>}</td>
                      <td className="ow-vpravo ow-num" data-desktop>{c?.posledni ? predCasem(c.posledni, ted) : <span className="ow-dim">–</span>}</td>
                      <td className="ow-vpravo" data-desktop>{c ? cislo(c.novi90) : <span className="ow-dim">–</span>}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        <div className="ow-box-pata ow-dim">Klik na řádek nebo číslo otevře seznam servisů nahoře. Procento je jediné místo, kde se dělí – a to jen servisy se servisy, nikdy jednotky použití.</div>
      </section>

      <section className="ow-box" style={{ marginTop: 16 }}>
        <div className="ow-box-hlava">Kam investovat
          <span>pravidla nad trychtýřem a vývojem</span>
          <Info nadpis="Pravidla" vpravo>
            <p><b>Zapnuto, ale nepoužíváno</b>: aspoň 3 servisy funkci zapnuly a používá ji méně než polovina z nich.</p>
            <p><b>Nízká adopce</b>: používá méně než 20 % oprávněných. <b>Klesá / roste</b>: poslední celý měsíc proti měsíci o 3 dříve (pokles pod 80 %, růst o 2+ servisy a 20 %).</p>
            <p>Funkce s méně než 5 oprávněnými servisy se nehodnotí. Je to vodítko k rozhovoru se zákazníky, ne rozhodnutí.</p>
          </Info>
        </div>
        {!investice ? <div style={{ padding: 14 }}><Skelet sirka={260} /></div> : investice.filter((x) => x.doporuceni !== "stabilni" && x.doporuceni !== "malo_dat").length === 0
          ? <div className="ow-row"><span className="ow-row-text"><b>Žádná funkce nevybočuje</b><small>Všechny hodnocené funkce se používají stabilně.</small></span></div>
          : investice.filter((x) => x.doporuceni !== "stabilni" && x.doporuceni !== "malo_dat").map((x) => (
            <button key={x.funkceId} type="button" className="ow-row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderTop: "1px solid var(--ow-line-soft)", font: "inherit", color: "inherit", cursor: "pointer" }} onClick={() => drill(x.funkceId, x.doporuceni === "aktivace_bez_pouziti" ? "aktivni_nepouziva" : null)}>
              <span className="ow-row-text"><b>{x.nazev} · {POPIS_DOPORUCENI[x.doporuceni].nazev}</b><small>{x.duvod} {POPIS_DOPORUCENI[x.doporuceni].rada}</small></span>
            </button>
          ))}
        {investice && <div className="ow-box-pata ow-dim">Stabilní: {investice.filter((x) => x.doporuceni === "stabilni").map((x) => x.nazev).join(", ") || "žádná"} · Málo dat: {investice.filter((x) => x.doporuceni === "malo_dat").map((x) => x.nazev).join(", ") || "žádná"}</div>}
      </section>
    </>
  );
}

function Trend({ hodnoty, mesice, max }: { hodnoty: number[]; mesice: Mesic[]; max: number }) {
  return (
    <span className="ow-rs-trend" role="img" aria-label={`Servisů po měsících: ${hodnoty.join(", ")}`}>
      {hodnoty.map((h, i) => <i key={mesice[i]} style={{ height: `${Math.max(4, (h / max) * 100)}%` }} data-castecny={i === hodnoty.length - 1 ? "" : undefined} title={`${nazevMesice(mesice[i])}: ${h} servisů`} />)}
    </span>
  );
}
