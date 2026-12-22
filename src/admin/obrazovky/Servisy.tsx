import { memo, useEffect, useMemo, useRef, useState } from "react";
import { POPIS_STAVU } from "../../lib/platbyServisu";
import {
  NAZEV_AKTIVITY, NAZEV_OBCHODU, TON_AKTIVITY, TON_OBCHODU, TON_PLATBY, NAZEV_POHLEDU, POHLEDY, SLOUPCE_RAZENI, odpovidaHledani, odpovidaPohledu, seradServisy,
  type Pohled, type Razeni, type SouhrnServisu,
} from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import type { AdminData } from "../data";
import { kc, kratkeDatum, predCasem, zmena } from "../format";
import { Ikona, Nabidka, Neni, Prazdno, Skelet, Stav, TRI_TECKY } from "../ui";
import { signalySeznamu, type Signal } from "../analytika/signaly";
import { useZapisPlatby } from "../finance/kontext";
import { ulozSeznam } from "../seznamServisu";
import { UlozenePohledy } from "../crm/UlozenePohledy";
import { zkopirovat } from "../../lib/schranka";

type Sloupec = "obchod" | "pozornost" | "cena" | "platba" | "aktivita" | "zakazky" | "clenu" | "chyby" | "vlastnik" | "zalozeno";
const SLOUPCE: { id: Sloupec; nazev: string; vpravo?: boolean }[] = [
  { id: "obchod", nazev: "Stav" },
  { id: "pozornost", nazev: "Pozornost" },
  { id: "cena", nazev: "Tarif", vpravo: true },
  { id: "platba", nazev: "Platba" },
  { id: "aktivita", nazev: "Poslední zakázka" },
  { id: "zakazky", nazev: "Zakázky 30 d", vpravo: true },
  { id: "clenu", nazev: "Členů", vpravo: true },
  { id: "chyby", nazev: "Chyby 24 h", vpravo: true },
  { id: "vlastnik", nazev: "Zakladatel" },
  { id: "zalozeno", nazev: "Založeno" },
];
const KLIC_SLOUPCU = "jobi_owner_sloupce_v1";
const NA_STRANKU = 100;

function nactiSkryte(): Set<Sloupec> {
  try { return new Set(JSON.parse(localStorage.getItem(KLIC_SLOUPCU) || "[]")); } catch { return new Set(); }
}

