import { lazy, memo, Suspense, useMemo, useState } from "react";
import { cisla, seskupUkoly, sklonuj, type SouhrnServisu, type Ukol } from "../prehled";
import { useZapisPlatby } from "../finance/kontext";
import { sestavHash } from "../smerovani";
import type { AdminData } from "../data";
import { kc, zmena } from "../format";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { DokoncitUkol } from "../crm/RychleAkce";

// Karta provizí je ve vlastním chunku (stejný kód jako obrazovka Provize) – Přehled na ni nečeká.
const ProvizeVPrehledu = lazy(() => import("../provize/ProvizeVPrehledu").then((m) => ({ default: m.ProvizeVPrehledu })));

/** Kolik úkolů skupiny je vidět hned; zbytek je na jedno kliknutí. */
const STROP = 6;
const MESIC = new Date().toLocaleDateString("cs-CZ", { month: "long" });

// memo: Owner se překresluje i při otevření/zavření ⌘K palety; bez memo by se
// znovu vykreslila celá obrazovka (u Servisů 100 řádků tabulky, ~100 ms ve vývojovém režimu).
export const Prehled = memo(function Prehled({ data, souhrny, ukoly }: { data: AdminData & { obnov: () => Promise<void> }; souhrny: SouhrnServisu[]; ukoly: Ukol[] }) {
  const [vse, setVse] = useState<Set<string>>(new Set());
  const skupiny = useMemo(() => seskupUkoly(ukoly), [ukoly]);
  // Kritické skupiny jsou otevřené vždy na začátku; ostatní na kliknutí.
  const [prepnute, setPrepnute] = useState<Set<string>>(new Set());
  const otevrene = useMemo(() => {
    const s = new Set<string>(skupiny.filter((g) => g.ton === "problem").map((g) => g.id));
    if (s.size === 0 && skupiny[0]) s.add(skupiny[0].id);
    for (const id of prepnute) { if (s.has(id)) s.delete(id); else s.add(id); }
    return s;
  }, [skupiny, prepnute]);
  const prepni = (id: string) => setPrepnute((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const nalehavych = ukoly.filter((u) => u.ton !== "klid").length;
  const servisu = new Set(ukoly.map((u) => u.servis).filter(Boolean)).size;
  const { otevri } = useZapisPlatby();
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
        <Kpi nazev="Provozní výsledek" nacitam={prvni} neni="V Ekonomice" hodnota={null}
          napoveda="Přijaté platby minus provozní náklady za měsíc. Náklady se evidují v Ekonomice a výsledek počítá její přehled; na tuto kartu se zatím nepřenáší."
          poznamka="otevřete Ekonomiku" href={sestavHash({ sekce: "penize", cast: "ekonomika" })} />
        <Kpi nazev="Platící servisy" nacitam={prvni} neni={c.platicich === null ? "Nedostupné" : null} hodnota={c.platicich ?? 0}
          napoveda="Servisy s aktivní měsíční platbou. Bez interních, testovacích a vypnutých."
          poznamka={c.zkusebnich > 0 ? `+ ${c.zkusebnich} ve zkušebním období` : "žádný ve zkušebním období"} href={sestavHash({ sekce: "servisy", parametry: { pohled: "platici" } })} />
      </div>

      <div className="ow-sec">
        <h2>K vyřízení</h2>
        {!prvni && ukoly.length > 0 && (
          <span title="Číslo v menu u Přehledu = naléhavé úkoly (problém a pozor). Pohled „K pozornosti“ v Servisech počítá servisy se signálem zdraví – jeden servis může mít víc úkolů a některé úkoly (SMS, chyby bez servisu) se netýkají žádného servisu.">
            <b className="ow-num">{ukoly.length}</b> {ukoly.length === 1 ? "úkol" : ukoly.length < 5 ? "úkoly" : "úkolů"} · {nalehavych} naléhavých · {servisu} {servisu === 1 ? "servis" : servisu < 5 ? "servisy" : "servisů"}
          </span>
        )}
      </div>
      <div className="ow-box ow-ukoly">
        {prvni ? [0, 1, 2].map((i) => <div className="ow-row" key={i}><Skelet sirka={56} /><div className="ow-row-text"><Skelet sirka={220 + i * 40} /></div></div>)
          : skupiny.length === 0 ? <Prazdno nadpis="Nic nečeká">Žádná platba, rozhodnutí ani chyba, která by vás potřebovala.</Prazdno>
          : skupiny.map((g) => {
            const otevrena = otevrene.has(g.id);
            const vidim = vse.has(g.id) ? g.ukoly : g.ukoly.slice(0, STROP);
            return (
              <section key={g.id} className="ow-skupina" data-ton={g.ton}>
                <button type="button" className="ow-skupina-hlava" aria-expanded={otevrena} aria-controls={`skupina-${g.id}`} onClick={() => prepni(g.id)}>
                  <Stav ton={g.ton}>{""}</Stav>
                  <span className="ow-skupina-nazev"><b>{g.nazev}</b><small>{g.popis}</small></span>
                  <span className="ow-skupina-cisla">
                    <b className="ow-num">{g.ukoly.length}</b>
                    {g.servisu > 0 && <small>{g.servisu} {g.servisu === 1 ? "servis" : g.servisu < 5 ? "servisy" : "servisů"}</small>}
                  </span>
                  <span className="ow-skupina-castka ow-num" title={g.castka !== null ? "Součet měsíčních cen dotčených servisů" : "Bez přímého finančního dopadu"}>{g.castka !== null ? kc(g.castka) : ""}</span>
                  <span className="ow-chevron" aria-hidden="true">{otevrena ? "▾" : "▸"}</span>
                </button>
                {otevrena && (
                  <div id={`skupina-${g.id}`}>
                    {vidim.map((u) => (
                      <div key={u.klic} className="ow-row ow-ukol">
                        <a className="ow-row-text" href={sestavHash(u.cil)}><b>{u.text}</b><small>{u.detail}</small></a>
                        {u.stari && <span className="ow-row-stari">{u.stari}</span>}
                        {u.druh === "Platba" && u.servis
                          ? <button type="button" className="ow-btn" data-maly data-hlavni={u.skupina === "k_overeni" ? "" : undefined} onClick={() => otevri({ serviceId: u.servis! })}>Zapsat platbu</button>
                          : u.klic.startsWith("crm-ukol:")
                            ? <span className="ow-ukol-akce"><DokoncitUkol id={u.klic.slice("crm-ukol:".length)} nazev={u.text} /><a className="ow-btn" data-maly data-tichy href={sestavHash(u.cil)}>Upravit</a></span>
                            : <a className="ow-btn" data-maly href={sestavHash(u.cil)}>{u.akce}</a>}
                      </div>
                    ))}
                    {g.id === "po_splatnosti" && <a className="ow-row ow-vic" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "pohledavky" } })}>Všechny pohledávky včetně starších měsíců →</a>}
                    {g.ukoly.length > STROP && !vse.has(g.id) && <button type="button" className="ow-row ow-vic" onClick={() => setVse((v) => new Set(v).add(g.id))}>Zobrazit všech {g.ukoly.length}</button>}
                  </div>
                )}
              </section>
            );
          })}
      </div>

      {!prvni && (
        <Suspense fallback={<><div className="ow-sec"><h2>Provize</h2></div><div className="ow-box"><div className="ow-row"><Skelet sirka={220} /></div></div></>}>
          <ProvizeVPrehledu data={data} />
        </Suspense>
      )}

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
});

function RadekAktivity({ s }: { s: SouhrnServisu }) {
  const t = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  return (
    <a className="ow-row" data-husty href={sestavHash({ sekce: "servisy", servis: s.id })}>
      <span className="ow-row-text"><b>{s.nazev}</b></span>
      {t && <span className="ow-trend" data-smer={t.smer}>{t.text}</span>}
      <span className="ow-num" style={{ width: 36, textAlign: "right", fontWeight: 550 }}>{s.zakazky30}</span>
    </a>
  );
}
