/**
 * Ekonomika – první etapa ukazuje jen to, co má skutečný zdroj dat: příjmy
 * z tarifů. Náklady se zatím neevidují, takže výsledek ani marže se
 * nepočítají (žádná falešná nula). Evidence nákladů je návrh v docs/OWNER_2.md.
 */
import { useMemo } from "react";
import { cisla, type SouhrnServisu } from "../prehled";
import { sestavHash } from "../smerovani";
import type { AdminData } from "../data";
import { kc } from "../format";
import { Kpi, Prazdno } from "../ui";

export function Ekonomika({ data, souhrny }: { data: AdminData; souhrny: SouhrnServisu[] }) {
  const prvni = data.nacitam && !data.nacteno;
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);
  const platici = useMemo(() => souhrny.filter((s) => s.obchod === "platici").sort((a, b) => (b.cenaMesicne ?? 0) - (a.cenaMesicne ?? 0)), [souhrny]);
  const mrr = c.mrr ?? 0;

  return (
    <>
      <div className="ow-head"><div><h1>Ekonomika</h1><p>Kolik Jobi vydělává. Náklady a provozní výsledek přibudou s evidencí nákladů.</p></div></div>
      <div className="ow-kpis">
        <Kpi nazev="MRR" nacitam={prvni} neni={c.mrr === null ? "Nedostupné" : null} hodnota={kc(mrr)} napoveda="Součet měsíčních cen servisů s aktivní platbou, bez interních a testovacích. Provize se nezapočítávají." poznamka={`ARR ${kc(mrr * 12)}`} />
        <Kpi nazev="Přijato tento měsíc" nacitam={prvni} neni={c.prijato === null ? "Nedostupné" : null} hodnota={kc(c.prijato ?? 0)} napoveda="Platby zapsané jako přijaté za aktuální kalendářní měsíc." poznamka={c.ocekavano ? `zbývá ${kc(Math.max(0, c.ocekavano - (c.prijato ?? 0)))}` : ""} href={sestavHash({ sekce: "penize", cast: "platby" })} />
        <Kpi nazev="Náklady" neni="Neevidují se" hodnota={null} napoveda="Provozní náklady (Twilio, Supabase, domény…). Evidence zatím neexistuje." poznamka="ruční evidence – druhá etapa" />
        <Kpi nazev="Provozní výsledek" neni="Chybí náklady" hodnota={null} napoveda="Přijaté platby minus náklady. Bez evidence nákladů nejde spočítat." poznamka="marže se dopočítá z nákladů" />
      </div>

      <div className="ow-sec"><h2>Příjem podle servisů</h2><span>měsíční cena platících zákazníků</span></div>
      <div className="ow-box">
        {platici.length === 0 ? <Prazdno nadpis={prvni ? "Načítám…" : "Žádný platící servis"} />
          : platici.map((s) => (
            <a key={s.id} className="ow-row" href={sestavHash({ sekce: "servisy", servis: s.id })} style={{ minHeight: 38 }}>
              <span className="ow-row-text"><b>{s.nazev}</b></span>
              <span className="ow-podil" aria-hidden="true"><i style={{ width: `${mrr > 0 ? Math.round(((s.cenaMesicne ?? 0) / mrr) * 100) : 0}%` }} /></span>
              <span className="ow-dim ow-num" style={{ width: 44, textAlign: "right" }}>{mrr > 0 ? Math.round(((s.cenaMesicne ?? 0) / mrr) * 100) : 0} %</span>
              <span className="ow-num" style={{ width: 88, textAlign: "right", fontWeight: 550 }}>{kc(s.cenaMesicne ?? 0)}</span>
            </a>
          ))}
      </div>
    </>
  );
}