// memo: Owner se překresluje i při otevření/zavření ⌘K palety; bez memo by se
// znovu vykreslila celá obrazovka (u Servisů 100 řádků tabulky, ~100 ms ve vývojovém režimu).
export const Servisy = memo(function Servisy({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const p = cesta.parametry ?? {};
  const pohled: Pohled = (POHLEDY as readonly string[]).includes(p.pohled) ? (p.pohled as Pohled) : "zakaznici";
  const razeni: Razeni = {
    sloupec: (SLOUPCE_RAZENI as readonly string[]).includes(p.razeni) ? (p.razeni as Razeni["sloupec"]) : "nazev",
    sestupne: p.smer ? p.smer === "dolu" : p.razeni !== undefined && p.razeni !== "nazev",
  };
  const dotaz = p.q ?? "";
  const stranek = Math.max(1, Number(p.strana) || 1);
  const [skryte, setSkryte] = useState(nactiSkryte);
  const pole = useRef<HTMLInputElement>(null);
  const prvni = data.nacitam && !data.nacteno;

  useEffect(() => {
    const klavesa = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape" && p.nahled) { nastavParametry(cesta, { nahled: null }); return; }
      if (e.key !== "/" || e.metaKey || e.ctrlKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      pole.current?.focus();
    };
    window.addEventListener("keydown", klavesa);
    return () => window.removeEventListener("keydown", klavesa);
  });

  // Signály zdraví z dat seznamu (pravidla v analytika/signaly.ts); jen varovné, ne informační.
  const signaly = useMemo(() => {
    const ted = data.nacteno ?? new Date();
    return new Map(souhrny.map((s) => [s.id, signalySeznamu(s, ted).filter((g) => g.vaha !== "info")]));
  }, [souhrny, data.nacteno]);
  const odpovida = (s: SouhrnServisu, f: Pohled) => (f === "pozornost" ? (signaly.get(s.id)?.length ?? 0) > 0 : odpovidaPohledu(s, f));
  const pocty = useMemo(() => Object.fromEntries(POHLEDY.map((f) => [f, souhrny.filter((s) => odpovida(s, f)).length])) as Record<Pohled, number>,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- odpovida závisí jen na signálech
    [souhrny, signaly]);
  // Hledání jde vždy přes všechny servisy – pohled by hledaný servis schoval.
  const nalezene = useMemo(() => seradServisy(souhrny.filter((s) => (dotaz.trim() ? odpovidaHledani(s, dotaz) : odpovida(s, pohled))), razeni),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- razeni je odvozené z adresy
    [souhrny, signaly, dotaz, pohled, razeni.sloupec, razeni.sestupne]);
  const videt = nalezene.slice(0, stranek * NA_STRANKU);
  const { otevri } = useZapisPlatby();
  // Detail servisu nabízí předchozí/další v tomto (filtrovaném a seřazeném) seznamu.
  useEffect(() => { if (!prvni) ulozSeznam(nalezene.map((s) => s.id), dotaz.trim() ? `hledání „${dotaz.trim()}“` : NAZEV_POHLEDU[pohled]); }, [nalezene, prvni, dotaz, pohled]);
  const nahled = p.nahled ? souhrny.find((s) => s.id === p.nahled) : undefined;
  const vidim = (s: Sloupec) => !skryte.has(s);

  const prepniSloupec = (s: Sloupec) => {
    const n = new Set(skryte);
    if (n.has(s)) n.delete(s); else n.add(s);
    setSkryte(n);
    try { localStorage.setItem(KLIC_SLOUPCU, JSON.stringify([...n])); } catch { /* úložiště nedostupné */ }
  };
  const serad = (s: Razeni["sloupec"]) => nastavParametry(cesta, { razeni: s === "nazev" && razeni.sloupec === "nazev" && razeni.sestupne ? null : s, smer: razeni.sloupec === s ? (razeni.sestupne ? "nahoru" : "dolu") : s === "nazev" ? "nahoru" : "dolu", strana: null });
  const Th = ({ id, nazev, vpravo }: { id: Razeni["sloupec"]; nazev: string; vpravo?: boolean }) => (
    <th data-sloupec={id} className={vpravo ? "ow-vpravo" : undefined} aria-sort={razeni.sloupec === id ? (razeni.sestupne ? "descending" : "ascending") : undefined}>
      <button type="button" onClick={() => serad(id)}>{nazev}{razeni.sloupec === id && <span aria-hidden="true">{razeni.sestupne ? "↓" : "↑"}</span>}</button>
    </th>
  );

  return (
    <>
      <div className="ow-head">
        <div><h1>Servisy</h1></div>
        <div className="ow-head-akce"><a className="ow-btn" data-hlavni href={sestavHash({ sekce: "servisy", servis: "novy" })}>Nový servis</a></div>
      </div>

      <div className="ow-tabs" role="group" aria-label="Pohledy">
        {POHLEDY.map((f) => (
          <button key={f} type="button" className="ow-tab" aria-pressed={!dotaz.trim() && pohled === f} onClick={() => nastavParametry(cesta, { pohled: f === "zakaznici" ? null : f, q: null, strana: null })}>
            {NAZEV_POHLEDU[f]} <small>{prvni ? "" : pocty[f]}</small>
          </button>
        ))}
      </div>

      <div className="ow-lista">
        <input ref={pole} className="ow-input" type="search" value={dotaz} onChange={(e) => nastavParametry(cesta, { q: e.target.value, strana: null })} placeholder="Hledat název, e-mail nebo ID…  /" aria-label="Hledat servis" />
        {data.zakazky && !data.zakazky.uplne && <span className="ow-dim" title="Zakázek za 60 dní je víc, než prohlížeč načte najednou. Počty se proto neukazují vůbec – dolní odhad by vypadal jako pokles. Řeší to serverová agregace (jobi-interni:docs/OWNER_2.md).">Aktivita: nutná serverová agregace</span>}
        <span className="ow-lista-pocet">{prvni ? "" : dotaz.trim() ? `${nalezene.length} nalezeno` : `${nalezene.length} servisů`}</span>
        <UlozenePohledy oblast="servisy" cesta={cesta} sloupce={{ skryte: [...skryte], nastav: (x) => { setSkryte(new Set(x as Sloupec[])); try { localStorage.setItem(KLIC_SLOUPCU, JSON.stringify(x)); } catch { /* úložiště nedostupné */ } } }} />
        <span className="ow-sloupce-volba"><Nabidka popis="Sloupce" nechOtevrene tlacitko="Sloupce">
          {SLOUPCE.map((s) => (
            <label key={s.id} className="ow-menu-polozka"><input type="checkbox" checked={vidim(s.id)} onChange={() => prepniSloupec(s.id)} />{s.nazev}</label>
          ))}
        </Nabidka></span>
      </div>

      <div className="ow-tabulka-obal">
        <table className="ow-tabulka">
          <thead>
            <tr>
              <Th id="nazev" nazev="Servis" />
              {SLOUPCE.filter((s) => vidim(s.id)).map((s) => (s.id === "pozornost"
                ? <th key={s.id} data-sloupec={s.id} title="Nejzávažnější varovný signál podle pravidel zdraví"><span style={{ padding: "0 0" }}>{s.nazev}</span></th>
                : <Th key={s.id} id={s.id} nazev={s.nazev} vpravo={s.vpravo} />))}
              <th aria-label="Akce" />
            </tr>
          </thead>
          <tbody>
            {prvni && [0, 1, 2, 3, 4, 5].map((i) => (
              <tr key={i} style={{ cursor: "default" }}><td><Skelet sirka={140 + (i % 3) * 40} /></td>{SLOUPCE.filter((s) => vidim(s.id)).map((s) => <td key={s.id} className={s.vpravo ? "ow-vpravo" : undefined}><Skelet sirka={s.vpravo ? 36 : 72} /></td>)}<td /></tr>
            ))}
            {!prvni && videt.map((s) => {
              const t = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
              return (
                <tr key={s.id} data-vybrany={p.nahled === s.id ? "" : undefined} onClick={() => nastavParametry(cesta, { nahled: p.nahled === s.id ? null : s.id })}>
                  <td className="ow-nazev"><a href={sestavHash({ sekce: "servisy", servis: s.id })} onClick={(e) => e.stopPropagation()}>{s.nazev}</a>{s.obchod === "testovaci" && <span className="ow-stitek ow-stitek-test" title="Testovací servis – nepočítá se do obchodních čísel, statistik ani provizí">test</span>}</td>
                  {vidim("obchod") && <td data-sloupec="obchod">{s.obchod === "zkusebni" ? <Stav ton="pozor">Zkušební{s.zkusebniDo ? ` do ${kratkeDatum(s.zkusebniDo)}` : ""}</Stav> : <span className={s.obchod === "platici" ? undefined : "ow-dim"}>{NAZEV_OBCHODU[s.obchod]}</span>}</td>}
                  {vidim("pozornost") && <td data-sloupec="pozornost"><SignalBunka signaly={signaly.get(s.id) ?? []} /></td>}
                  {vidim("cena") && <td data-sloupec="cena" className="ow-vpravo">{s.cenaMesicne !== null ? kc(s.cenaMesicne) : <Neni proc="Servis nemá nastavenou měsíční platbu" />}</td>}
                  {vidim("platba") && <td data-sloupec="platba">{s.platba === "neaktivni" ? <Neni proc="Servis neplatí" /> : s.platba === "ceka" && !s.platbaOverit ? <span className="ow-dim">čeká na den platby</span> : <Stav ton={s.platbaOverit ? "pozor" : TON_PLATBY[s.platba]}>{s.platbaOverit ? "k ověření" : POPIS_STAVU[s.platba]}{s.platba === "po_splatnosti" ? ` ${s.dniPoSplatnosti} d` : ""}</Stav>}</td>}
                  {vidim("aktivita") && <td data-sloupec="aktivita">{s.zakazky30 === null ? <Neni /> : s.posledniZakazka ? (s.aktivita === "klesa" ? <Stav ton="pozor">{predCasem(s.posledniZakazka)}</Stav> : predCasem(s.posledniZakazka)) : <span className="ow-dim" title="Za posledních 60 dní servis nezaložil žádnou zakázku">déle než 60 dní</span>}</td>}
                  {vidim("zakazky") && <td data-sloupec="zakazky" className="ow-vpravo">{s.zakazky30 === null ? <Neni /> : <>{t && t.smer !== "stejne" && <span className="ow-trend" data-smer={t.smer} style={{ marginRight: 8 }}>{t.text}</span>}{s.zakazky30}</>}</td>}
                  {vidim("clenu") && <td data-sloupec="clenu" className="ow-vpravo">{s.clenu ?? <Neni />}</td>}
                  {vidim("chyby") && <td data-sloupec="chyby" className="ow-vpravo">{s.chyb24h > 0 ? <span style={{ color: "var(--ow-warn)", fontWeight: 550 }}>{s.chyb24h}</span> : <span className="ow-neni">0</span>}</td>}
                  {vidim("vlastnik") && <td data-sloupec="vlastnik">{s.vlastnikEmail ?? <Neni proc="Servis nemá vlastníka s e-mailem" />}</td>}
                  {vidim("zalozeno") && <td data-sloupec="zalozeno">{s.zalozeno ? kratkeDatum(s.zalozeno) : <Neni />}</td>}
                  <td className="ow-akce">
                    <Nabidka popis={`Akce pro ${s.nazev}`} tlacitko={TRI_TECKY}>
                      <a className="ow-menu-polozka" href={sestavHash({ sekce: "servisy", servis: s.id })}>Otevřít detail</a>
                      <a className="ow-menu-polozka" href={sestavHash({ sekce: "servisy", servis: s.id, zalozka: "moduly" })}>Tarif a moduly</a>
                      <button type="button" className="ow-menu-polozka" onClick={() => otevri({ serviceId: s.id })}>Zapsat platbu</button>
                      <div className="ow-menu-oddel" />
                      <button type="button" className="ow-menu-polozka" onClick={() => void zkopirovat(s.id)}>Kopírovat ID</button>
                    </Nabidka>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!prvni && nalezene.length === 0 && (
          souhrny.length === 0
            ? <Prazdno nadpis={"Servisy" in data.selhalo ? "Servisy se nepodařilo načíst" : "Zatím žádný servis"}>{"Servisy" in data.selhalo ? data.selhalo.Servisy : "První založíte tlačítkem Nový servis."}</Prazdno>
            : <Prazdno nadpis={dotaz.trim() ? "Žádný servis neodpovídá" : "V tomhle pohledu nic není"}>{dotaz.trim() ? "Zkuste jiný název, e-mail nebo začátek ID." : "Zkuste jiný pohled."}</Prazdno>
        )}
      </div>
      {videt.length < nalezene.length && (
        <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}>
          <button type="button" className="ow-btn" onClick={() => nastavParametry(cesta, { strana: String(stranek + 1) })}>Zobrazit dalších {Math.min(NA_STRANKU, nalezene.length - videt.length)} <span className="ow-dim ow-num">({videt.length} z {nalezene.length})</span></button>
        </div>
      )}

      {nahled && <Nahled s={nahled} onZavrit={() => nastavParametry(cesta, { nahled: null })} />}
    </>
  );
});

function Nahled({ s, onZavrit }: { s: SouhrnServisu; onZavrit: () => void }) {
  const t = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  return (
    <aside className="ow-drawer" aria-label={`Náhled: ${s.nazev}`}>
      <div className="ow-drawer-hlava">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{s.nazev}</h2>
          <div style={{ marginTop: 4 }}><Stav ton={TON_OBCHODU[s.obchod]}>{NAZEV_OBCHODU[s.obchod]}{s.tarif ? ` · ${s.tarif}` : ""}</Stav></div>
        </div>
        <button type="button" className="ow-btn" data-tichy data-ikona onClick={onZavrit} aria-label="Zavřít náhled (Esc)" title="Zavřít (Esc)"><Ikona><path d="M6 6l12 12M18 6 6 18" /></Ikona></button>
      </div>
      <div className="ow-drawer-telo">
        <dl className="ow-fakta">
          <div><dt>Měsíční cena</dt><dd>{s.cenaMesicne !== null ? kc(s.cenaMesicne) : "neplatí"}</dd></div>
          <div><dt>Platba tento měsíc</dt><dd>{s.platba === "neaktivni" ? "–" : <Stav ton={s.platbaOverit ? "pozor" : TON_PLATBY[s.platba]}>{s.platbaOverit ? "k ověření" : POPIS_STAVU[s.platba]}</Stav>}</dd></div>
          {s.zkusebniDo && <div><dt>Zkušební období</dt><dd>do {kratkeDatum(s.zkusebniDo)}</dd></div>}
          <div><dt>Aktivita</dt><dd><Stav ton={TON_AKTIVITY[s.aktivita]}>{NAZEV_AKTIVITY[s.aktivita]}</Stav></dd></div>
          <div><dt>Zakázky za 30 dní</dt><dd>{s.zakazky30 ?? "–"}{t && <span className="ow-trend" data-smer={t.smer} style={{ marginLeft: 8 }}>{t.text}</span>}</dd></div>
          <div><dt>Poslední zakázka</dt><dd>{s.posledniZakazka ? predCasem(s.posledniZakazka) : s.zakazky30 === null ? "–" : "déle než 60 dní"}</dd></div>
          <div><dt>Zakladatel</dt><dd style={{ overflowWrap: "anywhere" }}>{s.vlastnikEmail ?? "–"}</dd></div>
          <div><dt>Založeno</dt><dd>{s.zalozeno ? kratkeDatum(s.zalozeno) : "–"}</dd></div>
          <div><dt>Členů týmu</dt><dd>{s.clenu ?? "–"}</dd></div>
          <div><dt>Placené moduly</dt><dd>{s.modulu}</dd></div>
          <div><dt>Chyby za 24 h</dt><dd>{s.chyb24h}</dd></div>
          {s.chybiFakturacni.length > 0 && <div><dt>Fakturační údaje</dt><dd style={{ color: "var(--ow-warn)" }}>chybí {s.chybiFakturacni.join(", ")}</dd></div>}
        </dl>
      </div>
      <div className="ow-drawer-pata">
        <a className="ow-btn" data-hlavni href={sestavHash({ sekce: "servisy", servis: s.id })} style={{ flex: 1 }}>Otevřít detail</a>
        <a className="ow-btn" href={sestavHash({ sekce: "servisy", servis: s.id, zalozka: "moduly" })}>Tarif a moduly</a>
      </div>
    </aside>
  );
}

function SignalBunka({ signaly }: { signaly: Signal[] }) {
  if (!signaly.length) return <span className="ow-neni" title="Žádný varovný signál">–</span>;
  const prvni = signaly[0];
  return (
    <span title={signaly.map((g) => `${g.nazev}: ${g.duvod}`).join("\n")}>
      <Stav ton={prvni.vaha === "problem" ? "problem" : "pozor"}>{prvni.nazev}</Stav>
      {signaly.length > 1 && <span className="ow-dim" style={{ marginLeft: 6 }}>+{signaly.length - 1}</span>}
    </span>
  );
}
