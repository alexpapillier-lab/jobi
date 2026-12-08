/**
 * Peníze → Platby: finanční centrum nad jedním logickým záznamem
 * „povinnost servisu za měsíc“ (finance/model.ts).
 *
 * Záložky: Přehled (KPI + seznam s rychlými pohledy), Roční historie (servis × měsíc),
 * Pohledávky (stáří, platební morálka, ruční upomínka), Původní evidence (beze změny).
 * Období (měsíc / rok / vlastní) mění všechny ukazatele i seznamy najednou.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AdminData } from "../data";
import { datum, kc, cislo } from "../format";
import { Kpi, Neni, Prazdno, Skelet, Stav } from "../ui";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { PlatbyServisuPanel } from "../../pages/Settings/PlatbyServisuPanel";
import { jeDemo } from "../demoRezim";
import { useFinance, odMesice } from "../finance/data";
import { TON_POVINNOSTI, useZapisPlatby } from "../finance/kontext";
import {
  POHLEDY, POPIS_KOSE, POPIS_POVINNOSTI, mesicZData, mesiceRoku, moralka, odpovidaPohledu, posunMesic, prijatoVObdobi, sestavPovinnosti,
  souhrnPovinnosti, stariPohledavek, type Kos, type Mesic, type Pohled, type Povinnost, type StavPovinnosti, type Vstup,
} from "../finance/model";
import { zkopirovat } from "../../lib/schranka";

const ZOBRAZENI = [
  { id: "prehled", nazev: "Přehled" },
  { id: "rocni", nazev: "Roční historie" },
  { id: "pohledavky", nazev: "Pohledávky" },
  { id: "puvodni", nazev: "Původní evidence" },
] as const;
type Zobrazeni = (typeof ZOBRAZENI)[number]["id"];

const NAZVY_MESICU = ["leden", "únor", "březen", "duben", "květen", "červen", "červenec", "srpen", "září", "říjen", "listopad", "prosinec"];
const nazevMesice = (m: Mesic) => { const [r, mm] = m.split("-").map(Number); return `${NAZVY_MESICU[mm - 1]} ${r}`; };
const kratkyMesic = (m: Mesic) => NAZVY_MESICU[Number(m.slice(5)) - 1].slice(0, 3);

/** Období z parametru „o“: „2026-12“ měsíc, „2026“ rok, „2026-09_2026-12“ vlastní. */
type Obdobi = { druh: "mesic" | "rok" | "vlastni"; od: Mesic; do: Mesic };
function parseObdobi(o: string | undefined, dnes: Date): Obdobi {
  const tento = mesicZData(dnes);
  if (o && /^\d{4}$/.test(o)) return { druh: "rok", od: `${o}-01`, do: `${o}-12` };
  const v = o?.match(/^(\d{4}-\d{2})_(\d{4}-\d{2})$/);
  if (v && v[1] <= v[2]) return { druh: "vlastni", od: v[1], do: v[2] };
  if (o && /^\d{4}-(0[1-9]|1[0-2])$/.test(o)) return { druh: "mesic", od: o, do: o };
  return { druh: "mesic", od: tento, do: tento };
}
const mesiceObdobi = (o: Obdobi) => { const out: Mesic[] = []; for (let m = o.od; m <= o.do && out.length < 60; m = posunMesic(m, 1)) out.push(m); return out; };
const zacatek = (m: Mesic) => { const [r, mm] = m.split("-").map(Number); return new Date(r, mm - 1, 1); };
const popisObdobi = (o: Obdobi) => o.druh === "mesic" ? nazevMesice(o.od) : o.druh === "rok" ? `rok ${o.od.slice(0, 4)}` : `${nazevMesice(o.od)} – ${nazevMesice(o.do)}`;

const PORADI: Record<StavPovinnosti, number> = { po_splatnosti: 0, k_overeni: 1, castecne: 2, ceka_splatnost: 3, zaplaceno: 4, nedostupne: 5, bez_povinnosti: 6 };

