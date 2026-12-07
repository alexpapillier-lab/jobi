/** Ekonomika → Ziskovost servisů: příjmy, přímé náklady (doložené / odhad), příspěvek, alokace sdílených, výsledek. */
import { useMemo } from "react";
import type { AdminData } from "../data";
import { cislo, kc } from "../format";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Skelet } from "../ui";
import { sestavPovinnosti } from "../finance/model";
import { mesiceObdobi, type Obdobi, type Ziskovost as RadekZ } from "./model";
import { servisyEkonomiky, sestavZiskovost, doDneska, type useEkonomikaObdobi } from "./vypocet";
import { Hero, Info, kcPresne, procento } from "./prvky";

type Stav = ReturnType<typeof useEkonomikaObdobi>;
const FILTRY = [{ id: "vse", nazev: "Platící" }, { id: "ztrata", nazev: "Ztrátové" }, { id: "spotreba", nazev: "Vysoká spotřeba" }, { id: "interni", nazev: "Interní" }, { id: "vsechny", nazev: "Všechny" }] as const;
const RAZENI = { nazev: (r: RadekZ) => r.nazev, prijmy: (r: RadekZ) => r.prijmy, prime: (r: RadekZ) => r.primeDolozene + r.primeOdhad.celkem, prispevek: (r: RadekZ) => r.prispevek, marze: (r: RadekZ) => r.marze ?? -Infinity, vysledek: (r: RadekZ) => r.vysledek, sms: (r: RadekZ) => r.smsVyuziti ?? -1 } as const;
type Razeni = keyof typeof RAZENI;
export const vysokaSpotreba = (r: RadekZ) => (r.smsVyuziti !== null && r.smsVyuziti > 1) || (r.prijmy > 0 && r.primeOdhad.celkem / r.prijmy > 0.3);

export function useZiskovost(data: AdminData, o: Obdobi, stav: Stav) {
  const { fin, ek, spot, dnes } = stav;
  return useMemo(() => {
    if (!fin.data || !ek.data || !spot.data) return null;
    const oMan = doDneska(o, dnes);
    const povinnosti = sestavPovinnosti(fin.data, mesiceObdobi(oMan), dnes);
    return sestavZiskovost({ servisy: servisyEkonomiky(data, ek.data, oMan), povinnosti, jednorazove: ek.data.jednorazove, vyuctovani: ek.data.vyuctovani, naklady: ek.data.naklady, spotreba: spot.data, sazby: ek.data.sazby, o: oMan });
  }, [fin.data, ek.data, spot.data, data, o, dnes]);
}

