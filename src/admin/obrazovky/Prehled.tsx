import { useMemo, useState } from "react";
import { cisla, sklonuj, type SouhrnServisu, type Ukol } from "../prehled";
import { sestavHash } from "../smerovani";
import type { AdminData } from "../data";
import { kc, zmena } from "../format";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";

/** Kolik úkolů je vidět hned; zbytek je na jedno kliknutí. */
const STROP = 8;
const MESIC = new Date().toLocaleDateString("cs-CZ", { month: "long" });

export function Prehled({ data, souhrny, ukoly }: { data: AdminData & { obnov: () => Promise<void> }; souhrny: SouhrnServisu[]; ukoly: Ukol[] }) {
  const [vse, setVse] = useState(false);
  const prvni = data.nacitam && !data.nacteno;
  const selhalo = Object.keys(data.selhalo);
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);

  // Aktivita: zákazníci s největším propadem nahoře, pak ti bez aktivity.
  const aktivita = useMemo(() => {
    const zakaznici = souhrny.filter((s) => s.obchodni && s.zakazky30 !== null);
    return {
      aktivnich: zakaznici.filter((s) => s.aktivita === "aktivni").length,
      celkem: zakaznici.length,
      pozor: zakaznici.filter((s) => s.aktivita === "klesa" || s.aktivita === "neaktivni")
        .sort((a, b) => (b.zakazkyPred30 ?? 0) - (a.zakazkyPred30 ?? 0)).slice(0, 6),
      nej: [...zakaznici].sort((a, b) => (b.zakazky30 ?? 0) - (a.zakazky30 ?? 0)).slice(0, 6).filter((s) => (s.zakazky30 ?? 0) > 0),
      zakazek: zakaznici.reduce((a, s) => a + (s.zakazky30 ?? 0), 0),
      pred: zakaznici.reduce((a, s) => a + (s.zakazkyPred30 ?? 0), 0),
    };
  }, [souhrny]);
  const trend = zmena(aktivita.zakazek, aktivita.pred);

  return (
    <>
      {selhalo.length > 0 && (
        <div className="ow-alert" role="status">
          <span>Nenačetlo se: <b>{selhalo.join(", ")}</b>. Čísla, která na tom závisí, jsou označená jako nedostupná.</span>
          <button type="button" className="ow-btn" data-maly onClick={() => void data.obnov()}>Zkusit znovu</button>
        </div>
      )}

      <div className="ow-kpis">
        <Kpi nazev="MRR" nacitam={prvni} neni={c.mrr === null ? "Nedostupné" : null} hodnota={kc(c.mrr ?? 0)}
          napoveda="Součet měsíčních cen servisů s aktivní platbou. Bez interních, testovacích a vypnutých servisů. Provize se nezapočítávají."
          poznamka="opakovaný měsíční příjem z tarifů" href={sestavHash({ sekce: "penize", cast: "ekonomika" })} />
        <Kpi nazev={`Přijato za ${MESIC}`} nacitam={prvni} neni={c.prijato === null ? "Nedostupné" : null} hodnota={kc(c.prijato ?? 0)}
          napoveda="Platby zapsané jako přijaté za aktuální kalendářní měsíc. Vystavená faktura sama o sobě příjem není."
          poznamka={c.ocekavano ? `z ${kc(c.ocekavano)} očekávaných` : "žádné očekávané platby"} href={sestavHash({ sekce: "penize", cast: "platby" })} />
        <Kpi nazev="Provozní výsledek" nacitam={prvni} neni="Chybí náklady" hodnota={null}
          napoveda="Přijaté platby minus provozní náklady za měsíc. Náklady se zatím neevidují, proto výsledek nejde spočítat."
          poznamka="evidence nákladů přijde s Ekonomikou" href={sestavHash({ sekce: "penize", cast: "ekonomika" })} />
        <Kpi nazev="Platící servisy" nacitam={prvni} neni={c.platicich === null ? "Nedostupné" : null} hodnota={c.platicich ?? 0}
          napoveda="Servisy s aktivní měsíční platbou. Bez interních, testovacích a vypnutých."
          poznamka={c.zkusebnich > 0 ? `+ ${c.zkusebnich} ve zkušebním období` : "žádný ve zkušebním období"} href={sestavHash({ sekce: "servisy", parametry: { pohled: "platici" } })} />
      </div>

      <div className="ow-sec"><h2>K vyřízení</h2>{!prvni && ukoly.length > 0 && <span className="ow-num">{ukoly.length}</span>}</div>
      <div className="ow-box">
        {prvni ? [0, 1, 2].map((i) => <div className="ow-row" key={i}><Skelet sirka={56} /><div className="ow-row-text"><Skelet sirka={220 + i * 40} /></div></div>)
          : ukoly.length === 0 ? <Prazdno nadpis="Nic nečeká">Žádná platba, rozhodnutí ani chyba, která by vás potřebovala.</Prazdno>
          : (vse ? ukoly : ukoly.slice(0, STROP)).map((u) => (
            <a key={u.klic} className="ow-row" href={sestavHash(u.cil)}>
              <span className="ow-druh"><Stav ton={u.ton}>{""}</Stav><span>{u.druh}</span></span>
              <span className="ow-row-text"><b>{u.text}</b><small>{u.detail}</small></span>
              {u.stari && <span className="ow-row-stari">{u.stari}</span>}
              <span className="ow-btn" data-maly aria-hidden="true">{u.akce}</span>
            </a>
          ))}
        {!prvni && ukoly.length > STROP && (
          <button type="button" className="ow-row ow-vic" onClick={() => setVse((v) => !v)}>{vse ? "Zobrazit jen nejdůležitější" : `Zobrazit všech ${ukoly.length}`}</button>
        )}
      </div>

      <div className="ow-sec">
        <h2>Aktivita zákazníků</h2>
        {data.zakazky && <span>{sklonuj(aktivita.zakazek, "nová zakázka", "nové zakázky", "nových zakázek")} za 30 dní{trend && <> · <span className="ow-trend" data-smer={trend.smer}>{trend.text}</span></>}{!data.zakazky.uplne && " · neúplné"}</span>}
        <a href={sestavHash({ sekce: "servisy", parametry: { razeni: "zakazky" } })}>Všechny servisy</a>
      </div>
      {prvni ? <div className="ow-box"><div className="ow-row"><Skelet sirka={260} /></div><div className="ow-row"><Skelet sirka={200} /></div></div>
        : !data.zakazky ? <div className="ow-box"><Prazdno nadpis="Aktivita není k dispozici">Zakázky servisů se nepodařilo načíst.</Prazdno></div>
        : aktivita.celkem === 0 ? <div className="ow-box"><Prazdno nadpis="Zatím žádní zákazníci" /></div>
        : (
          <div className="ow-grid">
            <div className="ow-box" style={{ gridColumn: "span 6" }}>
              <div className="ow-box-hlava">Vyžadují pozornost <span>{aktivita.pozor.length === 0 ? "" : "pokles nebo žádná zakázka za 30 dní"}</span></div>
              {aktivita.pozor.length === 0 ? <Prazdno nadpis="Všichni pracují">{aktivita.aktivnich} z {aktivita.celkem} zákazníků založilo za 30 dní zakázku.</Prazdno>
                : aktivita.pozor.map((s) => <RadekAktivity key={s.id} s={s} />)}
            </div>
            <div className="ow-box" style={{ gridColumn: "span 6" }}>
              <div className="ow-box-hlava">Nejaktivnější <span>zakázky za 30 dní</span></div>
              {aktivita.nej.length === 0 ? <Prazdno nadpis="Žádná zakázka za 30 dní" /> : aktivita.nej.map((s) => <RadekAktivity key={s.id} s={s} />)}
            </div>
          </div>
        )}
    </>
  );
}

function RadekAktivity({ s }: { s: SouhrnServisu }) {
  const t = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  return (
    <a className="ow-row" href={sestavHash({ sekce: "servisy", servis: s.id })} style={{ minHeight: 38 }}>
      <span className="ow-row-text"><b>{s.nazev}</b></span>
      {t && <span className="ow-trend" data-smer={t.smer}>{t.text}</span>}
      <span className="ow-num" style={{ width: 36, textAlign: "right", fontWeight: 550 }}>{s.zakazky30}</span>
    </a>
  );
}
