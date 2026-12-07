/** Ekonomika → Přehled: výsledek období, vývoj, struktura příjmů a nákladů, očekávané výdaje, upozornění. */
import { useMemo } from "react";
import type { AdminData } from "../data";
import { cisla, type SouhrnServisu } from "../prehled";
import { kc } from "../format";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { posunMesic, sestavPovinnosti, souhrnPovinnosti } from "../finance/model";
import { Skelet } from "../ui";
import { obdobiPlateb, odkazEk } from "./odkazy";
import { mesiceMezi, nazevMesice, posledniKurzy, prekroceniRozpoctu, uplnostVysledku, vyhledPravidelnych, type Obdobi } from "./model";
import { Delta, GrafToku, Hero, Info, Mini, Pruh } from "./prvky";
import { procento } from "./formatEk";
import { bodyToku, interniServisy, spocitejObdobi, type Pohled } from "./vypocet";
import { ProvizePrijmy } from "./ProvizePrijmy";
import type { useEkonomikaObdobi } from "./vypocet";

type Stav = ReturnType<typeof useEkonomikaObdobi>;
export function PrehledEkonomiky({ data, souhrny, cesta, o, pred, stav }: { data: AdminData; souhrny: SouhrnServisu[]; cesta: Cesta; o: Obdobi; pred: Obdobi; stav: Stav }) {
  const par = cesta.parametry ?? {};
  const pohled: Pohled = par.p === "man" ? "manazersky" : "penezni";
  const vcetneInternich = par.i === "1";
  const { dnes, fin, ek } = stav;
  const tento = `${dnes.getFullYear()}-${String(dnes.getMonth() + 1).padStart(2, "0")}`;
  const v = useMemo(() => (fin.data && ek.data ? spocitejObdobi(fin.data, ek.data, data, o, pred, dnes, vcetneInternich) : null), [fin.data, ek.data, data, o, pred, dnes, vcetneInternich]);
  const body = useMemo(() => (fin.data && ek.data ? bodyToku(fin.data, ek.data, data, o, dnes, pohled, vcetneInternich) : null), [fin.data, ek.data, data, o, dnes, pohled, vcetneInternich]);
  const c = useMemo(() => cisla(data, souhrny, "Platby" in data.selhalo), [data, souhrny]);
  const pristi = useMemo(() => {
    if (!fin.data) return null;
    const int = interniServisy(fin.data, data);
    return sestavPovinnosti(fin.data, [posunMesic(tento, 1)], dnes).filter((p) => !int.has(p.serviceId) && p.stav !== "bez_povinnosti").reduce((s, p) => s + (p.ocekavano ?? 0), 0);
  }, [fin.data, data, tento, dnes]);
  // Po splatnosti: stejné číslo i rozsah jako Platby → Po splatnosti (k dnešku, posledních 12 měsíců).
  const poSplatnosti = useMemo(() => {
    if (!fin.data) return null;
    const pov = sestavPovinnosti(fin.data, mesiceMezi(posunMesic(tento, -12), tento), dnes);
    return souhrnPovinnosti(pov, dnes).poSplatnosti;
  }, [fin.data, tento, dnes]);
  const vyhled = useMemo(() => (ek.data ? vyhledPravidelnych(ek.data.pravidelne, ek.data.naklady, mesiceMezi(tento, posunMesic(tento, 2)), posledniKurzy(ek.data.naklady)) : null), [ek.data, tento]);
  const prekroceni = useMemo(() => (ek.data ? prekroceniRozpoctu(ek.data.kategorie, ek.data.naklady, tento) : []), [ek.data, tento]);
  const nacitam = !v;
  const p = v ? (pohled === "penezni" ? v.prehled.penezni : v.prehled.manazersky) : null;
  const pp = v ? (pohled === "penezni" ? v.prehledPred.penezni : v.prehledPred.manazersky) : null;
  const n = v ? (pohled === "penezni" ? v.naklady : v.nakladyMan) : null;
  const katNazev = new Map((ek.data?.kategorie ?? []).map((k) => [k.id, k.nazev]));
  const dodNazev = new Map((ek.data?.dodavatele ?? []).map((k) => [k.id, k.nazev]));
  const strukturaPodle = par.s === "dod" ? "dod" : "kat";
  const struktura = n ? [...(strukturaPodle === "dod" ? n.poDodavatelich : n.poKategoriich).entries()].map(([id, castka]) => ({ id, nazev: id ? (strukturaPodle === "dod" ? dodNazev.get(id) : katNazev.get(id)) ?? "?" : "Bez dodavatele", castka })).sort((a, b) => b.castka - a.castka) : [];
  const maxStr = Math.max(1, ...struktura.map((x) => x.castka));
  const arpa = c.mrr !== null && c.platicich ? c.mrr / c.platicich : null;
  const oPopis = o.druh === "mesic" ? "předchozí měsíc" : "předchozí období";
  const nazvyServisu = useMemo(() => new Map(data.servisy.map((x) => [x.service_id, x.service_name])), [data.servisy]);
  const interniSet = useMemo(() => (fin.data ? interniServisy(fin.data, data) : new Set<string>()), [fin.data, data]);
  const bezNakladu = !!v && v.naklady.neuplnost.some((t) => t.includes("prázdná"));
  // Předběžnost výsledku: peněžní pohled podle celého období, manažerský podle uplynulé části.
  const uplnost = v && n ? uplnostVysledku(n, pohled === "penezni" ? v.o : v.oMan, dnes) : null;

  // Upozornění: neúplnost nákladů, limity, nedoložené provize, pohledávky.
  const upozorneni: { ton: "pozor" | "problem" | "klid"; text: string; akce?: { text: string; href?: string; onClick?: () => void } }[] = [];
  if (v) {
    for (const t of (pohled === "penezni" ? v.naklady : v.nakladyMan).neuplnost) upozorneni.push({ ton: "pozor", text: t, akce: { text: t.includes("prázdná") ? "Přidat náklad" : t.includes("potvrzení") ? "Potvrdit" : "Otevřít náklady", href: odkazEk("naklady", o, t.includes("potvrzení") ? { f: "potvrdit" } : {}) } });
    for (const x of prekroceni) upozorneni.push({ ton: "problem", text: `${x.kategorie.nazev}: ${nazevMesice(tento)} ${kc(x.skutecnost)} z limitu ${kc(x.limit)} (+${kc(x.skutecnost - x.limit)}).`, akce: { text: "Zobrazit", href: odkazEk("naklady", { druh: "mesic", od: tento, do: tento, nazev: "" }, { kat: x.kategorie.id }) } });
    const ceka = v.provize.externi.cekaNaZaplaceni;
    if (ceka > 0) upozorneni.push({ ton: "klid", text: `Vyúčtované provize čekají na doložení příjmu: ${kc(ceka)}. Značka „vyplaceno“ ve vyúčtování příjmem není.`, akce: { text: "Doložit", onClick: () => document.getElementById("ek-provize")?.scrollIntoView({ behavior: "smooth", block: "start" }) } });
    if (poSplatnosti?.pocet) upozorneni.push({ ton: "pozor", text: `Po splatnosti k dnešku (posledních 12 měsíců): ${kc(poSplatnosti.castka)} (${poSplatnosti.pocet}×) – stejné číslo jako v Platbách.`, akce: { text: "Pohledávky", href: sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "pohledavky" } }) } });
  }

  const prijmyStr = v ? (pohled === "penezni"
    ? [
      { nazev: "Předplatné a faktury", pozn: "přijaté platby servisů", castka: v.prehled.penezni.predplatne, href: sestavHash({ sekce: "penize", cast: "platby", parametry: { o: obdobiPlateb(o) } }) },
      { nazev: "Provize – externí servisy", pozn: "doložený příjem (účet, hotově)", castka: v.provize.externi.prijato, href: sestavHash({ sekce: "penize", cast: "provize" }) },
      { nazev: "Provize – interní servisy", pozn: vcetneInternich ? "zahrnuto na přání" : "mimo výsledek", castka: v.provize.interni.prijato, mimo: !vcetneInternich },
    ]
    : [
      { nazev: "Předepsané předplatné", pozn: "povinnosti měsíců období", castka: v.prehled.manazersky.predepsano, href: sestavHash({ sekce: "penize", cast: "platby", parametry: { o: obdobiPlateb(v.oMan) } }) },
      { nazev: "Jednorázové služby", pozn: "vyfakturované položky", castka: v.prehled.manazersky.jednorazove, href: sestavHash({ sekce: "penize", cast: "faktury" }) },
      { nazev: "Provize – externí servisy", pozn: "vyúčtované", castka: v.provize.externi.vyuctovano, href: sestavHash({ sekce: "penize", cast: "provize" }) },
      { nazev: "Provize – interní servisy", pozn: vcetneInternich ? "zahrnuto na přání" : "mimo výsledek", castka: v.provize.interni.vyuctovano, mimo: !vcetneInternich },
    ]) : [];
  const maxPr = Math.max(1, ...prijmyStr.map((x) => x.castka));

  return (
    <>
      <div className="ek-lista" style={{ marginBottom: 12 }}>
        <div className="ow-segment" role="group" aria-label="Pohled">
          <button type="button" aria-pressed={pohled === "penezni"} onClick={() => nastavParametry(cesta, { p: null })}>Peněžní</button>
          <button type="button" aria-pressed={pohled === "manazersky"} onClick={() => nastavParametry(cesta, { p: "man" })}>Manažerský</button>
        </div>
        <Info nadpis={pohled === "penezni" ? "Peněžní pohled" : "Manažerský pohled"}>
          {pohled === "penezni"
            ? <><p>Příjmy = peníze přijaté v období (ruční evidence podle data zápisu + přijaté platby faktur; zrcadlové řádky faktur a použití kreditu se nepočítají). Provize jen s doloženým přijetím na účet nebo v hotovosti.</p><p>Náklady = uhrazené náklady podle data úhrady. Roční licence je celá v měsíci, kdy se zaplatila.</p></>
            : <><p>Příjmy = předepsané předplatné měsíců období (faktura nebo cena), vyfakturované jednorázové služby a vyúčtované provize.</p><p>Náklady = doložené náklady (k úhradě i uhrazené) podle období, ke kterému patří; s volbou „rozpočítat“ po měsících. Počítají se jen měsíce do dneška.</p><p>Očekávané nepotvrzené platby nejsou v nákladech – jsou v grafu šrafou.</p></>}
        </Info>
        <label className="ek-zaskrt" style={{ marginLeft: 8, alignItems: "center" }}>
          <input type="checkbox" checked={vcetneInternich} onChange={(e) => nastavParametry(cesta, { i: e.target.checked ? "1" : null })} />
          <span>Včetně interních vztahů</span>
        </label>
        <Info nadpis="Interní vztahy">
          <p>Interní a testovací servisy (např. vlastní servis majitele) Jobi neplatí za software. Jejich provize jsou peníze mezi vlastními subjekty, proto se do výsledku a růstových ukazatelů nepočítají.</p>
          <p>Zaškrtnutím je přičtete – hodnoty jsou pak označené.</p>
        </Info>
      </div>

      <div className="ek-hero">
        <Hero nazev={pohled === "penezni" ? "Přijaté příjmy" : "Příjmy za období"} barva="var(--ek-prijem)" hodnota={p ? kc(p.prijmy) : null} neni={nacitam ? null : undefined}
          pata={nacitam ? <Skelet sirka={110} /> : <><Delta ted={p!.prijmy} pred={pp!.prijmy} /><span>{oPopis} {kc(pp!.prijmy)}</span></>}
          href={pohled === "penezni" ? sestavHash({ sekce: "penize", cast: "platby", parametry: { o: obdobiPlateb(o) } }) : undefined}
          info={<Info nadpis="Příjmy"><p>{pohled === "penezni" ? "Peníze přijaté v období bez interních a testovacích servisů. Provize přijaté fakturou jsou už v platbách faktur a znovu se nepřičítají." : "Předepsané předplatné + jednorázové služby + vyúčtované provize externích servisů."}</p></Info>} />
        <Hero nazev={pohled === "penezni" ? "Zaplacené náklady" : "Náklady za období"} barva="var(--ek-naklad)" hodnota={n ? kc(pohled === "penezni" ? n.zaplaceno : n.evidovano) : null}
          neni={bezNakladu ? "Neevidují se" : null}
          pata={nacitam ? <Skelet sirka={110} /> : n && n.neuplnost.length && !bezNakladu ? <span style={{ color: "var(--ow-warn)" }}>evidence neúplná</span> : <><Delta ted={p!.naklady} pred={pp!.naklady} vyssiJeLepsi={false} /><span>{oPopis} {kc(pp!.naklady)}</span></>}
          href={odkazEk("naklady", o)} />
        <Hero nazev={uplnost?.predbezny && p?.vysledek != null ? "Provozní výsledek · předběžný" : "Provozní výsledek"} hodnota={p?.vysledek !== null && p ? kc(p.vysledek) : null} ton={p?.vysledek != null ? (p.vysledek < 0 ? "problem" : undefined) : undefined}
          neni={nacitam ? null : p?.vysledek === null ? "Chybí náklady" : null}
          pata={nacitam ? <Skelet sirka={110} /> : p?.vysledek === null ? <span>doplňte evidenci nákladů</span>
            : uplnost?.predbezny ? <span style={{ color: "var(--ow-warn)" }}>předběžný – {uplnost.duvody[0].replace(/\.$/, "").toLowerCase()}</span>
            : <><Delta ted={p!.vysledek} pred={pp!.vysledek} procentne={false} /><span>příjmy − náklady</span></>}
          info={<Info nadpis="Provozní výsledek"><p>Příjmy minus náklady ve zvoleném pohledu. Není to účetní ani daňový zisk: chybí odpisy, daně a účetní časové rozlišení.</p><p>Bez jediného evidovaného nákladu se nepočítá. Když náklady nejsou úplné (období probíhá, chybí měsíce, čekají očekávané platby nebo přepočet měny), je výsledek označený jako předběžný.</p>{uplnost?.predbezny && <ul>{uplnost.duvody.map((d) => <li key={d}>{d}</li>)}</ul>}</Info>} />
        <Hero nazev="Provozní marže" hodnota={p && !uplnost?.predbezny ? procento(p.marze, 1) : null} ton={!uplnost?.predbezny && p?.marze != null && p.marze < 0 ? "problem" : undefined}
          neni={nacitam ? null : p?.marze === null ? (p?.vysledek === null ? "Chybí náklady" : "Bez příjmů") : uplnost?.predbezny ? "Zatím neurčena" : null}
          pata={nacitam ? <Skelet sirka={110} /> : uplnost?.predbezny && p?.marze !== null ? <span>až budou náklady období úplné</span> : pp?.marze != null ? <span>{oPopis} {procento(pp.marze, 1)}</span> : <span>výsledek ÷ příjmy</span>}
          info={<Info nadpis="Provozní marže"><p>Výsledek ÷ příjmy. U předběžného výsledku se procento neukazuje – chybějící náklady by vypadaly jako potvrzená vysoká marže.</p></Info>} />
      </div>

      <div className="ek-mini">
        <Mini nazev="MRR" hodnota={c.mrr !== null ? kc(c.mrr) : null} neni={c.mrr === null ? "Nedostupné" : null} href={odkazEk("saas", o)} info={<Info nadpis="MRR"><p>Součet dnešních měsíčních cen platících servisů bez interních a testovacích. Provize ani jednorázové služby se nezapočítávají.</p></Info>} />
        <Mini nazev="ARR" hodnota={c.mrr !== null ? kc(c.mrr * 12) : null} neni={c.mrr === null ? "Nedostupné" : null} href={odkazEk("saas", o)} />
        <Mini nazev="ARPA" hodnota={arpa !== null ? kc(arpa) : null} neni={arpa === null ? "–" : null} info={<Info nadpis="ARPA"><p>Průměrný měsíční příjem z předplatného na platící servis (MRR ÷ počet platících).</p></Info>} />
        <Mini nazev={`Očekáváno ${nazevMesice(posunMesic(tento, 1)).split(" ")[0]}`} hodnota={pristi !== null ? kc(pristi) : null} neni={pristi === null ? "…" : null} href={sestavHash({ sekce: "penize", cast: "platby", parametry: { o: posunMesic(tento, 1) } })} info={<Info nadpis="Očekávaný pravidelný příjem"><p>Předepsané předplatné příštího měsíce (faktury a ceny), bez interních servisů. Nejsou to přijaté peníze.</p></Info>} />
        <Mini nazev="Po splatnosti · k dnešku" hodnota={poSplatnosti ? kc(poSplatnosti.castka) : null} neni={!poSplatnosti ? "…" : null} href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "pohledavky" } })}
          info={<Info nadpis="Po splatnosti"><p>K dnešku za posledních 12 měsíců, bez ohledu na zvolené období – stejná definice i číslo jako Platby → Po splatnosti (ruční evidence po 3denní toleranci, faktury den po splatnosti, nahlášené „Zaplaceno“ zvlášť).</p></Info>} />
        <Mini nazev="Náklady k úhradě" hodnota={n ? kc(n.kUhrade.castka) : null} neni={!n ? "…" : null} href={odkazEk("naklady", o, { f: "k_uhrade" })} />
      </div>

      {upozorneni.length > 0 && (
        <div className="ek-upozorneni" role="list" aria-label="Upozornění">
          {upozorneni.slice(0, 6).map((u, i) => (
            <div key={i} role="listitem" data-ton={u.ton}><span>{u.text}</span>{u.akce && (u.akce.onClick ? <button type="button" className="ow-btn" data-maly onClick={u.akce.onClick}>{u.akce.text}</button> : <a className="ow-btn" data-maly href={u.akce.href}>{u.akce.text}</a>)}</div>
          ))}
        </div>
      )}

      <div className="ek-mriz">
        <section className="ek-karta ek-s8">
          <div className="ek-karta-hlava"><h2>Vývoj příjmů, nákladů a výsledku</h2><span>{pohled === "penezni" ? "peněžně" : "manažersky"} · po měsících</span>
            <span className="ek-vpravo"><Info nadpis="Graf" vpravo><p>Sloupce mimo zvolené období jsou světlejší. Aktuální měsíc ještě probíhá. Šrafa = očekávané pravidelné platby, které ještě nikdo nepotvrdil – ve výsledku nejsou.</p></Info></span>
          </div>
          {body ? <GrafToku body={body} popisPrijmu={pohled === "penezni" ? "přijato" : "příjmy"} popisNakladu={pohled === "penezni" ? "zaplaceno" : "náklady"} /> : <div style={{ height: 268, padding: 16 }}><Skelet sirka={240} /></div>}
        </section>
        <section className="ek-karta ek-s4">
          <div className="ek-karta-hlava"><h2>Struktura příjmů</h2><span>{o.nazev}</span>
            <span className="ek-vpravo"><Info nadpis="Struktura příjmů" vpravo><p>Každý zdroj se svým základem. Provize zaplacené fakturou jsou už v platbách faktur. Interní provize jsou mimo výsledek, pokud je nezahrnete.</p></Info></span>
          </div>
          <div className="ek-pruhy">
            {!v ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div> : prijmyStr.map((x) => <Pruh key={x.nazev} nazev={x.nazev} pozn={x.pozn} castka={kc(x.castka)} podil={x.castka / maxPr} druh="prijem" href={x.href} mimo={x.mimo} />)}
          </div>
          {v && v.provize.externi.prijatoFakturou > 0 && <div className="ek-karta-pata">Provize {kc(v.provize.externi.prijatoFakturou)} přijaté fakturou jsou v předplatném a faktuře – nepočítají se dvakrát.</div>}
        </section>

        <section className="ek-karta ek-s6">
          <div className="ek-karta-hlava"><h2>Struktura nákladů</h2><span>{o.nazev}</span>
            <span className="ek-vpravo">
              <div className="ow-segment" data-maly role="group" aria-label="Seskupit">
                <button type="button" aria-pressed={strukturaPodle === "kat"} onClick={() => nastavParametry(cesta, { s: null })}>Kategorie</button>
                <button type="button" aria-pressed={strukturaPodle === "dod"} onClick={() => nastavParametry(cesta, { s: "dod" })}>Dodavatelé</button>
              </div>
            </span>
          </div>
          <div className="ek-pruhy">
            {!n ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
              : struktura.length === 0 ? <div className="ek-prazdno"><b>{bezNakladu ? "Evidence nákladů je prázdná" : "V období žádné doložené náklady"}</b>Začněte pravidelnými náklady (hosting, SMS, licence) – Ekonomika je pak připraví každý měsíc k potvrzení.<div><a className="ow-btn" data-hlavni href={odkazEk("naklady", o, { novy: "1" })}>Přidat náklad</a></div></div>
              : struktura.slice(0, 8).map((x) => <Pruh key={x.id ?? "bez"} nazev={x.nazev} pozn={`${procento(x.castka / (pohled === "penezni" ? n.evidovano || 1 : n.evidovano || 1))}`} castka={kc(x.castka)} podil={x.castka / maxStr} href={odkazEk("naklady", o, x.id ? { [strukturaPodle === "dod" ? "dod" : "kat"]: x.id } : {})} />)}
          </div>
          {n && n.evidovano > 0 && (
            <div className="ek-karta-pata">
              <span>Fixní {kc(n.podleFixnosti.fixni)} · variabilní {kc(n.podleFixnosti.variabilni)} · jednorázové {kc(n.podleFixnosti.jednorazovy)}</span>
              <Info nadpis="Struktura nákladů" vpravo><p>Doložené náklady manažersky (podle období, ke kterému patří), i v peněžním pohledu – aby se roční platba nerozbila na jeden měsíc. Fixní = pravidelné s pevnou částkou, variabilní = pravidelné s proměnlivou částkou (např. SMS).</p></Info>
            </div>
          )}
        </section>
        <section className="ek-karta ek-s6">
          <div className="ek-karta-hlava"><h2>Očekávané výdaje</h2><span>3 měsíce · z pravidelných nákladů</span><a className="ek-vpravo ow-odkaz" href={odkazEk("naklady", o, { n: "pravidelne" })}>Pravidelné</a></div>
          <div className="ek-pruhy">
            {!vyhled ? <div style={{ padding: 14 }}><Skelet sirka={200} /></div>
              : vyhled.every((m) => !m.polozky.length) ? <div className="ek-prazdno"><b>Žádné pravidelné náklady</b>Založte je v Náklady → Pravidelné.</div>
              : vyhled.map((m) => (
                <Pruh key={m.mesic} nazev={nazevMesice(m.mesic)} pozn={`${m.polozky.length} ${m.polozky.length === 1 ? "platba" : m.polozky.length < 5 ? "platby" : "plateb"}${m.odhadem ? ` · z toho ≈ ${kc(m.odhadem)} v cizí měně posledním kurzem` : ""}${m.neznamych ? ` · ${m.neznamych} bez částky (variabilní)` : ""}`}
                  castka={<>{m.neznamych ? "≥ " : m.odhadem ? "≈ " : ""}{kc(m.castka)}</>} podil={m.castka / Math.max(1, ...vyhled.map((x) => x.castka))} druh="odhad" href={odkazEk("naklady", { druh: "mesic", od: m.mesic, do: m.mesic, nazev: "" }, { n: "pravidelne" })} />
              ))}
          </div>
          {n && n.kUhrade.pocet > 0 && <div className="ek-karta-pata"><span>K úhradě teď: {kc(n.kUhrade.castka)} ({n.kUhrade.pocet}×)</span><a href={odkazEk("naklady", o, { f: "k_uhrade" })}>Zobrazit</a></div>}
        </section>
        {fin.data && ek.data && <ProvizePrijmy ek={ek.data} faktury={fin.data.faktury} nazvy={nazvyServisu} interni={interniSet} obnov={() => stav.ek.obnov()} dnes={dnes} />}
      </div>
    </>
  );
}
