/**
 * Analytika → Využití funkcí (Product Adoption). Nahoře matice funkcí,
 * každé číslo je odkaz na seznam dotčených servisů pod ní.
 */
import { useMemo } from "react";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { cislo, predCasem } from "../format";
import { Neni, Prazdno, Skelet, Stav } from "../ui";
import { useAdopce } from "../analytika/hooky";
import { NAZEV_OBDOBI, OBDOBI, jeObdobi, type Obdobi } from "../analytika/rady";
import { FILTRY_ADOPCE, FUNKCE, FUNKCE_PODLE_ID, NAZEV_STAVU, odpovidaFiltru, tvar, type FiltrAdopce, type FunkceServisu } from "../analytika/funkce";
import type { Kontext } from "../analytika/zdroj";
import { AdopceRozsireni } from "../rust/AdopceRozsireni";

const TON = { pouziva: "ok", bez_naroku: "klid", vypnuto: "klid", nenastaveno: "pozor", bez_pouziti: "klid", nevime: "klid" } as const;

export function Adopce({ cesta, souhrny, data, kontext }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData; kontext: Kontext }) {
  const p = cesta.parametry ?? {};
  const obdobi: Obdobi = jeObdobi(p.obdobi) ? (Number(p.obdobi) as Obdobi) : 30;
  const vybrana = p.funkce && FUNKCE_PODLE_ID[p.funkce] ? p.funkce : null;
  const filtr = (FILTRY_ADOPCE.some((f) => f.id === p.filtr) ? p.filtr : null) as FiltrAdopce | null;
  const vcetneInternich = p.interni === "1";
  const servisy = useMemo(() => souhrny.filter((s) => (vcetneInternich ? s.obchod !== "vypnuty" : s.obchodni)), [souhrny, vcetneInternich]);
  const ids = useMemo(() => servisy.map((s) => s.id), [servisy]);
  const a = useAdopce(obdobi, ids, kontext, !!data.nacteno && ids.length > 0);
  const nazvy = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);

  const souhrnFunkci = useMemo(() => {
    if (!a.data) return null;
    return FUNKCE.map((fn, i) => {
      const radky = [...a.data!.servisy.values()].map((f) => f[i]);
      const pocet = (fil: FiltrAdopce) => radky.filter((r) => odpovidaFiltru(r, fil)).length;
      const celkem = radky.reduce((x, r) => x + (r.pouziti && "pocet" in r.pouziti ? r.pouziti.pocet : 0), 0);
      return {
        fn, neuplne: a.data!.neuplne.includes(fn.id),
        narok: fn.narok ? radky.filter((r) => r.narok === true).length : null,
        zapnuto: fn.aktivace ? radky.filter((r) => r.aktivni === true).length : null,
        pouziva: pocet("pouziva"), nepouziva: pocet("aktivni_nepouziva"), nenastaveno: fn.konfigurace ? pocet("nenastaveno") : null, celkem,
      };
    });
  }, [a.data]);

  const vyber = (funkce: string | null, f: FiltrAdopce | null) => nastavParametry(cesta, { funkce, filtr: f });
  const radkySeznamu = useMemo(() => {
    if (!a.data || !vybrana) return [];
    const i = FUNKCE.findIndex((f) => f.id === vybrana);
    return [...a.data.servisy.entries()].map(([id, f]) => ({ id, r: f[i] })).filter((x) => (filtr ? odpovidaFiltru(x.r, filtr) : true))
      .sort((x, y) => poctem(y.r) - poctem(x.r) || (nazvy.get(x.id) ?? "").localeCompare(nazvy.get(y.id) ?? "", "cs"));
  }, [a.data, vybrana, filtr, nazvy]);

  const Bunka = ({ n, funkce, f }: { n: number | null; funkce: string; f: FiltrAdopce | null }) =>
    n === null ? <span className="ow-dim">–</span>
      : <button type="button" className="ow-cislo-odkaz" aria-pressed={vybrana === funkce && filtr === f} onClick={() => vyber(funkce, f)} disabled={n === 0}>{cislo(n)}</button>;

  return (
    <>
      <div className="ow-head"><div><h1>Využití funkcí</h1><p>Kdo má na funkci nárok, kdo ji zapnul, nastavil a kdo ji doloženě používá. Číslo otevře seznam servisů.</p></div></div>
      <div className="ow-lista" style={{ marginBottom: 14 }}>
        <div className="ow-segment" role="group" aria-label="Období">
          {OBDOBI.map((o) => <button key={o} type="button" aria-pressed={obdobi === o} onClick={() => nastavParametry(cesta, { obdobi: o === 30 ? null : String(o) })}>{NAZEV_OBDOBI[o]}</button>)}
        </div>
        <label className="ow-dim" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={vcetneInternich} onChange={(e) => nastavParametry(cesta, { interni: e.target.checked ? "1" : null })} />včetně interních a testovacích</label>
        <span className="ow-lista-pocet">{a.data ? `${cislo(a.data.servisy.size)} servisů · stav k ${a.data.nacteno.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}` : ""}</span>
        <button type="button" className="ow-btn" onClick={a.obnov} disabled={a.nacitam}>{a.nacitam ? "Načítám…" : "Obnovit"}</button>
      </div>

      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr>
            <th>Funkce</th>
            <th className="ow-vpravo" data-desktop title="Servisy s platným nárokem (u funkcí v základu prázdné)">Nárok</th>
            <th className="ow-vpravo" data-desktop title="Funkce je u servisu zapnutá (jen kde se zapíná)">Zapnuto</th>
            <th className="ow-vpravo" title="Servisy s doloženým použitím v období">Používá</th>
            <th className="ow-vpravo" title="Má nárok i zapnuto, ale v období ji nepoužil">Zapnuto, nepoužívá</th>
            <th className="ow-vpravo" title="Zapnuto nebo zaplaceno, chybí nastavení">Nedokončené</th>
            <th className="ow-vpravo" data-desktop>Použití celkem</th>
          </tr></thead>
          <tbody>
            {a.chyba ? <tr style={{ cursor: "default" }}><td colSpan={7}><Prazdno nadpis="Využití se nepodařilo načíst">{a.chyba}</Prazdno></td></tr>
              : !souhrnFunkci ? Array.from({ length: 8 }, (_, i) => <tr key={i} style={{ cursor: "default" }}><td><Skelet sirka={140} /></td>{Array.from({ length: 6 }, (_, j) => <td key={j} className="ow-vpravo"><Skelet sirka={28} /></td>)}</tr>)
              : souhrnFunkci.map((r) => (
                <tr key={r.fn.id} aria-selected={vybrana === r.fn.id} onClick={() => vyber(r.fn.id, null)}>
                  <td className="ow-nazev">{r.fn.nazev}<span className="ow-dim" data-desktop style={{ marginLeft: 8, fontWeight: 400 }}>{r.fn.skupina}</span></td>
                  <td className="ow-vpravo" data-desktop>{r.narok === null ? <span className="ow-dim">základ</span> : cislo(r.narok)}</td>
                  <td className="ow-vpravo" data-desktop>{r.zapnuto === null ? <span className="ow-dim">–</span> : cislo(r.zapnuto)}</td>
                  <td className="ow-vpravo" onClick={(e) => e.stopPropagation()}>{r.neuplne ? <Neni proc="Nutná serverová agregace" /> : <Bunka n={r.pouziva} funkce={r.fn.id} f="pouziva" />}</td>
                  <td className="ow-vpravo" onClick={(e) => e.stopPropagation()}>{r.neuplne ? <Neni proc="Nutná serverová agregace" /> : <Bunka n={r.nepouziva} funkce={r.fn.id} f="aktivni_nepouziva" />}</td>
                  <td className="ow-vpravo" onClick={(e) => e.stopPropagation()}><Bunka n={r.nenastaveno} funkce={r.fn.id} f="nenastaveno" /></td>
                  <td className="ow-vpravo ow-num" data-desktop>{r.neuplne ? <Neni proc="Nutná serverová agregace" /> : <>{cislo(r.celkem)} <span className="ow-dim">{tvar(r.celkem, r.fn.mira.jednotka)}</span></>}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="ow-dim" style={{ fontSize: 12, margin: "8px 2px 0" }}>Každá funkce má vlastní jednotku (SMS, skladová rezervace, otevření portálu…), proto se mezi sebou nesčítají a nepřevádějí na procenta. Kde data chybí, je „–“, ne nula.</p>

      {vybrana && (
        <section className="ow-box" style={{ marginTop: 16 }}>
          <div className="ow-box-hlava">{FUNKCE_PODLE_ID[vybrana].nazev} <span>{filtr ? FILTRY_ADOPCE.find((f) => f.id === filtr)!.nazev : "všechny servisy"} · {radkySeznamu.length}</span>
            <div className="ow-segment" data-maly role="group" aria-label="Filtr" style={{ marginLeft: "auto" }}>
              <button type="button" aria-pressed={!filtr} onClick={() => vyber(vybrana, null)}>Vše</button>
              {FILTRY_ADOPCE.map((f) => <button key={f.id} type="button" aria-pressed={filtr === f.id} onClick={() => vyber(vybrana, f.id)}>{f.nazev}</button>)}
            </div>
          </div>
          {radkySeznamu.length === 0 ? <Prazdno nadpis="Žádný servis">V tomhle filtru nic není.</Prazdno> : radkySeznamu.slice(0, 200).map(({ id, r }) => (
            <a key={id} className="ow-row" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "analytika", parametry: obdobi !== 30 ? { obdobi: String(obdobi) } : undefined })}>
              <span className="ow-row-text"><b>{nazvy.get(id) ?? id}</b><small>{r.funkce.mira.definice}</small></span>
              <span className="ow-num" style={{ minWidth: 120, textAlign: "right" }}>{r.pouziti && "pocet" in r.pouziti ? <>{cislo(r.pouziti.pocet)} <span className="ow-dim">{tvar(r.pouziti.pocet, r.funkce.mira.jednotka)}</span></> : <Neni />}</span>
              <span className="ow-dim ow-num" style={{ minWidth: 110, textAlign: "right" }}>{r.pouziti && "posledni" in r.pouziti && r.pouziti.posledni ? predCasem(r.pouziti.posledni) : ""}</span>
              <span style={{ minWidth: 170 }}><Stav ton={TON[r.stav]}>{NAZEV_STAVU[r.stav]}</Stav></span>
            </a>
          ))}
          {radkySeznamu.length > 200 && <div className="ow-box-pata ow-dim">Zobrazeno 200 z {radkySeznamu.length}.</div>}
        </section>
      )}
      <AdopceRozsireni cesta={cesta} data={data} servisy={a.data?.servisy ?? null} ids={ids} />
    </>
  );
}

function poctem(r: FunkceServisu): number {
  return r.pouziti && "pocet" in r.pouziti ? r.pouziti.pocet : -1;
}
