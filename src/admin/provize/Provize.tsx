/**
 * Peníze → Provize (nová obrazovka). Tři oddělené kroky:
 *   1. Výpočet    – položky z cen zakázek × sazba (databáze, provize_synchronizuj),
 *   2. Vyúčtování – uzavřené součty; značka „vyplaceno“ je jen poznámka,
 *   3. Přijato    – skutečně doložené peníze (provize_prijmy).
 * Zápisy jen existujícími cestami původního panelu (provize/data.ts). Nastavení sazeb, sdílení
 * se členy a import z Google tabulky zůstávají v záložce „Původní panel“ beze změny.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "../ekonomika/ekonomika.css";
import "./provize.css";
import type { AdminData } from "../data";
import { cislo, datum, kc } from "../format";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { jeDemo } from "../demoRezim";
import { ProvizePanel } from "../../pages/Settings/ProvizePanel";
import { textVyloucenych } from "../../lib/provizeVylouceneOpravy";
import { POZNAMKA_BEZ_OPRAVY } from "../../lib/provizeBezOpravy";
import { prectiCastku, type RozhodnutiProvize } from "../../lib/provizeKontrola";
import { ctiRucniCastku } from "../../lib/provizeRucni";
import { jeMesicPripsan, nactiKurzCnb, poznamkaPrepoctu, prepocetNaKc, type KurzCnb } from "../../lib/provizeMesicni";
import { useEkonomika } from "../ekonomika/data";
import { useFinance } from "../finance/data";
import { posunMesic, mesicZData } from "../finance/model";
import { interniServisy } from "../ekonomika/vypocet";
import { ProvizePrijmy } from "../ekonomika/ProvizePrijmy";
import { StatistikyProvizi } from "./StatistikyProvizi";
import { Info } from "../ekonomika/prvky";
import { POPIS_STAVU_PROVIZE } from "../ekonomika/model";
import {
  druhPolozky, filtrujPolozky, jeVyloucena, krokVypocet, krokVyuctovani, stavRozhodnuti, vychoziServisProvizi,
  type Filtr, type PolozkaProvize, type PrehledProvizi, type RadekVyuctovani,
} from "./model";
import {
  nastavitVyplaceno, pocitatVse, poslatSouhrn, prepnoutVyrazeni, pridatRucni, pripsatMesicni, rozhodnout, servisySProvizemi, smazatRucni,
  testovaciServisy, useProvize, vyuctovat, zrusitVyuctovani, type Vysledek,
} from "./data";

const ZOBRAZENI = [{ id: "kroky", nazev: "Výpočet → vyúčtování → přijato" }, { id: "statistiky", nazev: "Statistiky" }, { id: "puvodni", nazev: "Původní panel" }] as const;
const FILTRY: { id: Exclude<Filtr, number>; nazev: string }[] = [
  { id: "nevyuctovane", nazev: "Nevyúčtované" }, { id: "kontrola", nazev: "Ke kontrole" }, { id: "vyloucene", nazev: "Vyloučené opravami" }, { id: "vyrazene", nazev: "Vyřazené" }, { id: "vse", nazev: "Vše" },
];
const NA_STRANKU = 60;

export function Provize({ cesta, data, servisy }: { cesta: Cesta; data: AdminData; servisy: { service_id: string; service_name: string; role?: string }[] }) {
  const par = cesta.parametry ?? {};
  const zobrazeni = par.z === "puvodni" || par.z === "statistiky" ? par.z : "kroky";
  const dnesStat = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  return (
    <>
      <div className="ow-head">
        <div>
          <h1>Provize</h1>
          <p>Podíl z cen dokončených zakázek servisů, které platí provizí. Výpočet, vyúčtování a skutečně přijaté peníze jsou tři oddělené kroky – sečíst je nejde.</p>
        </div>
      </div>
      <div className="ow-tabs" role="tablist" aria-label="Zobrazení provizí">
        {ZOBRAZENI.map((z) => <button key={z.id} type="button" role="tab" className="ow-tab" aria-selected={zobrazeni === z.id} aria-pressed={zobrazeni === z.id} onClick={() => nastavParametry(cesta, { z: z.id === "kroky" ? null : z.id })}>{z.nazev}</button>)}
      </div>
      {zobrazeni === "puvodni"
        ? (jeDemo() ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Původní panel pracuje jen s ostrými daty.</Prazdno></div>
          : <><p className="ow-dim" style={{ margin: "0 0 10px" }}>Původní panel beze změny funkcí – záloha a místo pro nastavení provizí (sazba, sledované stavy, filtr zařízení, vyloučené opravy, e-mail, měsíční částka), sdílení se členy a import z Google tabulky.</p><div className="ow-puvodni"><ProvizePanel services={servisy.map((s) => ({ service_id: s.service_id, service_name: s.service_name }))} /></div></>)
        : zobrazeni === "statistiky" ? <StatistikyProvizi cesta={cesta} dnes={dnesStat} />
        : <Kroky cesta={cesta} data={data} servisy={servisy} />}
    </>
  );
}

function Kroky({ cesta, data, servisy }: { cesta: Cesta; data: AdminData; servisy: { service_id: string; service_name: string }[] }) {
  const par = cesta.parametry ?? {};
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  const tento = mesicZData(dnes);
  const ek = useEkonomika(data, `${posunMesic(tento, -36)}-01`);
  const fin = useFinance(data, posunMesic(tento, -24));
  const nazvy = useMemo(() => new Map([...data.platby.map((p) => [p.serviceId, p.nazev] as const), ...servisy.map((s) => [s.service_id, s.service_name] as const)]), [data.platby, servisy]);
  const interni = useMemo(() => (fin.data ? interniServisy(fin.data, data) : new Set<string>()), [fin.data, data]);
  const testovaci = useMemo(() => testovaciServisy(data), [data]);

  // Servisy s provizemi: z nastavení provizí (v ukázce z ukázkových vyúčtování).
  const demoServisy = useMemo(() => [...new Set((ek.data?.vyuctovani ?? []).map((v) => v.serviceId))], [ek.data]);
  const [nacteneSProvizemi, setSProvizemi] = useState<{ serviceId: string; zapnuto: boolean }[] | null>(null);
  const [chybaSeznamu, setChybaSeznamu] = useState<string | null>(null);
  const demoKlic = demoServisy.join(",");
  // Ukázka bez ukázkových vyúčtování nemá servisy s provizemi – prázdný stav místo nekonečného načítání.
  const sProvizemi = jeDemo() && !demoKlic && (ek.data || ek.chyba) ? [] : nacteneSProvizemi;
  useEffect(() => {
    if (jeDemo() && !demoKlic) return;
    let zruseno = false;
    servisySProvizemi(demoKlic ? demoKlic.split(",") : []).then((s) => { if (!zruseno) setSProvizemi(s); }, (e: unknown) => { if (!zruseno) setChybaSeznamu(e instanceof Error ? e.message : String(e)); });
    return () => { zruseno = true; };
  }, [demoKlic]);
  // Výchozí servis se zvolí jednou (po načtení seznamu a položek Ekonomiky) – po vyúčtování neskáče jinam.
  const [vychozi, setVychozi] = useState<string | null | undefined>(undefined);
  const ekHotovo = !!ek.data || !!ek.chyba;
  if (vychozi === undefined && sProvizemi && ekHotovo) setVychozi(vychoziServisProvizi(sProvizemi, ek.data?.polozkyProvizi ?? []));
  const vybrany = par.s && sProvizemi?.some((x) => x.serviceId === par.s) ? par.s : vychozi ?? null;
  const st = useProvize(vybrany, ek.data?.vyuctovani ?? []);
  const p = st.prehled;
  const [zprava, setZprava] = useState<Vysledek | null>(null);
  const obnovVse = () => { st.obnov(false); ek.obnov(); };
  const proved = async (f: () => Promise<Vysledek>) => { const r = await f(); setZprava(r); if (r.ok) obnovVse(); return r; };

  const vypocet = useMemo(() => (p ? krokVypocet(p.polozky) : null), [p]);
  const vyuct = useMemo(() => (p ? krokVyuctovani(p.vyuctovani, ek.data?.prijmyProvizi ?? []) : null), [p, ek.data]);
  const prijatoServisu = useMemo(() => (ek.data && vybrany ? ek.data.prijmyProvizi.filter((x) => !x.zruseno && ek.data!.vyuctovani.some((v) => v.id === x.vyuctovaniId && v.serviceId === vybrany)) : []), [ek.data, vybrany]);
  const prijatoRok = prijatoServisu.filter((x) => x.prijato.slice(0, 4) === String(dnes.getFullYear())).reduce((s, x) => s + x.castka, 0);

  if (chybaSeznamu) return <div className="ow-box"><Prazdno nadpis="Provize se nepodařilo načíst">{chybaSeznamu}</Prazdno></div>;
  if (sProvizemi && sProvizemi.length === 0) return <div className="ow-box"><Prazdno nadpis="Žádný servis nemá provize nastavené">Provize zapnete servisu v záložce Původní panel (sazba, sledované stavy). Sazby se tady nemění.</Prazdno></div>;

  return (
    <>
      <div className="ow-lista pv-servisy">
        <div className="ow-chips" role="group" aria-label="Servis">
          {!sProvizemi ? <Skelet sirka={200} /> : sProvizemi.map((x) => (
            <button key={x.serviceId} type="button" className="ow-chip" aria-pressed={x.serviceId === vybrany} onClick={() => { setZprava(null); nastavParametry(cesta, { s: x.serviceId, f: null, q: null, v: null }); }}>
              {nazvy.get(x.serviceId) ?? "Servis"}{!x.zapnuto && <small>vypnuto</small>}{testovaci.has(x.serviceId) ? <small>test</small> : interni.has(x.serviceId) && <small>interní</small>}
            </button>
          ))}
        </div>
        <button type="button" className="ow-btn" data-maly onClick={() => st.obnov(true)} disabled={st.nacitam || !vybrany} title="Načte nově dokončené zakázky a přepočte nevyúčtované (provize_synchronizuj)">{st.nacitam ? "Načítám…" : "Načíst nové zakázky"}</button>
      </div>

      {st.chyba && <p className="ow-hlaska" data-ton="problem" role="alert">Provize: {st.chyba} <button type="button" className="ow-btn" data-maly onClick={() => st.obnov(false)}>Zkusit znovu</button></p>}
      {zprava && <p className="ow-hlaska" data-ton={zprava.ok ? "ok" : "problem"} role="status">{zprava.zprava}</p>}

      <ol className="pv-kroky" aria-label="Postup provizí">
        <li><a href="#pv-vypocet"><b>1 · Výpočet</b><span>{vypocet ? `${kc(vypocet.kVyuctovani.provize)} k vyúčtování` : "…"}</span></a></li>
        <li><a href="#pv-vyuctovani"><b>2 · Vyúčtování</b><span>{vyuct ? `${kc(vyuct.cekaNaDoklad)} čeká na doložení` : "…"}</span></a></li>
        <li><a href="#pv-prijato"><b>3 · Přijato</b><span>{ek.data ? `${kc(prijatoRok)} doloženo v roce ${dnes.getFullYear()}` : "…"}</span></a></li>
      </ol>

      {!p || !vybrany ? <div className="ow-box" style={{ padding: 16 }}><Skelet sirka={260} /></div> : (
        <>
          <KrokVypoctu p={p} serviceId={vybrany} cekajici={st.cekajici} cesta={cesta} dnes={dnes} proved={proved} vyuctovaniOznaceni={new Map(p.vyuctovani.map((v) => [v.id, v.oznaceni]))} />
          <KrokVyuctovani p={p} serviceId={vybrany} radky={vyuct!} vypocet={vypocet!} cesta={cesta} proved={proved} />
        </>
      )}

      <section className="pv-krok" id="pv-prijato" aria-labelledby="pv-prijato-h">
        <h2 id="pv-prijato-h"><span className="pv-cislo">3</span>Skutečně přijaté peníze</h2>
        <p className="pv-popis">Jediný doklad příjmu provize: kdy, kolik a jak peníze přišly. Jen tohle Ekonomika počítá jako přijatý příjem. Provize zaplacená fakturou Jobi je už v platbách faktur – nezapočte se dvakrát.</p>
        {ek.chyba ? <p className="ow-hlaska" data-ton="problem">{ek.chyba}</p>
          : !ek.data || !fin.data ? <Skelet sirka={240} />
          : ek.data.nenasazeno.includes("provize_prijmy") ? <p className="ow-hlaska">Na tomto serveru ještě není tabulka provize_prijmy (migrace 20261219110000). Do té doby nejde doložit přijetí – vyúčtování a značka „vyplaceno“ fungují dál.</p>
          : <div className="ek-mriz"><ProvizePrijmy ek={ek.data} faktury={fin.data.faktury} nazvy={nazvy} interni={interni} obnov={obnovVse} dnes={dnes} serviceId={vybrany ?? undefined} nadpis="Doložení přijetí" /></div>}
      </section>
    </>
  );
}

// ── Krok 1: výpočet ────────────────────────────────────────────────────────

function KrokVypoctu({ p, serviceId, cekajici, cesta, dnes, proved, vyuctovaniOznaceni }: {
  p: PrehledProvizi; serviceId: string; cekajici: ReturnType<typeof useProvize>["cekajici"]; cesta: Cesta; dnes: Date;
  proved: (f: () => Promise<Vysledek>) => Promise<Vysledek>; vyuctovaniOznaceni: Map<number, string>;
}) {
  const par = cesta.parametry ?? {};
  const v = krokVypocet(p.polozky);
  const n = p.nastaveni;
  const filtr: Filtr = par.v && /^\d+$/.test(par.v) ? Number(par.v) : FILTRY.some((f) => f.id === par.f) ? (par.f as Filtr) : v.keKontrole ? "kontrola" : "nevyuctovane";
  const dotaz = par.q ?? "";
  const radky = filtrujPolozky(p.polozky, filtr, dotaz).sort((a, b) => Number(b.ke_kontrole) - Number(a.ke_kontrole) || b.zapsano_at.localeCompare(a.zapsano_at));
  const pocty = Object.fromEntries(FILTRY.map((f) => [f.id, filtrujPolozky(p.polozky, f.id, "").length])) as Record<string, number>;
  const [stranka, setStranka] = useState(1);
  // Seznam řádků je dlouhý a odsouvá vyúčtování dolů – výchozí je sbalený.
  // Rozbalí se sám jen při práci se seznamem (filtr, hledání nebo odkaz na konkrétní vyúčtování).
  const [seznamOtevren, setSeznamOtevren] = useState(() => Boolean(par.f || par.q || par.v));
  const klicSeznamu = `${par.f ?? ""}|${par.q ?? ""}|${par.v ?? ""}`;
  const [minulyKlic, setMinulyKlic] = useState(klicSeznamu);
  if (klicSeznamu !== minulyKlic) { setMinulyKlic(klicSeznamu); if (par.f || par.q || par.v) setSeznamOtevren(true); }
  const [pracuji, setPracuji] = useState<number | null>(null);
  const akce = async (id: number, f: () => Promise<Vysledek>) => { setPracuji(id); await proved(f); setPracuji(null); };

  return (
    <section className="pv-krok" id="pv-vypocet" aria-labelledby="pv-vypocet-h">
      <h2 id="pv-vypocet-h"><span className="pv-cislo">1</span>Výpočet z cen zakázek</h2>
      <p className="pv-popis">
        {n ? <>Sazba <b>{String(Math.round(n.sazba * 10000) / 100).replace(".", ",")} %</b> z ceny zakázek ve stavech {n.statusy.map((s) => `„${s}“`).join(", ")}{n.od ? ` od ${datum(n.od)}` : ""}{n.filtr ? ` · jen zařízení „${n.filtr}“` : ""}{n.vyloucena_zarizeni?.length ? ` · bez zařízení „${textVyloucenych(n.vyloucena_zarizeni)}“` : ""}{n.v_platbe ? " · přičítá se k měsíční platbě za jobi" : ""}{n.jen_z_objednavek ? " · jen z objednávkového formuláře" : ""}{n.vylouceny_opravy?.length ? ` · bez oprav „${textVyloucenych(n.vylouceny_opravy)}“` : ""}{n.nepocitat_bez_opravy ? " · zakázky bez opravy (jen diagnostika / doprava) se nepočítají" : ""} · {n.zapnuto ? "zapnuto" : "vypnuto"}. </> : "Provize nejsou nastavené. "}
        Počítá databáze; sazby se tady nemění – <a href={sestavHash({ ...cesta, parametry: { ...par, z: "puvodni" } })}>nastavení v původním panelu</a>.
      </p>
      <div className="ow-kpis">
        <Kpi nazev="K vyúčtování" hodnota={kc(v.kVyuctovani.provize)} poznamka={`${cislo(v.kVyuctovani.pocet)} řádků · základ ${kc(v.kVyuctovani.zaklad)}`} napoveda="Nevyúčtované, nevyřazené a rozhodnuté řádky – půjdou do příštího vyúčtování. Ruční a měsíční položky včetně záporných." />
        <Kpi nazev="Ke kontrole" hodnota={<span data-ton={v.keKontrole ? "pozor" : undefined}>{cislo(v.keKontrole)}</span>} poznamka={v.keKontrole ? "do vyúčtování nepůjdou, dokud nerozhodnete" : "nic nečeká"} napoveda="Zakázky, kde vyloučené slovo sedí na položku s další prací. Rozhodněte: bez nich, plně, nebo vlastní základ." />
        <Kpi nazev="Čeká na vydání" hodnota={cekajici ? `≈ ${kc(cekajici.provize)}` : "–"} poznamka={cekajici ? `${cislo(cekajici.pocet)} zakázek ve výrobě · odhad` : "odhad není k dispozici"} napoveda="Odhad z rozpracovaných zakázek, které ještě nejsou ve sledovaném stavu. Nic se nezapisuje." />
        <Kpi nazev="Ručně vyřazené" hodnota={cislo(v.vyrazenoRucne.pocet)} poznamka={<>{v.vyrazenoRucne.pocet ? `${kc(v.vyrazenoRucne.provize)} se nepočítá` : "žádné"}{v.vyrazenoAutomaticky ? <> · {cislo(v.vyrazenoAutomaticky)} dalších automaticky (vyloučené opravy, bez opravy)</> : null}</>} napoveda="Řádky, které jste ručně vyřadili z výpočtu – jdou vrátit. Zvlášť je počet zakázek vyřazených automaticky, protože na nich zbyly jen vyloučené opravy nebo jen diagnostika a doprava (provize 0); ty jsou ve filtru „Vyloučené opravami“." />
      </div>

      <MesicniCastka p={p} serviceId={serviceId} dnes={dnes} proved={proved} />
      <RucniPolozka serviceId={serviceId} proved={proved} />

      <details className="pv-detail pv-seznam" open={seznamOtevren} onToggle={(e) => setSeznamOtevren((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Řádky zakázek <span className="ow-dim">{cislo(pocty.nevyuctovane)} nevyúčtovaných · {cislo(pocty.vse)} celkem</span>{pocty.kontrola > 0 && <> <Stav ton="pozor">{cislo(pocty.kontrola)} ke kontrole</Stav></>}</summary>
      <div className="ow-lista" style={{ marginTop: 12 }}>
        <div className="ow-chips" role="group" aria-label="Řádky výpočtu">
          {typeof filtr === "number" && <button type="button" className="ow-chip" aria-pressed="true" onClick={() => nastavParametry(cesta, { v: null })}>Vyúčtování {vyuctovaniOznaceni.get(filtr) ?? filtr} ✕</button>}
          {FILTRY.map((f) => <button key={f.id} type="button" className="ow-chip" aria-pressed={filtr === f.id} onClick={() => { setStranka(1); nastavParametry(cesta, { f: f.id, v: null }); }}>{f.nazev}<small>{cislo(pocty[f.id])}</small></button>)}
        </div>
        <input className="ow-input" type="search" value={dotaz} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} placeholder="Číslo zakázky, zařízení…" aria-label="Hledat v řádcích provizí" />
      </div>
      <ul className="pv-radky" aria-label="Řádky provizí">
        {radky.length === 0 ? <li className="pv-prazdno">Nic neodpovídá.</li> : radky.slice(0, stranka * NA_STRANKU).map((x) => (
          <RadekPolozky key={x.id} x={x} pracuji={pracuji === x.id} oznaceni={x.vyuctovani_id !== null ? vyuctovaniOznaceni.get(x.vyuctovani_id) ?? null : null}
            onRozhodni={(volba, zaklad) => void akce(x.id, () => rozhodnout(x, volba, zaklad))}
            onPlne={() => void akce(x.id, () => pocitatVse(x, !x.pocitat_vse))}
            onVyradit={() => void akce(x.id, () => prepnoutVyrazeni(x))}
            onSmazat={() => void akce(x.id, () => smazatRucni(x))} />
        ))}
      </ul>
      {radky.length > stranka * NA_STRANKU && <div className="ow-dalsi"><button type="button" className="ow-btn" onClick={() => setStranka((s) => s + 1)}>Zobrazit dalších {Math.min(NA_STRANKU, radky.length - stranka * NA_STRANKU)}</button></div>}
      </details>
    </section>
  );
}

function RadekPolozky({ x, pracuji, oznaceni, onRozhodni, onPlne, onVyradit, onSmazat }: {
  x: PolozkaProvize; pracuji: boolean; oznaceni: string | null;
  onRozhodni: (volba: Exclude<RozhodnutiProvize, "ceka">, zaklad: number | null) => void; onPlne: () => void; onVyradit: () => void; onSmazat: () => void;
}) {
  const druh = druhPolozky(x);
  const rozh = stavRozhodnuti(x);
  const [vlastni, setVlastni] = useState("");
  const [chyba, setChyba] = useState<string | null>(null);
  const [rozbal, setRozbal] = useState(x.ke_kontrole);
  const nevyuct = x.vyuctovani_id === null;
  const stav: { ton: "ok" | "pozor" | "klid" | "problem"; text: string } = x.ke_kontrole && nevyuct ? { ton: "pozor", text: "Ke kontrole" }
    : x.vyrazeno ? { ton: "klid", text: x.poznamka === POZNAMKA_BEZ_OPRAVY ? "Bez opravy" : "Vyřazeno" }
    : !nevyuct ? { ton: "ok", text: `Vyúčtováno${oznaceni ? ` ${oznaceni}` : ""}` }
    : { ton: "klid", text: "K vyúčtování" };
  return (
    <li className="pv-radek" data-vyrazeno={x.vyrazeno ? "" : undefined}>
      <div className="pv-radek-hlava">
        <span className="pv-kod"><b>{druh === "zakazka" ? x.kod : druh === "rucni" ? "Ruční položka" : "Měsíční částka"}</b><small>{druh === "zakazka" ? x.zarizeni ?? "—" : x.poznamka ?? "—"}{x.importovano ? " · import" : ""} · {datum(x.zapsano_at)}</small></span>
        <span className="pv-castky"><b className={x.provize < 0 ? "ek-zaporne" : undefined}>{kc(Number(x.provize))}</b>{druh === "zakazka" && <small>ze {kc(Number(x.zaklad))}{x.zaklad_plny !== null && Number(x.zaklad_plny) !== Number(x.zaklad) ? ` (plná ${kc(Number(x.zaklad_plny))})` : ""}</small>}</span>
        <Stav ton={stav.ton}>{stav.text}</Stav>
      </div>
      {nevyuct && (
        <div className="pv-radek-akce">
          {(x.ke_kontrole || (x.nejasne_opravy?.length ?? 0) > 0) && <button type="button" className="ow-btn" data-maly onClick={() => setRozbal((r) => !r)} aria-expanded={rozbal}>{x.ke_kontrole ? "Rozhodnout" : "Změnit rozhodnutí"}</button>}
          {jeVyloucena(x) && !x.nejasne_opravy?.length && <button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji} onClick={onPlne} title={x.pocitat_vse ? "Vrátit se k automatickému základu (bez vyloučených oprav / bez zakázky bez opravy)" : x.poznamka === POZNAMKA_BEZ_OPRAVY ? "Zakázka bez opravy (jen diagnostika / doprava) – započítat přesto plnou cenu" : "Započítat plnou cenu včetně vyloučených oprav"}>{x.pocitat_vse ? "Bez vyloučených oprav" : `Počítat plně${x.zaklad_plny ? ` (${kc(Number(x.zaklad_plny))})` : ""}`}</button>}
          {druh !== "zakazka" ? <button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji} onClick={onSmazat}>Smazat</button>
            : <button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji} onClick={onVyradit}>{x.vyrazeno ? "Vrátit do výpočtu" : "Vyřadit"}</button>}
          {pracuji && <span className="ow-dim">Ukládám…</span>}
        </div>
      )}
      {nevyuct && rozbal && (x.ke_kontrole || (x.nejasne_opravy?.length ?? 0) > 0) && (
        <div className="pv-rozhodnuti">
          <p className="ow-dim">{rozh === "ceka" ? "Vyloučené slovo sedí na položku, ve které je i jiná práce. Jak zakázku započítat?" : `Rozhodnuto${x.zkontrolovano_at ? ` ${datum(x.zkontrolovano_at)}` : ""}. Když se nejasné položky změní, objeví se tu znovu.`}</p>
          {x.opravy?.map((o, i) => <div key={i} className="pv-oprava"><span>{o.nazev || "—"}</span><b>{kc(Number(o.cena) || 0)}</b><small>{o.nejasna ? "nejasné" : o.pocita ? "počítá se" : "nepočítá se"}</small></div>)}
          <div className="pv-volby">
            <button type="button" className="ow-btn" data-maly aria-pressed={rozh === "bez"} disabled={pracuji} onClick={() => onRozhodni("bez", null)}>Bez nich · {kc(Number(x.zaklad_auto ?? 0))}</button>
            <button type="button" className="ow-btn" data-maly aria-pressed={rozh === "plne"} disabled={pracuji} onClick={() => onRozhodni("plne", null)}>Plně · {kc(Number(x.zaklad_plny ?? 0))}</button>
            <input className="ow-input" inputMode="decimal" value={vlastni} onChange={(e) => setVlastni(e.target.value)} placeholder="vlastní základ" aria-label="Vlastní základ v Kč" />
            <button type="button" className="ow-btn" data-maly aria-pressed={rozh === "castka"} disabled={pracuji || !vlastni.trim()} onClick={() => { const r = prectiCastku(vlastni, x.zaklad_plny === null ? null : Number(x.zaklad_plny)); if (!r.ok) setChyba(r.chyba); else { setChyba(null); onRozhodni("castka", r.castka); } }}>Vlastní</button>
          </div>
          {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
        </div>
      )}
    </li>
  );
}

function RucniPolozka({ serviceId, proved }: { serviceId: string; proved: (f: () => Promise<Vysledek>) => Promise<Vysledek> }) {
  const [castka, setCastka] = useState("");
  const [popis, setPopis] = useState("");
  const [bezi, setBezi] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const zamek = useRef(false);
  const pridat = async (znamenko: 1 | -1) => {
    const c = ctiRucniCastku(castka);
    if (c === null) { setChyba("Zadejte částku (kladné číslo)."); return; }
    if (!popis.trim()) { setChyba("Napište, za co to je."); return; }
    if (zamek.current) return;
    zamek.current = true; setBezi(true); setChyba(null);
    const r = await proved(() => pridatRucni(serviceId, znamenko * c, popis.trim()));
    zamek.current = false; setBezi(false);
    if (r.ok) { setCastka(""); setPopis(""); }
  };
  return (
    <details className="pv-detail">
      <summary>Ruční položka <span className="ow-dim">připsat k vyplacení nebo odečíst dluh – půjde do dalšího vyúčtování</span></summary>
      <div className="pv-form">
        <input className="ow-input ow-num" value={castka} onChange={(e) => setCastka(e.target.value)} placeholder="Částka v Kč" inputMode="decimal" aria-label="Částka ruční položky" />
        <input className="ow-input" value={popis} onChange={(e) => setPopis(e.target.value)} placeholder="Za co (např. iPhone 13 od servisu)" aria-label="Poznámka ruční položky" maxLength={200} />
        <button type="button" className="ow-btn" data-hlavni disabled={bezi} onClick={() => void pridat(1)}>+ Připsat</button>
        <button type="button" className="ow-btn" disabled={bezi} onClick={() => void pridat(-1)}>− Odečíst</button>
      </div>
      {chyba && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
    </details>
  );
}

function MesicniCastka({ p, serviceId, dnes, proved }: { p: PrehledProvizi; serviceId: string; dnes: Date; proved: (f: () => Promise<Vysledek>) => Promise<Vysledek> }) {
  const castka = Number(p.nastaveni?.mesicni_castka) || 0;
  const mena = p.nastaveni?.mesicni_mena ?? "USD";
  const ceka = castka > 0 && !jeMesicPripsan(p.polozky, dnes);
  const [kurz, setKurz] = useState<KurzCnb | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [bezi, setBezi] = useState(false);
  useEffect(() => {
    if (!ceka || mena === "CZK") return;
    let zruseno = false;
    (jeDemo() ? Promise.resolve({ mena, kurz: 23.42, platnost: null }) : nactiKurzCnb(mena)).then((k) => { if (!zruseno) setKurz(k); }, (e: unknown) => { if (!zruseno) setChyba(e instanceof Error ? e.message : "Kurz se nepodařilo načíst."); });
    return () => { zruseno = true; };
  }, [ceka, mena]);
  if (!ceka) return null;
  const czk = mena === "CZK" ? castka : kurz ? prepocetNaKc(castka, kurz.kurz) : null;
  return (
    <div className="ow-hlaska pv-mesicni">
      <span>Měsíční částka {castka.toLocaleString("cs-CZ")} {mena} za {dnes.toLocaleDateString("cs-CZ", { month: "long" })} ještě není připsaná{czk !== null ? ` (= ${kc(czk)}${kurz ? ` kurzem ČNB ${kurz.kurz.toLocaleString("cs-CZ")}` : ""})` : ""}.{chyba ? ` ${chyba}` : ""}</span>
      <button type="button" className="ow-btn" data-maly data-hlavni disabled={bezi || czk === null} onClick={async () => { if (czk === null) return; setBezi(true); await proved(() => pripsatMesicni(serviceId, czk, mena === "CZK" ? "Měsíční částka" : poznamkaPrepoctu(castka, mena, kurz!.kurz, kurz!.platnost), dnes)); setBezi(false); }}>Připsat</button>
    </div>
  );
}

// ── Krok 2: vyúčtování ─────────────────────────────────────────────────────

function KrokVyuctovani({ p, serviceId, radky, vypocet, cesta, proved }: {
  p: PrehledProvizi; serviceId: string; radky: ReturnType<typeof krokVyuctovani>; vypocet: ReturnType<typeof krokVypocet>; cesta: Cesta;
  proved: (f: () => Promise<Vysledek>) => Promise<Vysledek>;
}) {
  const [oznaceni, setOznaceni] = useState("");
  const [potvrdit, setPotvrdit] = useState<null | "vyuctovat" | "vse" | RadekVyuctovani>(null);
  const [souhrn, setSouhrn] = useState(true);
  const [pracuji, setPracuji] = useState<number | "vse" | "novy" | null>(null);
  const [vse, setVse] = useState(false);
  const zobrazit = vse ? radky.radky : radky.radky.slice(0, 8);
  const proveď = async (k: typeof pracuji, f: () => Promise<Vysledek>) => { setPracuji(k); await proved(f); setPracuji(null); };
  const vyuctuj = async () => {
    setPotvrdit(null); setPracuji("novy");
    const r = await vyuctovat(serviceId, oznaceni.trim() || null);
    await proved(async () => r);
    if (r.ok && r.id && souhrn) await proved(() => poslatSouhrn(r.id!));
    if (r.ok) setOznaceni("");
    setPracuji(null);
  };
  return (
    <section className="pv-krok" id="pv-vyuctovani" aria-labelledby="pv-vyuctovani-h">
      <h2 id="pv-vyuctovani-h"><span className="pv-cislo">2</span>Vyúčtování</h2>
      <p className="pv-popis">Vyúčtování uzavře všechny spočtené řádky (kromě těch ke kontrole) do jednoho součtu. Pozdější zdražení zakázky jde do doplatku. Vyúčtování není příjem – peníze doložíte v kroku 3.</p>
      <div className="pv-form">
        <input className="ow-input" value={oznaceni} onChange={(e) => setOznaceni(e.target.value)} placeholder="označení (výchozí: dnešní datum)" aria-label="Označení vyúčtování" />
        <button type="button" className="ow-btn" data-hlavni disabled={pracuji !== null || vypocet.kVyuctovani.pocet === 0} onClick={() => setPotvrdit("vyuctovat")}>Vyúčtovat {kc(vypocet.kVyuctovani.provize)}</button>
      </div>
      <div className="ow-kpis" style={{ marginTop: 12 }}>
        <Kpi nazev="Vyúčtováno celkem" hodnota={kc(radky.vyuctovano)} poznamka={`${cislo(radky.radky.length)} vyúčtování`} napoveda="Součet všech vyúčtování servisu (i původně importovaných)." />
        <Kpi nazev="Čeká na doložení" hodnota={kc(radky.cekaNaDoklad)} poznamka="vyúčtováno − doložené přijetí" napoveda="Část vyúčtování, ke které není zapsané přijetí peněz (krok 3)." />
        <Kpi nazev="Jen značka „vyplaceno“" hodnota={<span data-ton={radky.jenZnackou ? "pozor" : undefined}>{kc(radky.jenZnackou)}</span>} poznamka="označeno, ale bez dokladu příjmu" napoveda="Vyúčtování označená jako vyplacená, ke kterým chybí zápis přijetí. Značka neříká kdy ani kolik přišlo – Ekonomika je jako příjem nepočítá." />
        <Kpi nazev="Bez značky" hodnota={cislo(radky.nevyplacenych)} poznamka="vyúčtování neoznačená jako vyplacená" napoveda="Počet vyúčtování bez značky vyplaceno." />
      </div>
      {radky.radky.length === 0 ? <p className="ow-dim">Zatím žádné vyúčtování.</p> : (
        <ul className="pv-radky" aria-label="Vyúčtování">
          {zobrazit.map((r) => (
            <li key={r.id} className="pv-radek">
              <div className="pv-radek-hlava">
                <span className="pv-kod"><b>{r.oznaceni}</b><small>{datum(r.created_at)} · {cislo(r.pocet)} řádků · základ {kc(Number(r.soucet_zaklad))}{r.importovano ? " · import" : ""}</small></span>
                <span className="pv-castky"><b>{kc(Number(r.soucet_provize))}</b><small>{r.prijato ? `přijato ${kc(r.prijato)}` : "nic nedoloženo"}</small></span>
                <Stav ton={r.stav === "prijato" ? "ok" : r.stav === "castecne" ? "pozor" : "klid"}>{POPIS_STAVU_PROVIZE[r.stav]}</Stav>
              </div>
              <div className="pv-radek-akce">
                <button type="button" className="ow-btn" data-maly data-tichy aria-pressed={!!r.vyplaceno_at} disabled={pracuji !== null} onClick={() => void proveď(r.id, () => nastavitVyplaceno(serviceId, r.id, !r.vyplaceno_at))} title="Jen vaše poznámka – není to doklad příjmu">
                  {r.vyplaceno_at ? `✓ značka vyplaceno ${datum(r.vyplaceno_at)}` : "Označit vyplaceno"}
                </button>
                {r.jenZnacka && <span className="pv-varovani">značka bez dokladu příjmu</span>}
                <a className="ow-btn" data-maly data-tichy href={sestavHash({ ...cesta, parametry: Object.fromEntries(Object.entries({ ...(cesta.parametry ?? {}), v: String(r.id) }).filter(([k]) => k !== "f")) })} onClick={() => setTimeout(() => document.getElementById("pv-vypocet")?.scrollIntoView({ behavior: "smooth" }), 30)}>Řádky</a>
                <button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji !== null} onClick={() => void proveď(r.id, () => poslatSouhrn(r.id))} title="Pošle souhrn vyúčtování na e-mail majitele z nastavení provizí">Souhrn e-mailem</button>
                <button type="button" className="ow-btn" data-maly data-tichy disabled={pracuji !== null} onClick={() => setPotvrdit(r)}>Zrušit…</button>
                {pracuji === r.id && <span className="ow-dim">Ukládám…</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="pv-pata">
        {radky.radky.length > 8 && <button type="button" className="ow-btn" data-maly data-tichy onClick={() => setVse((x) => !x)}>{vse ? "Jen posledních 8" : `Všech ${radky.radky.length}`}</button>}
        {radky.nevyplacenych > 0 && <button type="button" className="ow-btn" data-maly disabled={pracuji !== null} onClick={() => setPotvrdit("vse")}>Označit všechna jako vyplacená ({radky.nevyplacenych})</button>}
        <Info nadpis="Značka „vyplaceno“" vpravo><p>Hromadné i jednotlivé označení zůstává jako dřív. Je to jen vaše poznámka s dnešním datem – neříká, kdy a kolik peněz přišlo, a Ekonomika ji jako příjem nepočítá. Příjem doložíte v kroku 3 (Zapsat přijetí).</p></Info>
      </div>
      {potvrdit && (
        <Potvrzeni nadpis={potvrdit === "vyuctovat" ? "Vyúčtovat provize" : potvrdit === "vse" ? "Označit jako vyplacené" : "Zrušit vyúčtování"} zavri={() => setPotvrdit(null)}
          tlacitko={potvrdit === "vyuctovat" ? "Vyúčtovat" : potvrdit === "vse" ? "Označit vše" : "Zrušit vyúčtování"} nebezpecne={typeof potvrdit === "object"}
          potvrd={() => { if (potvrdit === "vyuctovat") void vyuctuj(); else if (potvrdit === "vse") { setPotvrdit(null); void proveď("vse", () => nastavitVyplaceno(serviceId, null, true)); } else { const r = potvrdit; setPotvrdit(null); void proveď(r.id, () => zrusitVyuctovani(r.id)); } }}>
          {potvrdit === "vyuctovat" ? <>
            <p>Uzavřít {cislo(vypocet.kVyuctovani.pocet)} řádků pod označením „{oznaceni.trim() || "dnešní datum"}“? Základ {kc(vypocet.kVyuctovani.zaklad)}, provize <b>{kc(vypocet.kVyuctovani.provize)}</b>. Vyúčtované řádky se už nemění – pozdější zdražení půjde do doplatku.</p>
            {vypocet.keKontrole > 0 && <p className="ow-hlaska" data-ton="pozor">{vypocet.keKontrole} zakázek čeká na kontrolu – do tohoto vyúčtování nepůjdou.</p>}
            <label className="ow-check"><input type="checkbox" checked={souhrn} onChange={(e) => setSouhrn(e.target.checked)} /> Poslat souhrn e-mailem majiteli (jako dosud po každém vyúčtování)</label>
          </> : potvrdit === "vse" ? <p>Všechna vyúčtování bez značky ({radky.nevyplacenych}) dostanou značku „vyplaceno“ s dnešním datem. Jednotlivě jde kdykoli vrátit. <b>Není to doklad o přijetí peněz</b> – ten zapisujete v kroku 3.</p>
          : <p>Vyúčtování {potvrdit.oznaceni} ({cislo(potvrdit.pocet)} řádků, {kc(Number(potvrdit.soucet_provize))}) se smaže a řádky se vrátí mezi nevyúčtované.{potvrdit.prijato ? ` K vyúčtování je doložené přijetí ${kc(potvrdit.prijato)} – nejdřív ho v kroku 3 zrušte s důvodem.` : ""}</p>}
        </Potvrzeni>
      )}
      {p.vyuctovani.length === 0 && null}
    </section>
  );
}

function Potvrzeni({ nadpis, children, tlacitko, nebezpecne, potvrd, zavri }: { nadpis: string; children: ReactNode; tlacitko: string; nebezpecne?: boolean; potvrd: () => void; zavri: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="ow-dialog" aria-labelledby="pv-potvrzeni" onClose={zavri}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava"><h2 id="pv-potvrzeni">{nadpis}</h2><button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} aria-label="Zavřít" style={{ marginLeft: "auto" }}>✕</button></div>
        <div className="ow-dialog-telo">{children}</div>
        <div className="ow-dialog-pata">
          <button type="button" className="ow-btn" onClick={zavri}>Zpět</button>
          <button type="button" className="ow-btn" data-hlavni={nebezpecne ? undefined : ""} data-nebezpecne={nebezpecne ? "" : undefined} onClick={potvrd}>{tlacitko}</button>
        </div>
      </div>
    </dialog>
  );
}