export function Ziskovost({ data, cesta, o, stav }: { data: AdminData; cesta: Cesta; o: Obdobi; stav: Stav }) {
  const par = cesta.parametry ?? {};
  const filtr = FILTRY.some((f) => f.id === par.f) ? par.f! : "vse";
  const raz: Razeni = (par.r ?? "").replace(/^-/, "") in RAZENI ? ((par.r ?? "").replace(/^-/, "") as Razeni) : "vysledek";
  // Výchozí: výsledek vzestupně (ztrátové nahoře). „-“ = sestupně.
  const sestupne = (par.r ?? "").startsWith("-");
  const smer = sestupne ? -1 : 1;
  const dotaz = (par.q ?? "").trim().toLowerCase();
  const z = useZiskovost(data, o, stav);
  const mesicu = mesiceObdobi(doDneska(o, stav.dnes)).length;
  const zaklad = useMemo(() => (z ? z.radky.filter((r) => r.prijmy > 0 || r.primeDolozene > 0 || r.primeOdhad.celkem > 0) : []), [z]);
  const radky = useMemo(() => {
    const f = zaklad.filter((r) => filtr === "vsechny" ? true : filtr === "interni" ? r.interni : !r.interni && (filtr === "vse" ? r.prijmy > 0 : filtr === "ztrata" ? r.vysledek < 0 || r.prispevek < 0 : vysokaSpotreba(r)))
      .filter((r) => !dotaz || r.nazev.toLowerCase().includes(dotaz));
    const k = RAZENI[raz];
    return [...f].sort((a, b) => { const x = k(a), y = k(b); return (typeof x === "string" ? x.localeCompare(y as string, "cs") : (x as number) - (y as number)) * smer; });
  }, [zaklad, filtr, dotaz, raz, smer]);
  const platici = zaklad.filter((r) => !r.interni && r.prijmy > 0);
  const ztratove = platici.filter((r) => r.vysledek < 0 || r.prispevek < 0);
  const spotreba = platici.filter(vysokaSpotreba);
  const prispevek = platici.reduce((s, r) => s + r.prispevek, 0);
  const prijmy = platici.reduce((s, r) => s + r.prijmy, 0);
  const odhad = zaklad.reduce((s, r) => s + r.primeOdhad.celkem, 0);
  const chybiSazby = [...new Set(zaklad.flatMap((r) => r.primeOdhad.chybiSazby))];
  const odhademSlozeni = platici.some((r) => r.slozeniOdhadem);
  const th = (k: Razeni, nazev: string, r = true, desk = false) => (
    <th className={r ? "r" : undefined} data-desktop={desk ? "" : undefined} aria-sort={raz === k ? (smer === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => nastavParametry(cesta, { r: raz === k ? (sestupne ? k : `-${k}`) : k === "nazev" || k === "vysledek" || k === "marze" || k === "prispevek" ? k : `-${k}` })}>{nazev}{raz === k ? (smer === 1 ? " ↑" : " ↓") : ""}</button>
    </th>
  );
  if (stav.spot.nenasazeno) return <div className="ek-karta"><div className="ek-prazdno"><b>Spotřeba servisů na tomto serveru ještě není</b>Ziskovost potřebuje agregaci owner_spotreba_servisu (migrace 20261219130000). Lokálně a v ukázce funguje.</div></div>;
  if (stav.spot.chyba) return <div className="ek-karta"><div className="ek-prazdno"><b>Spotřebu se nepodařilo načíst</b>{stav.spot.chyba}</div></div>;

  return (
    <>
      <div className="ek-hero">
        <Hero nazev="Příspěvek platících servisů" barva="var(--ek-prijem)" hodnota={z ? kc(prispevek) : <Skelet sirka={110} />} ton={z && prispevek < 0 ? "problem" : undefined}
          pata={z ? <span>{procento(prijmy > 0 ? prispevek / prijmy : null, 1)} z příjmů {kc(prijmy)}</span> : null}
          info={<Info nadpis="Příspěvek na úhradu"><p>Příjmy servisu (předepsané předplatné, jednorázové služby, vyúčtované provize externích servisů) minus jeho přímé náklady – doložené i odhadnuté ze spotřeby. Z příspěvku se platí sdílené náklady (hosting, účetní, vývoj…).</p></Info>} />
        <Hero nazev="Ztrátové servisy" hodnota={z ? cislo(ztratove.length) : <Skelet sirka={40} />} ton={ztratove.length ? "problem" : "ok"} href={sestavHash({ ...cesta, parametry: { ...par, f: "ztrata" } })}
          pata={z ? <span>{ztratove.length ? `celkem ${kc(ztratove.reduce((s, r) => s + Math.min(0, r.vysledek), 0))}` : "žádný servis není ve ztrátě"}</span> : null}
          info={<Info nadpis="Ztrátový servis"><p>Výsledek po přidělení sdílených nákladů je záporný, nebo už příspěvek (před sdílenými) je záporný.</p></Info>} />
        <Hero nazev="Vysoká spotřeba" hodnota={z ? cislo(spotreba.length) : <Skelet sirka={40} />} ton={spotreba.length ? undefined : "ok"} href={sestavHash({ ...cesta, parametry: { ...par, f: "spotreba" } })}
          pata={<span>SMS nad kvótou tarifu nebo odhad &gt; 30 % příjmů</span>} />
        <Hero nazev="Sdílené náklady" hodnota={z ? kc(z.sdileny.celkem) : <Skelet sirka={110} />}
          pata={z ? <span>alokováno {kc(z.sdileny.alokovano)} · {z.sdileny.klic}</span> : null}
          info={<Info nadpis="Přidělení sdílených nákladů" vpravo><p>Sdílené = doložené náklady období bez přiřazeného servisu. Odhady přímých nákladů ({kc(odhad)}) se od nich nejdřív odečtou – jsou to tytéž peníze (např. faktura Twilia).</p><p>Zbytek se rozdělí rovným dílem mezi platící servisy. Je to manažerský klíč, ne přesné náklady – proto je ve sloupci zvlášť.</p></Info>} />
      </div>
      {z && (z.sdileny.odhadyNadSdilenymi || chybiSazby.length > 0 || odhademSlozeni || z.sdileny.nepriirazeno > 0) && (
        <div className="ek-upozorneni">
          {z.sdileny.odhadyNadSdilenymi && <div data-ton="pozor"><span>Odhady přímých nákladů ({kc(z.sdileny.odhadyCelkem)}) jsou vyšší než evidované sdílené náklady ({kc(z.sdileny.celkem)}). Nejspíš chybí v evidenci faktura dodavatele (Twilio), nebo jsou sazby vysoké.</span><a className="ow-btn" data-maly href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady" } })}>Náklady</a></div>}
          {chybiSazby.length > 0 && <div data-ton="pozor"><span>Chybí sazba pro odhad: {chybiSazby.join(", ")}. Tyto části přímých nákladů se nepočítají.</span><a className="ow-btn" data-maly href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady", n: "sazby" } })}>Sazby</a></div>}
          {odhademSlozeni && <div data-ton="klid"><span>Rozdělení příjmu na tarif a moduly je u části servisů podle dnešního složení předplatného (období začíná před historií cen, nebo se v něm cena měnila). Celkový příjem je přesný.</span></div>}
          {z.sdileny.nepriirazeno > 0 && <div data-ton="klid"><span>Nepřiřazené sdílené náklady {kc(z.sdileny.nepriirazeno)} – v období není žádný platící servis.</span></div>}
        </div>
      )}

      <div className="ek-lista" style={{ marginTop: 14 }}>
        {FILTRY.map((f) => <button key={f.id} type="button" className="ek-chip" aria-pressed={filtr === f.id} onClick={() => nastavParametry(cesta, { f: f.id === "vse" ? null : f.id })}>{f.nazev}{f.id === "ztrata" && ztratove.length ? <b>{ztratove.length}</b> : f.id === "spotreba" && spotreba.length ? <b>{spotreba.length}</b> : null}</button>)}
        <input className="ow-input" type="search" placeholder="Hledat servis…" defaultValue={par.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} aria-label="Hledat servis" />
        <span className="ek-vpravo ow-dim" style={{ fontSize: 12 }}>{mesicu} {mesicu === 1 ? "měsíc" : mesicu < 5 ? "měsíce" : "měsíců"} · <span className="ek-odhad">odhad</span> = ze spotřeby × sazba</span>
      </div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ek-tab">
          <thead><tr>
            {th("nazev", "Servis", false)}{th("prijmy", "Příjmy")}{th("prime", "Přímé náklady")}{th("prispevek", "Příspěvek")}{th("marze", "Marže", true, true)}
            <th className="r" data-desktop>Sdílené <Info nadpis="Sdílené" vpravo><p>Podíl sdílených nákladů po odečtení odhadů, rovným dílem mezi platící servisy.</p></Info></th>
            {th("vysledek", "Výsledek")}{th("sms", "SMS / kvóta", true, true)}<th className="r" data-desktop>Přijato</th>
          </tr></thead>
          <tbody>
            {!z ? <tr><td colSpan={9}><div style={{ padding: 16 }}><Skelet sirka={320} /></div></td></tr>
              : radky.length === 0 ? <tr><td colSpan={9}><div className="ek-prazdno"><b>{filtr === "ztrata" ? "Žádný ztrátový servis" : "Nic neodpovídá filtru"}</b></div></td></tr>
              : radky.map((r) => {
                const prime = r.primeDolozene + r.primeOdhad.celkem;
                const zaklad = r.tarif + r.moduly + Math.max(0, r.individualni) + r.jednorazove + r.provize || 1;
                const seg = r.spotreba ? r.spotreba.smsOdchoziSegmenty + r.spotreba.smsOdchoziBezRezervace : 0;
                return (
                  <tr key={r.serviceId} data-ztrata={r.vysledek < 0 ? "" : undefined} onClick={() => { window.location.hash = sestavHash({ sekce: "servisy", servis: r.serviceId }); }} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") window.location.hash = sestavHash({ sekce: "servisy", servis: r.serviceId }); }}>
                    <td className="ow-nazev"><a href={sestavHash({ sekce: "servisy", servis: r.serviceId })} onClick={(e) => e.stopPropagation()}>{r.nazev}</a><span className="ek-pod">{r.interni ? "interní · mimo výsledek" : `tarif ${kc(r.tarif)} · moduly ${kc(r.moduly)}${Math.abs(r.individualni) >= 1 ? ` · úprava ${kc(r.individualni)}` : ""}${r.slozeniOdhadem ? " (rozdělení ≈)" : ""}`}</span></td>
                    <td className="r"><b>{kc(r.prijmy)}</b>{(r.jednorazove > 0 || r.provize > 0) && <span className="ek-pod">{r.jednorazove > 0 ? `jednoráz. ${kc(r.jednorazove)}` : ""}{r.jednorazove > 0 && r.provize > 0 ? " · " : ""}{r.provize > 0 ? `provize ${kc(r.provize)}` : ""}</span>}
                      <span className="ek-slozeni" aria-hidden="true"><i style={{ width: `${(r.tarif / zaklad) * 100}%` }} /><i style={{ width: `${((r.moduly + Math.max(0, r.individualni)) / zaklad) * 100}%` }} /><i style={{ width: `${((r.jednorazove + r.provize) / zaklad) * 100}%` }} /></span>
                    </td>
                    <td className="r">{prime === 0 ? <span className="ow-dim">0 Kč</span> : <>{r.primeDolozene > 0 && <span>{kc(r.primeDolozene)}</span>}{r.primeOdhad.celkem > 0 && <span className={r.primeDolozene > 0 ? "ek-pod ek-odhad" : "ek-odhad"} title={`SMS ${kcPresne(r.primeOdhad.sms ?? 0)}, příchozí ${kcPresne(r.primeOdhad.prichozi ?? 0)}, čísla ${kcPresne(r.primeOdhad.cisla ?? 0)}, úložiště ${kcPresne(r.primeOdhad.uloziste ?? 0)}`}>{kc(r.primeOdhad.celkem)}</span>}{r.primeDolozene > 0 && <span className="ek-pod">doloženo</span>}</>}</td>
                    <td className={`r${r.prispevek < 0 ? " zaporne" : ""}`}>{kc(r.prispevek)}</td>
                    <td className={`r${(r.marze ?? 0) < 0 ? " zaporne" : ""}`} data-desktop>{procento(r.marze)}</td>
                    <td className="r ow-dim" data-desktop>{r.sdilene ? `− ${kc(r.sdilene)}` : "–"}</td>
                    <td className={`r${r.vysledek < 0 ? " zaporne" : ""}`}><b>{r.interni ? <span className="ow-dim">–</span> : kc(r.vysledek)}</b></td>
                    <td className="r" data-desktop>{r.smsVyuziti !== null ? <span className="ek-meridlo" data-ton={r.smsVyuziti > 1 ? "problem" : r.smsVyuziti > 0.8 ? "pozor" : undefined} title={`${cislo(seg)} odchozích segmentů za období`}><span><i style={{ width: `${Math.min(100, r.smsVyuziti * 100)}%` }} /></span>{Math.round(r.smsVyuziti * 100)} %</span> : seg ? <span className="ow-dim">{cislo(seg)} seg.</span> : <span className="ow-dim">–</span>}</td>
                    <td className={`r${r.prijato < r.prijmy - r.jednorazove - r.provize - 0.5 ? " ow-dim" : ""}`} data-desktop>{kc(r.prijato)}</td>
                  </tr>
                );
              })}
          </tbody>
          {z && radky.length > 1 && (
            <tfoot><tr>
              <td>{radky.length} servisů</td><td className="r">{kc(radky.reduce((s, r) => s + r.prijmy, 0))}</td><td className="r">{kc(radky.reduce((s, r) => s + r.primeDolozene + r.primeOdhad.celkem, 0))}</td>
              <td className="r">{kc(radky.reduce((s, r) => s + r.prispevek, 0))}</td><td data-desktop /><td className="r" data-desktop>{kc(radky.reduce((s, r) => s + r.sdilene, 0))}</td>
              <td className="r">{kc(radky.filter((r) => !r.interni).reduce((s, r) => s + r.vysledek, 0))}</td><td data-desktop /><td className="r" data-desktop>{kc(radky.reduce((s, r) => s + r.prijato, 0))}</td>
            </tr></tfoot>
          )}
        </table>
      </div>
      <details className="ow-definice" style={{ marginTop: 10 }}>
        <summary>Jak číst ziskovost</summary>
        <ul>
          <li><b>Doložené</b> přímé náklady = evidované náklady s přiřazeným servisem. <b>Odhad</b> (≈) = spotřeba × sazba dodavatele. <b>Přidělené sdílené</b> = manažerský klíč. Nepřiřazené zůstávají v Přehledu.</li>
          <li>SMS se počítají po účtovacích jednotkách (segmentech), příchozí zvlášť. Kvóta je ze sms nároku tarifu a balíčků za měsíc.</li>
          <li>Přijato = kolik z předepsaného za tyto měsíce už servis zaplatil (pomůže odlišit ztrátu od dluhu).</li>
        </ul>
      </details>
    </>
  );
}