export function Platby({ cesta, data }: { cesta: Cesta; data: AdminData }) {
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const par = cesta.parametry ?? {};
  const zobrazeni: Zobrazeni = ZOBRAZENI.some((z) => z.id === par.z) ? (par.z as Zobrazeni) : "prehled";
  const obdobi = parseObdobi(par.o, dnes);
  const rokHistorie = Number(par.rok) || dnes.getFullYear();
  const od = [odMesice(Number(obdobi.od.slice(0, 4)), dnes), odMesice(rokHistorie, dnes), obdobi.od].sort()[0];
  const { zmena } = useZapisPlatby();
  const fin = useFinance(data, od);
  // Po zápisu platby obnovit podklady (formulář je sdílený, zápis může přijít odkudkoli).
  const [posledniZmena, setPosledniZmena] = useState(zmena);
  if (zmena !== posledniZmena) { setPosledniZmena(zmena); fin.obnov(); }

  const nastav = (z: Record<string, string | null>) => nastavParametry(cesta, z);

  return (
    <>
      <div className="ow-head">
        <div><h1>Platby</h1><p>Co mají servisy zaplatit, co skutečně přišlo a co čeká. Platby Jobi od servisů – ne platby zákazníků servisům.</p></div>
      </div>
      <div className="ow-tabs" role="tablist" aria-label="Zobrazení plateb">
        {ZOBRAZENI.map((z) => <button key={z.id} type="button" role="tab" className="ow-tab" aria-selected={zobrazeni === z.id} aria-pressed={zobrazeni === z.id} onClick={() => nastav({ z: z.id === "prehled" ? null : z.id })}>{z.nazev}</button>)}
      </div>
      {zobrazeni === "puvodni" ? (
        jeDemo() ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Původní evidence pracuje jen s ostrými daty.</Prazdno></div>
          : <><p className="ow-dim" style={{ margin: "0 0 10px" }}>Původní panel beze změny funkcí: nastavení ceny a dne platby, účet pro QR, zkušební připomínka, ruční oprava měsíce.</p><div className="ow-puvodni"><PlatbyServisuPanel /></div></>
      ) : fin.chyba ? (
        <div className="ow-box"><Prazdno nadpis="Platby se nenačetly">{fin.chyba} <button type="button" className="ow-btn" data-maly onClick={fin.obnov}>Zkusit znovu</button></Prazdno></div>
      ) : zobrazeni === "rocni" ? (
        <RocniHistorie v={fin.data} rok={rokHistorie} dnes={dnes} cesta={cesta} />
      ) : zobrazeni === "pohledavky" ? (
        <Pohledavky v={fin.data} dnes={dnes} data={data} />
      ) : (
        <Prehled v={fin.data} obdobi={obdobi} dnes={dnes} cesta={cesta} nacitam={fin.nacitam} />
      )}
    </>
  );
}

function VolbaObdobi({ obdobi, dnes, cesta }: { obdobi: Obdobi; dnes: Date; cesta: Cesta }) {
  const tento = mesicZData(dnes);
  const nastav = (o: string | null) => nastavParametry(cesta, { o });
  const [od, setOd] = useState(obdobi.od), [doM, setDo] = useState(obdobi.do);
  return (
    <div className="ow-obdobi" role="group" aria-label="Období">
      <div className="ow-seg">
        {(["mesic", "rok", "vlastni"] as const).map((d) => (
          <button key={d} type="button" aria-pressed={obdobi.druh === d} onClick={() => nastav(d === "mesic" ? (obdobi.od.slice(0, 4) === tento.slice(0, 4) ? null : obdobi.do) : d === "rok" ? obdobi.od.slice(0, 4) : `${posunMesic(tento, -2)}_${tento}`)}>
            {d === "mesic" ? "Měsíc" : d === "rok" ? "Rok" : "Vlastní"}
          </button>
        ))}
      </div>
      {obdobi.druh !== "vlastni" ? (
        <div className="ow-krok">
          <button type="button" className="ow-btn" data-maly aria-label="Předchozí" onClick={() => nastav(obdobi.druh === "rok" ? String(Number(obdobi.od.slice(0, 4)) - 1) : posunMesic(obdobi.od, -1))}>‹</button>
          <b>{popisObdobi(obdobi)}</b>
          <button type="button" className="ow-btn" data-maly aria-label="Další" onClick={() => nastav(obdobi.druh === "rok" ? String(Number(obdobi.od.slice(0, 4)) + 1) : posunMesic(obdobi.od, 1))}>›</button>
        </div>
      ) : (
        <form className="ow-krok" onSubmit={(e) => { e.preventDefault(); if (od <= doM) nastav(`${od}_${doM}`); }}>
          <input className="ow-input" type="month" value={od} onChange={(e) => setOd(e.target.value)} aria-label="Od měsíce" />
          <span className="ow-dim">–</span>
          <input className="ow-input" type="month" value={doM} onChange={(e) => setDo(e.target.value)} aria-label="Do měsíce" />
          <button type="submit" className="ow-btn" data-maly disabled={!od || !doM || od > doM}>Použít</button>
        </form>
      )}
    </div>
  );
}

