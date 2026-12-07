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
import { Kpi, Prazdno, Skelet } from "../ui";
import { useZdrojePrijmu } from "../finance/zdrojePrijmu";

export function Ekonomika({ data, souhrny }: { data: AdminData; souhrny: SouhrnServisu[] }) {
  const prvni = data.nacitam && !data.nacteno;
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);
  const platici = useMemo(() => souhrny.filter((s) => s.obchod === "platici").sort((a, b) => (b.cenaMesicne ?? 0) - (a.cenaMesicne ?? 0)), [souhrny]);
  const mrr = c.mrr ?? 0;
  const zdroje = useZdrojePrijmu(data);
  const z = zdroje.data;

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

      <div className="ow-sec"><h2>Zdroje příjmů</h2><span>posledních 12 měsíců{z ? ` od ${z.od.split("-").reverse().join(". ").replace(/^0/, "")}` : ""} · každý zdroj zvlášť, nesčítají se</span></div>
      <div className="ow-box">
        {zdroje.chyba ? <Prazdno nadpis="Zdroje příjmů se nepodařilo načíst">{zdroje.chyba}</Prazdno>
          : !z ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div>
          : (
            <div className="ow-tabulka-obal" style={{ border: 0 }}><table className="ow-tabulka">
              <thead><tr><th>Zdroj</th><th className="ow-r">Částka</th><th data-desktop>Základ</th><th data-desktop>Data</th></tr></thead>
              <tbody>
                <tr><td><b>Předplatné a doplňky</b><div className="ow-dim">faktury Jobi → servis, položky předplatné a doplatek</div></td><td className="ow-r ow-num">{kc(z.faktury.predplatne)}</td><td data-desktop>vyfakturováno (podle data vystavení)</td><td data-desktop className="ow-dim">{z.faktury.pocetFaktur} {z.faktury.pocetFaktur === 1 ? "faktura" : z.faktury.pocetFaktur >= 2 && z.faktury.pocetFaktur <= 4 ? "faktury" : "faktur"}, bez storen</td></tr>
                <tr><td><b>Jednorázové služby</b><div className="ow-dim">položky jednorázových faktur</div></td><td className="ow-r ow-num">{kc(z.faktury.jednorazove)}</td><td data-desktop>vyfakturováno</td><td data-desktop className="ow-dim">{z.cekaNaFakturu.pocet ? `${kc(z.cekaNaFakturu.castka)} čeká na příští fakturu (${z.cekaNaFakturu.pocet}×)` : "nic nečeká na fakturu"}</td></tr>
                <tr><td><b>Opravné doklady</b><div className="ow-dim">dobropisy snižují vyfakturované</div></td><td className="ow-r ow-num">{kc(z.faktury.opravy)}</td><td data-desktop>vyfakturováno</td><td data-desktop className="ow-dim">–</td></tr>
                <tr><td><b>Měsíční platby bez faktury</b><div className="ow-dim">ruční evidence plateb servisů</div></td><td className="ow-r ow-num">{kc(z.evidence.castka)}</td><td data-desktop>přijato (podle data zápisu)</td><td data-desktop className="ow-dim">{z.evidence.pocet} {z.evidence.pocet === 1 ? "platba" : z.evidence.pocet >= 2 && z.evidence.pocet <= 4 ? "platby" : "plateb"}, bez zrcadlových řádků faktur</td></tr>
                <tr><td><b>Provize ze zakázek</b><div className="ow-dim">servis → majitel aplikace, mimo tržby Jobi a MRR</div></td><td className="ow-r ow-num">{kc(z.provize.vzniklo)}</td><td data-desktop>vyúčtováno · vyplaceno {kc(z.provize.vyplaceno)}</td><td data-desktop className="ow-dim">{z.provize.vyuctovani} vyúčtování, {z.provize.servisu} {z.provize.servisu === 1 ? "servis" : "servisy"}{z.provize.zInternich ? ` · ${kc(z.provize.zInternich)} z interního servisu` : ""}</td></tr>
              </tbody>
            </table></div>
          )}
      </div>
      <details className="ow-definice">
        <summary>Proč se zdroje nesčítají</summary>
        <ul>
          <li>Faktury se počítají akruálně (kdy vznikl nárok), ruční evidence podle data zápisu platby. Sečíst je by míchalo dvě různé věci; peněžní tok po měsících je v Platbách (Přijato v období).</li>
          <li>Moduly a doplňky jsou na fakturách v položkách předplatného (cena tarifu se počítá včetně doplňků) – samostatný řádek přibude, až budou položky doplňků označené zvlášť (návrh v docs/OWNER_2.md).</li>
          <li>Provize jsou procento z cen zakázek servisu, které servis vyplácí majiteli aplikace. Nejsou to tržby Jobi za software, proto nejsou v MRR ani v tržbách. Jestli je má Ekonomika vést jako příjem Jobi, je rozhodnutí majitele.</li>
          <li>Interní a testovací servisy se do tržeb nepočítají; provize se ukazují vždy (údaj „z interního servisu“).</li>
        </ul>
      </details>
    </>
  );
}