function Prehled({ v, obdobi, dnes, cesta, nacitam }: { v: Vstup | null; obdobi: Obdobi; dnes: Date; cesta: Cesta; nacitam: boolean }) {
  const { otevri } = useZapisPlatby();
  const par = cesta.parametry ?? {};
  const pohled: Pohled = POHLEDY.some((p) => p.id === par.p) ? (par.p as Pohled) : "vse";
  const dotaz = (par.q ?? "").trim().toLowerCase();
  const mesice = useMemo(() => mesiceObdobi(obdobi), [obdobi]);
  const pov = useMemo(() => (v ? sestavPovinnosti(v, mesice, dnes) : null), [v, mesice, dnes]);
  // Pohledávky k dnešku (po splatnosti / k ověření) přes celé načtené období, ne jen zvolené.
  const vse = useMemo(() => (v ? sestavPovinnosti(v, mesiceObdobi({ druh: "vlastni", od: posunMesic(mesicZData(dnes), -12), do: mesicZData(dnes) }), dnes) : null), [v, dnes]);
  const s = pov ? souhrnPovinnosti(pov, dnes) : null;
  const k = vse ? souhrnPovinnosti(vse, dnes) : null;
  const cash = v ? prijatoVObdobi(v, zacatek(obdobi.od), zacatek(posunMesic(obdobi.do, 1))) : null;
  const pocty = useMemo(() => {
    const m = {} as Record<Pohled, number>;
    for (const p of POHLEDY) m[p.id] = pov ? pov.filter((x) => odpovidaPohledu(x, p.id, dnes, v?.kredity ?? {})).length : 0;
    return m;
  }, [pov, dnes, v]);
  const radky = useMemo(() => (pov ?? [])
    .filter((x) => odpovidaPohledu(x, pohled, dnes, v?.kredity ?? {}) && (!dotaz || x.nazev.toLowerCase().includes(dotaz) || x.faktura?.cislo.includes(dotaz)))
    .sort((a, b) => PORADI[a.stav] - PORADI[b.stav] || (b.dniPo ?? 0) - (a.dniPo ?? 0) || a.nazev.localeCompare(b.nazev, "cs") || (a.obdobi < b.obdobi ? -1 : 1)), [pov, pohled, dotaz, dnes, v]);
  const ladimNacitani = !v || nacitam;

  return (
    <>
      <VolbaObdobi obdobi={obdobi} dnes={dnes} cesta={cesta} />
      <div className="ow-kpis ow-kpis-5">
        <Kpi nazev="Očekáváno" nacitam={ladimNacitani} hodnota={s ? kc(s.ocekavano) : "–"} napoveda="Součet povinností, které se vztahují ke zvolenému období (měsíční platby a faktury). Interní a testovací servisy se nepočítají. Zahrnuje i ještě nesplatné měsíce období."
          poznamka={s ? `${kc(s.uhrazeno)} uhrazeno · zbývá ${kc(s.zbyva)}` : null} />
        <Kpi nazev="Přijato v období" nacitam={ladimNacitani} hodnota={cash ? kc(cash.celkem) : "–"} napoveda="Peníze, které skutečně přišly ve zvoleném období – bez ohledu na to, ke kterému měsíci patří. Úhrada faktury se počítá jednou (zrcadlový řádek v evidenci se vynechá), použití kreditu není příjem."
          poznamka={cash ? `${cislo(cash.pocet)} plateb${cash.faktury ? ` · ${kc(cash.faktury)} k fakturám` : ""}` : null} />
        <Kpi nazev="Po splatnosti" nacitam={ladimNacitani} hodnota={k ? <span data-ton={k.poSplatnosti.pocet ? "problem" : undefined}>{kc(k.poSplatnosti.castka)}</span> : "–"} napoveda="K dnešku, za posledních 12 měsíců – bez ohledu na zvolené období: nezaplacené povinnosti víc než 3 dny po dni platby (faktury po dni splatnosti), u částečných zbývající část. Nahlášené „Zaplaceno“ je zvlášť v K ověření. Stejnou definici používá Ekonomika."
          poznamka={k ? `${cislo(k.poSplatnosti.pocet)} ${k.poSplatnosti.pocet === 1 ? "položka" : "položek"} · k dnešku` : null} />
        <Kpi nazev="K ověření" nacitam={ladimNacitani} hodnota={k ? kc(k.kOvereni.castka) : "–"} napoveda="Servis klikl „Zaplaceno“, ale platba ještě není zapsaná. Nahlášení není přijatá platba – ověřte ji v bance."
          poznamka={k ? `${cislo(k.kOvereni.pocet)} nahlášení · k dnešku` : null} />
        <Kpi nazev="Míra inkasa" nacitam={ladimNacitani} neni={s && s.miraInkasa === null ? "Nic splatného" : null} hodnota={s?.miraInkasa != null ? `${Math.round(s.miraInkasa * 100)} %` : "–"}
          napoveda="Uhrazeno ÷ očekáváno jen u povinností období, které už jsou splatné (nebo předem uhrazené). Proto se nerovná Přijato ÷ Očekáváno: Očekáváno zahrnuje i ještě nesplatné dny platby a Přijato je peněžní tok podle data příchodu peněz (může obsahovat platby za jiné měsíce)."
          poznamka={s && s.miraInkasa !== null ? `${kc(s.inkaso.uhrazeno)} z ${kc(s.inkaso.ocekavano)} splatných` : k ? `brzy splatné ${kc(k.brzy.castka)} (7 dní)` : null} />
      </div>
      {s && cash && !ladimNacitani && (
        <p className="ow-rovnice" aria-label="Jak spolu čísla souvisí">
          <span><b>Očekáváno</b> {kc(s.ocekavano)} = uhrazeno {kc(s.uhrazeno)} + zbývá {kc(s.zbyva)}</span>
          <span><b>Míra inkasa</b> počítá jen splatné: {kc(s.inkaso.uhrazeno)} ÷ {kc(s.inkaso.ocekavano)}{s.inkaso.nesplatnych ? ` (${cislo(s.inkaso.nesplatnych)} ${s.inkaso.nesplatnych === 1 ? "povinnost ještě není splatná" : "povinností ještě není splatných"})` : ""}</span>
          <span><b>Přijato</b> {kc(cash.celkem)} jsou peníze podle data příchodu{Math.abs(cash.celkem - s.uhrazeno) >= 1 ? " – liší se od „uhrazeno“, protože zahrnuje platby předem či pozdě za jiné měsíce" : ""}</span>
          <span><b>Po splatnosti</b> je k dnešku za 12 měsíců – nezávisí na zvoleném období</span>
        </p>
      )}

      <div className="ow-lista">
        <div className="ow-chips" role="group" aria-label="Rychlé pohledy">
          {POHLEDY.map((p) => (
            <button key={p.id} type="button" className="ow-chip" aria-pressed={pohled === p.id} onClick={() => nastavParametry(cesta, { p: p.id === "vse" ? null : p.id })}>
              {p.nazev}<small>{pov ? cislo(pocty[p.id]) : "…"}</small>
            </button>
          ))}
        </div>
        <input className="ow-input" type="search" value={par.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} placeholder="Hledat servis nebo číslo faktury" aria-label="Hledat v platbách" />
      </div>

      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ow-tabulka-penize" data-karty>
          <thead><tr><th>Servis</th><th>Období</th><th className="ow-r">Očekáváno</th><th className="ow-r">Uhrazeno</th><th className="ow-r" data-desktop>Zbývá</th><th data-desktop>Splatnost</th><th data-desktop>Peníze přišly</th><th>Stav</th><th data-desktop>Doklad</th><th aria-label="Akce" /></tr></thead>
          <tbody>
            {!pov ? Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={10}><Skelet sirka={240} /></td></tr>)
              : radky.length === 0 ? <tr><td colSpan={10}><Prazdno nadpis={pohled === "vse" && !dotaz ? "V období nejsou žádné platební povinnosti" : "Nic neodpovídá"}>{pohled !== "vse" || dotaz ? "Zkuste jiný pohled nebo hledání." : "Žádný servis nemá v tomto období platit."}</Prazdno></td></tr>
              : radky.map((x) => (
                <tr key={x.klic} title={x.duvod} onClick={() => { window.location.hash = sestavHash({ sekce: "servisy", servis: x.serviceId }); }}>
                  <td><a href={sestavHash({ sekce: "servisy", servis: x.serviceId })} onClick={(e) => e.stopPropagation()}><b>{x.nazev}</b></a></td>
                  <td className="ow-num" data-k="Období">{x.obdobi}</td>
                  <td className="ow-r ow-num" data-k="Očekáváno">{x.ocekavano !== null ? kc(x.ocekavano) : <Neni proc={x.duvod} />}</td>
                  <td className="ow-r ow-num" data-k="Uhrazeno">{x.uhrazeno ? kc(x.uhrazeno) : <span className="ow-dim">0</span>}</td>
                  <td className="ow-r ow-num" data-desktop>{x.zbyva ? kc(x.zbyva) : <span className="ow-dim">–</span>}</td>
                  <td className="ow-num" data-desktop>{x.splatnost ? datum(x.splatnost) : "–"}</td>
                  <td className="ow-num" data-desktop>{x.zaplacenoAt ? datum(x.zaplacenoAt) : x.nahlasenoAt ? <span className="ow-dim">nahlášeno {datum(x.nahlasenoAt)}</span> : "–"}</td>
                  <td><Stav ton={TON_POVINNOSTI[x.stav]}>{POPIS_POVINNOSTI[x.stav]}{x.dniPo && x.zbyva > 0 ? ` · ${x.dniPo} d` : ""}</Stav></td>
                  <td data-desktop>{x.faktura ? <a href={sestavHash({ sekce: "penize", cast: "faktury", parametry: { q: x.faktura.cislo, rok: x.obdobi.slice(0, 4) } })} onClick={(e) => e.stopPropagation()} title="Faktura Jobi → servis">{x.faktura.cislo}</a> : <span className="ow-dim">evidence</span>}</td>
                  <td className="ow-r ow-karta-akce">{x.zbyva > 0 ? <button type="button" className="ow-btn" data-maly data-hlavni={x.stav === "k_overeni" ? "" : undefined} onClick={(e) => { e.stopPropagation(); otevri({ serviceId: x.serviceId, obdobi: x.obdobi, fakturaId: x.faktura?.id }); }}>Zapsat platbu</button>
                    : x.evidence && !x.evidence.poznamka?.startsWith("Faktura ") ? <button type="button" className="ow-btn" data-maly data-tichy title="Opravit nebo zrušit zapsanou platbu s důvodem (zůstane v historii)" onClick={(e) => { e.stopPropagation(); otevri({ serviceId: x.serviceId, obdobi: x.obdobi, fakturaId: x.faktura?.id }); }}>Opravit</button> : null}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <details className="ow-definice">
        <summary>Jak se počítá</summary>
        <ul>
          <li><b>Povinnost</b> = měsíční platba z nastavení servisu, nebo faktura Jobi → servis, která měsíc kryje (faktura má přednost; roční faktura kryje 12 měsíců a povinnost má jen v prvním).</li>
          <li><b>Stav platby, faktury a přístupu jsou oddělené.</b> Tady je jen platba. Nárok na používání aplikace řídí Tarif a moduly a pravidla po splatnosti – zápis platby ho nemění ručně.</li>
          <li><b>Bez dvojího příjmu:</b> uhrazená faktura se v evidenci zrcadlí řádkem „Faktura …“ – ten se jako příjem nepočítá. Přeplatek jde do kreditu; jeho pozdější použití není nový příjem.</li>
          <li><b>„Zaplaceno“ od servisu</b> je jen nahlášení (k ověření), ne přijaté peníze.</li>
          <li>Zdroje: platby_nastaveni, platby, platby_nahlaseni, jobi_faktury, jobi_platby_prijate, jobi_kredity. Interní a testovací servisy se nesledují.</li>
          <li>U ručně zapsaných plateb před etapou 3 je „peníze přišly“ datum zápisu, ne příchodu na účet.</li>
        </ul>
      </details>
    </>
  );
}

const ZNAK: Record<StavPovinnosti, string> = { zaplaceno: "✓", castecne: "½", k_overeni: "?", po_splatnosti: "!", ceka_splatnost: "·", bez_povinnosti: "", nedostupne: "–" };

function RocniHistorie({ v, rok, dnes, cesta }: { v: Vstup | null; rok: number; dnes: Date; cesta: Cesta }) {
  const { otevri } = useZapisPlatby();
  const par = cesta.parametry ?? {};
  const dotaz = (par.q ?? "").trim().toLowerCase();
  const jenProblemy = par.f === "problemy";
  const razeni = par.r === "dluh" ? "dluh" : "nazev";
  const mesice = useMemo(() => mesiceRoku(rok), [rok]);
  const radky = useMemo(() => {
    if (!v) return null;
    const pov = sestavPovinnosti(v, mesice, dnes);
    const m = new Map<string, { id: string; nazev: string; bunky: Map<Mesic, Povinnost[]>; ocekavano: number; uhrazeno: number; zbyva: number; problem: boolean }>();
    for (const p of pov) {
      const r = m.get(p.serviceId) ?? { id: p.serviceId, nazev: p.nazev, bunky: new Map(), ocekavano: 0, uhrazeno: 0, zbyva: 0, problem: false };
      r.bunky.set(p.obdobi, [...(r.bunky.get(p.obdobi) ?? []), p]);
      if (p.ocekavano !== null && p.stav !== "bez_povinnosti" && p.stav !== "nedostupne") { r.ocekavano += p.ocekavano; r.uhrazeno += p.uhrazeno; r.zbyva += p.zbyva; }
      if (p.stav === "po_splatnosti" || p.stav === "k_overeni" || p.stav === "castecne") r.problem = true;
      m.set(p.serviceId, r);
    }
    return [...m.values()]
      .filter((r) => [...r.bunky.values()].flat().some((p) => p.stav !== "bez_povinnosti") && (!jenProblemy || r.problem) && (!dotaz || r.nazev.toLowerCase().includes(dotaz)))
      .sort((a, b) => (razeni === "dluh" ? b.zbyva - a.zbyva : 0) || a.nazev.localeCompare(b.nazev, "cs"));
  }, [v, mesice, dnes, dotaz, jenProblemy, razeni]);
  const [stranka, setStranka] = useState(1);
  const naStranku = 100;
  const tento = mesicZData(dnes);
  const souhrn = radky?.reduce((a, r) => ({ ocekavano: a.ocekavano + r.ocekavano, uhrazeno: a.uhrazeno + r.uhrazeno }), { ocekavano: 0, uhrazeno: 0 });

  const bunka = (p: Povinnost[] | undefined, m: Mesic, servis: string): ReactNode => {
    const x = p?.find((y) => y.zbyva > 0) ?? p?.[0];
    if (!x) return <td key={m} />;
    const vic = p!.length > 1 ? ` (+${p!.length - 1} další doklad)` : "";
    const popis = `${nazevMesice(m)}: ${POPIS_POVINNOSTI[x.stav]}${x.ocekavano !== null ? ` · očekáváno ${kc(x.ocekavano)}, uhrazeno ${kc(x.uhrazeno)}` : ""}${x.splatnost ? ` · splatnost ${datum(x.splatnost)}` : ""}. ${x.duvod}${vic}`;
    const klik = x.zbyva > 0 ? () => otevri({ serviceId: servis, obdobi: m, fakturaId: x.faktura?.id }) : () => nastavParametry(cesta, { z: null, o: m, q: x.nazev, p: null });
    return (
      <td key={m} className="ow-bunka-obal">
        <button type="button" className="ow-bunka" data-stav={x.stav} data-budouci={m > tento ? "" : undefined} title={popis} aria-label={popis} onClick={klik} disabled={x.stav === "bez_povinnosti"}>
          {ZNAK[x.stav]}{p!.length > 1 ? <sup>{p!.length}</sup> : null}
        </button>
      </td>
    );
  };

  return (
    <>
      <div className="ow-lista">
        <div className="ow-krok">
          <button type="button" className="ow-btn" data-maly aria-label="Předchozí rok" onClick={() => nastavParametry(cesta, { rok: String(rok - 1) })}>‹</button>
          <b>{rok}</b>
          <button type="button" className="ow-btn" data-maly aria-label="Další rok" onClick={() => nastavParametry(cesta, { rok: String(rok + 1) })} disabled={rok >= dnes.getFullYear()}>›</button>
        </div>
        <label className="ow-check"><input type="checkbox" checked={jenProblemy} onChange={(e) => nastavParametry(cesta, { f: e.target.checked ? "problemy" : null })} /> Jen s problémem</label>
        <select className="ow-input" value={razeni} onChange={(e) => nastavParametry(cesta, { r: e.target.value === "dluh" ? "dluh" : null })} aria-label="Řazení">
          <option value="nazev">Řadit podle názvu</option>
          <option value="dluh">Řadit podle dluhu</option>
        </select>
        <input className="ow-input" type="search" value={par.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} placeholder="Hledat servis" aria-label="Hledat servis" />
      </div>
      <div className="ow-legenda" aria-label="Legenda">
        {(["zaplaceno", "castecne", "k_overeni", "po_splatnosti", "ceka_splatnost", "nedostupne"] as const).map((s) => <span key={s}><i className="ow-bunka" data-stav={s}>{ZNAK[s]}</i>{POPIS_POVINNOSTI[s]}</span>)}
        <span><i className="ow-bunka" data-stav="bez_povinnosti" /> Bez povinnosti</span>
      </div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ow-rocni">
          <thead><tr><th>Servis</th>{mesice.map((m) => <th key={m} className="ow-c" data-tento={m === tento ? "" : undefined}>{kratkyMesic(m)}</th>)}<th className="ow-r">Očekáváno</th><th className="ow-r">Uhrazeno</th></tr></thead>
          <tbody>
            {!radky ? Array.from({ length: 6 }, (_, i) => <tr key={i}><td colSpan={15}><Skelet sirka={300} /></td></tr>)
              : radky.length === 0 ? <tr><td colSpan={15}><Prazdno nadpis="Žádný servis s platební povinností v roce" /></td></tr>
              : radky.slice(0, stranka * naStranku).map((r) => (
                <tr key={r.id}>
                  <td><a href={sestavHash({ sekce: "servisy", servis: r.id })}>{r.nazev}</a></td>
                  {mesice.map((m) => bunka(r.bunky.get(m), m, r.id))}
                  <td className="ow-r ow-num">{kc(r.ocekavano)}</td>
                  <td className="ow-r ow-num" data-ton={r.zbyva > 0 ? "pozor" : undefined}>{kc(r.uhrazeno)}</td>
                </tr>
              ))}
          </tbody>
          {souhrn && radky && radky.length > 0 && <tfoot><tr><td>Celkem ({cislo(radky.length)})</td><td colSpan={12} /><td className="ow-r ow-num">{kc(souhrn.ocekavano)}</td><td className="ow-r ow-num">{kc(souhrn.uhrazeno)}</td></tr></tfoot>}
        </table>
      </div>
      {radky && radky.length > stranka * naStranku && <div className="ow-dalsi"><button type="button" className="ow-btn" onClick={() => setStranka((s) => s + 1)}>Zobrazit dalších {Math.min(naStranku, radky.length - stranka * naStranku)}</button></div>}
      <p className="ow-dim ow-poznamka">Buňka: klik na otevřenou platbu otevře zápis, jinak detail měsíce. Očekávané částky minulých měsíců bez faktury jsou podle aktuální ceny servisu – historie cen se neukládá.</p>
    </>
  );
}

function Pohledavky({ v, dnes, data }: { v: Vstup | null; dnes: Date; data: AdminData }) {
  const { otevri } = useZapisPlatby();
  const tento = mesicZData(dnes);
  const pov = useMemo(() => (v ? sestavPovinnosti(v, mesiceObdobi({ druh: "vlastni", od: posunMesic(tento, -12), do: tento }), dnes) : null), [v, dnes, tento]);
  const kose = pov ? stariPohledavek(pov, dnes) : null;
  const servisy = useMemo(() => {
    if (!pov) return null;
    const m = new Map<string, Povinnost[]>();
    for (const p of pov) m.set(p.serviceId, [...(m.get(p.serviceId) ?? []), p]);
    return [...m.entries()].map(([id, p]) => ({ id, nazev: p[0].nazev, otevrene: p.filter((x) => x.zbyva > 0 && x.splatnost && x.splatnost <= `${tento}-31` && x.stav !== "bez_povinnosti"), mor: moralka(p) }))
      .filter((s) => s.otevrene.length > 0)
      .sort((a, b) => Math.max(...b.otevrene.map((x) => x.dniPo ?? 0)) - Math.max(...a.otevrene.map((x) => x.dniPo ?? 0)));
  }, [pov, tento]);
  const [vybrane, setVybrane] = useState<Set<string>>(new Set());
  const [upominka, setUpominka] = useState(false);

  return (
    <>
      <div className="ow-kpis">
        {(Object.keys(POPIS_KOSE) as Kos[]).map((k) => (
          <Kpi key={k} nazev={POPIS_KOSE[k]} nacitam={!kose} hodnota={kose ? <span data-ton={k === "nad_30" && kose[k].pocet ? "problem" : undefined}>{kc(kose[k].castka)}</span> : "–"}
            napoveda={k === "do_splatnosti" ? "Otevřené povinnosti, jejichž splatnost ještě nenastala." : `Otevřené povinnosti ${POPIS_KOSE[k]} po dni splatnosti (k dnešku, posledních 12 měsíců). Stáří se počítá od dne splatnosti bez 3denní tolerance a včetně nahlášených k ověření – součet košů proto může být vyšší než „Po splatnosti“ v Přehledu.`}
            poznamka={kose ? `${cislo(kose[k].pocet)} položek` : null} />
        ))}
      </div>
      <div className="ow-lista">
        <b>{servisy ? `${cislo(servisy.length)} servisů s otevřenou platbou` : "Načítám…"}</b>
        <button type="button" className="ow-btn" disabled={vybrane.size === 0} onClick={() => setUpominka(true)}>Připravit upomínku{vybrane.size ? ` (${vybrane.size})` : ""}</button>
      </div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka">
          <thead><tr><th aria-label="Vybrat" /><th>Servis</th><th>Otevřené měsíce</th><th className="ow-r">Dluží</th><th className="ow-r">Nejstarší</th><th data-desktop>Platební morálka</th><th aria-label="Akce" /></tr></thead>
          <tbody>
            {!servisy ? <tr><td colSpan={7}><Skelet sirka={260} /></td></tr>
              : servisy.length === 0 ? <tr><td colSpan={7}><Prazdno nadpis="Žádné otevřené pohledávky" /></td></tr>
              : servisy.map((s) => {
                const dluh = s.otevrene.reduce((a, x) => a + x.zbyva, 0);
                const nejstarsi = Math.max(...s.otevrene.map((x) => x.dniPo ?? 0));
                return (
                  <tr key={s.id}>
                    <td><input type="checkbox" checked={vybrane.has(s.id)} aria-label={`Vybrat ${s.nazev}`} onChange={(e) => setVybrane((v0) => { const n = new Set(v0); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} /></td>
                    <td><a href={sestavHash({ sekce: "servisy", servis: s.id })}><b>{s.nazev}</b></a></td>
                    <td>{s.otevrene.map((x) => <Stav key={x.klic} ton={TON_POVINNOSTI[x.stav]}>{x.obdobi}</Stav>).reduce<ReactNode[]>((a, e, i) => (i ? [...a, " ", e] : [e]), [])}</td>
                    <td className="ow-r ow-num">{kc(dluh)}</td>
                    <td className="ow-r ow-num">{nejstarsi > 0 ? `${nejstarsi} dní po` : "před splatností"}</td>
                    <td data-desktop title={s.mor.podleZapisu ? "U ruční evidence se počítá podle data zápisu platby." : undefined}>{s.mor.vcas + s.mor.pozde === 0 ? <span className="ow-dim">bez zaplacené historie</span> : `${s.mor.vcas}× včas, ${s.mor.pozde}× pozdě${s.mor.podleZapisu ? "*" : ""}`}</td>
                    <td className="ow-r"><button type="button" className="ow-btn" data-maly onClick={() => otevri({ serviceId: s.id, obdobi: s.otevrene[0].obdobi, fakturaId: s.otevrene[0].faktura?.id })}>Zapsat platbu</button></td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <p className="ow-dim ow-poznamka">Automatické upomínky jsou vypnuté. „Připravit upomínku“ jen sestaví text – nic neodešle. * u ruční evidence podle data zápisu platby.</p>
      {upominka && servisy && <Upominka servisy={servisy.filter((s) => vybrane.has(s.id))} data={data} zavri={() => setUpominka(false)} />}
    </>
  );
}

/** Ruční upomínka: náhled příjemců, textů a počtu. Nic neodesílá – jen kopírování / otevření e-mailu. */
function Upominka({ servisy, data, zavri }: { servisy: { id: string; nazev: string; otevrene: Povinnost[] }[]; data: AdminData; zavri: () => void }) {
  const email = (id: string) => { const f = data.fakturace?.find((x) => x.serviceId === id); return f?.fakturacniEmail || f?.firma?.email || null; };
  const vs = (id: string) => data.platby.find((p) => p.serviceId === id)?.vs ?? null;
  const text = (s: { id: string; nazev: string; otevrene: Povinnost[] }) => {
    const radky = s.otevrene.map((x) => `- ${nazevMesice(x.obdobi)}: ${kc(x.zbyva)}${x.faktura ? ` (faktura ${x.faktura.cislo})` : ""}, splatnost ${x.splatnost ? datum(x.splatnost) : "–"}`);
    const celkem = s.otevrene.reduce((a, x) => a + x.zbyva, 0);
    return `Dobrý den,\n\nevidujeme u servisu ${s.nazev} nezaplacené platby za Jobi:\n${radky.join("\n")}\n\nCelkem ${kc(celkem)}.${vs(s.id) ? ` Variabilní symbol: ${vs(s.id)}.` : ""}\nPokud jste již zaplatili, považujte prosím tuto zprávu za bezpředmětnou.\n\nDěkujeme,\nJobi`;
  };
  const [zkopirovano, setZkopirovano] = useState<string | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="ow-dialog" aria-labelledby="upominka-nadpis" onClose={zavri}>
      <div className="ow-dialog-hlava"><h2 id="upominka-nadpis">Upomínka – náhled ({servisy.length} {servisy.length === 1 ? "zpráva" : "zpráv"})</h2><button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} aria-label="Zavřít">✕</button></div>
      <div className="ow-dialog-telo">
        <p className="ow-hlaska">Nic se neodešle automaticky. U každé zprávy můžete text zkopírovat nebo ho otevřít ve vlastním e-mailovém programu a odeslat sami.</p>
        {servisy.map((s) => {
          const e = email(s.id);
          const t = text(s);
          return (
            <div key={s.id} className="ow-upominka">
              <div><b>{s.nazev}</b> · {e ?? <span className="ow-dim">bez fakturačního e-mailu</span>}</div>
              <pre>{t}</pre>
              <div className="ow-upominka-akce">
                <button type="button" className="ow-btn" data-maly onClick={() => { void zkopirovat(t).then((ok) => { if (ok) setZkopirovano(s.id); }); }}>{zkopirovano === s.id ? "Zkopírováno" : "Kopírovat text"}</button>
                {e && <a className="ow-btn" data-maly href={`mailto:${encodeURIComponent(e)}?subject=${encodeURIComponent("Nezaplacené platby za Jobi")}&body=${encodeURIComponent(t)}`}>Otevřít v e-mailu</a>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="ow-dialog-pata"><button type="button" className="ow-btn" data-hlavni onClick={zavri}>Zavřít</button></div>
    </dialog>
  );
}
