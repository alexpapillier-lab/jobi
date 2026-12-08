/**
 * Analytika → Zdraví zákazníků (bod 19). Vysvětlitelné signály místo skóre:
 * každý servis „Vyžaduje pozornost“ má konkrétní důvod s čísly, pravidlo
 * a krok. Noví zákazníci a malé provozy se trendem nehodnotí.
 */
import { useMemo, type ReactNode } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import { NAZEV_OBCHODU, type SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { cislo, kc } from "../format";
import { Prazdno, Skelet } from "../ui";
import type { Kontext } from "../analytika/zdroj";
import type { Signal } from "../analytika/signaly";
import { Hero, Info } from "../ekonomika/prvky";
import { NAZEV_OBLASTI_ZDRAVI, OBLASTI_ZDRAVI, prehledZdravi, type VstupCrm, type ZdraviServisu } from "./model";
import { useZdravi } from "./zdraviData";

const POHLEDY = [{ id: "pozornost", nazev: "Vyžaduje pozornost" }, { id: "sledovat", nazev: "Jen informace" }, { id: "bez", nazev: "Bez varovných signálů" }] as const;
const VAHA = { problem: "Problém", pozor: "Pozor", info: "Info" } as const;

export function Zdravi({ cesta, souhrny, data, kontext, crm = null, akceCrm }: {
  cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData; kontext: Kontext;
  /** Volitelný vstup CRM (proud A) – otevřené požadavky. */
  crm?: VstupCrm;
  /** Volitelná akce CRM (založit úkol…) – zapojí hlavní session. */
  akceCrm?: (servis: SouhrnServisu, signaly: Signal[]) => ReactNode;
}) {
  const p = cesta.parametry ?? {};
  const pohled = POHLEDY.some((x) => x.id === p.pohled) ? (p.pohled as (typeof POHLEDY)[number]["id"]) : "pozornost";
  const oblast = (OBLASTI_ZDRAVI as readonly string[]).includes(p.oblast ?? "") ? p.oblast! : null;
  const z = useZdravi(souhrny, data, kontext, crm);
  const prehled = useMemo(() => (z.vysledek ? prehledZdravi(z.vysledek) : null), [z.vysledek]);
  // Levné filtrování – bez useMemo (parametry adresy se mění jen klikem).
  const zPohledu = prehled ? prehled[pohled] : [];
  const seznam = oblast ? zPohledu.filter((x) => x.signaly.some((g) => g.oblast === oblast && (pohled !== "pozornost" || g.vaha !== "info"))) : zPohledu;
  const poctyOblasti = new Map<string, number>();
  for (const x of zPohledu) for (const o of new Set(x.signaly.filter((g) => pohled !== "pozornost" || g.vaha !== "info").map((g) => g.oblast))) poctyOblasti.set(o, (poctyOblasti.get(o) ?? 0) + 1);
  const mrrVOhrozeni = prehled ? prehled.pozornost.reduce((a, x) => a + (x.servis.cenaMesicne ?? 0), 0) : 0;

  return (
    <>
      <div className="ek-hlava">
        <div>
          <h1>Zdraví zákazníků
            <Info nadpis="Jak se zdraví hodnotí">
              <p>Žádné skóre 0–100: na spolehlivé číslo zatím nemáme dost historie. Místo něj signály – každý s pravidlem a důvodem v číslech. Bez signálu není servis nikdy „rizikový“.</p>
              <p>Aktivita se srovnává jen s vlastní historií servisu (obvyklý týden za poslední 3 měsíce). Nový zákazník (do 8 týdnů) a provoz s méně než 1 zakázkou týdně se trendem nehodnotí. Pokles, který loni ve stejných týdnech proběhl také, je jen informace (sezóna).</p>
            </Info>
          </h1>
          <p>Kdo potřebuje pozornost a proč – platby, aktivita proti vlastní historii, funkce, onboarding, technika a požadavky.</p>
        </div>
        <div className="ek-hlava-akce"><button type="button" className="ow-btn" onClick={z.obnov} disabled={z.nacitam}>{z.nacitam ? "Načítám…" : "Obnovit"}</button></div>
      </div>

      <div className="ek-hero ow-rs-hero">
        <Hero nazev="Vyžaduje pozornost" hodnota={prehled ? cislo(prehled.pozornost.length) : <Skelet sirka={40} />} ton={prehled?.pozornost.length ? "problem" : "ok"} href={sestavHash({ ...cesta, parametry: { ...p, pohled: "pozornost" } })}
          pata={prehled ? <span>{prehled.pozornost.filter((x) => x.stav === "problem").length} s problémem · MRR {kc(mrrVOhrozeni)}</span> : null} />
        <Hero nazev="Jen informace" hodnota={prehled ? cislo(prehled.sledovat.length) : <Skelet sirka={40} />} href={sestavHash({ ...cesta, parametry: { ...p, pohled: "sledovat" } })} pata={<span>signály bez nutnosti zasáhnout</span>} />
        <Hero nazev="Bez varovných signálů" hodnota={prehled ? cislo(prehled.bez.length) : <Skelet sirka={40} />} ton="ok" href={sestavHash({ ...cesta, parametry: { ...p, pohled: "bez" } })} pata={prehled ? <span>z {cislo(prehled.celkem)} obchodních servisů</span> : null} />
        <Hero nazev="Trend se nehodnotí" hodnota={prehled ? cislo(prehled.noviNeboMaloDat) : <Skelet sirka={40} />} pata={<span>nový zákazník nebo malý provoz</span>}
          info={<Info nadpis="Proč se nehodnotí" vpravo><p>Servis kratší než 8 týdnů nemá „obvyklý týden“. U provozu s méně než 1 zakázkou týdně by jedna dovolená vypadala jako pád. Platby, chyby a nastavení se hodnotí i u nich.</p></Info>} />
      </div>

      {z.neuplne.length > 0 && !z.nacitam && (
        <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 14 }}>
          {z.neuplne.map((t) => <div key={t} data-ton="klid"><span>Bez signálů z: {t}.</span></div>)}
        </div>
      )}

      <div className="ow-tabs ek-tabs" role="tablist" aria-label="Pohled">
        {POHLEDY.map((x) => <button key={x.id} type="button" role="tab" className="ow-tab" aria-selected={pohled === x.id} aria-pressed={pohled === x.id} onClick={() => nastavParametry(cesta, { pohled: x.id === "pozornost" ? null : x.id, oblast: null })}>{x.nazev} {prehled && <small>{prehled[x.id].length}</small>}</button>)}
      </div>
      {pohled !== "bez" && (
        <div className="ek-lista">
          <button type="button" className="ek-chip" aria-pressed={!oblast} onClick={() => nastavParametry(cesta, { oblast: null })}>Vše</button>
          {OBLASTI_ZDRAVI.filter((o) => poctyOblasti.get(o)).map((o) => <button key={o} type="button" className="ek-chip" aria-pressed={oblast === o} onClick={() => nastavParametry(cesta, { oblast: o })}>{NAZEV_OBLASTI_ZDRAVI[o]}<b>{poctyOblasti.get(o)}</b></button>)}
        </div>
      )}

      {!prehled ? <div className="ow-box"><div style={{ padding: 16 }}><Skelet sirka={320} /></div></div>
        : seznam.length === 0 ? <div className="ow-box"><Prazdno nadpis={pohled === "pozornost" ? "Nikdo teď nevyžaduje pozornost" : "Nic tu není"}>{pohled === "pozornost" ? "Žádný obchodní servis nemá signál pozor ani problém." : ""}</Prazdno></div>
        : (
          <div className="ow-rs-seznam">
            {seznam.slice(0, 150).map((x) => <KartaServisu key={x.servis.id} z={x} jenVarovne={pohled === "pozornost"} akceCrm={akceCrm} />)}
            {seznam.length > 150 && <p className="ow-dim">Zobrazeno 150 z {seznam.length}; zužte výběr oblastí.</p>}
          </div>
        )}

      <details className="ow-definice" style={{ marginTop: 14 }}>
        <summary>Pravidla signálů</summary>
        <ul>
          <li><b>Platby</b>: po splatnosti (problém), nahlášená k ověření, končící zkušební období, chybějící fakturační údaje – stejně jako Přehled a Servisy.</li>
          <li><b>Aktivita</b>: neobvyklý pokles = poslední 2 týdny pod polovinou průměru týdnů 3–14 zpět (obvykle 3+ zakázky týdně); přestal zakládat = 3 týdny bez zakázky (u platícího s obvykle 3+ týdně problém); méně pracovních dní = aktivní dny posledních 4 týdnů pod polovinou obvyklých.</li>
          <li><b>Využití funkcí</b>: funkce použitá aspoň 5× během 4+ týdnů a pak 30–180 dní nepoužitá (u zaplacené pozor, jinak info).</li>
          <li><b>Onboarding</b>: povinné kroky První kroky nehotové týden po založení. <b>Technika</b>: 5+ chyb za 24 h, 15+ za 7 dní, nevyřešená nahlášená chyba z Feedback Center. <b>Požadavky</b>: otevřené požadavky z CRM (až bude propojené).</li>
          <li>Interní, testovací a vypnuté servisy se nehodnotí.</li>
        </ul>
      </details>
    </>
  );
}

function KartaServisu({ z, jenVarovne, akceCrm }: { z: ZdraviServisu; jenVarovne: boolean; akceCrm?: (servis: SouhrnServisu, signaly: Signal[]) => ReactNode }) {
  const s = z.servis;
  const signaly = jenVarovne ? z.signaly.filter((g) => g.vaha !== "info") : z.signaly;
  const info = jenVarovne ? z.signaly.length - signaly.length : 0;
  return (
    <article className="ow-rs-servis" data-ton={z.stav}>
      <div className="ow-rs-servis-hlava">
        <a className="ow-rs-nazev" href={sestavHash({ sekce: "servisy", servis: s.id })}>{s.nazev}</a>
        <span className="ow-rs-meta">{NAZEV_OBCHODU[s.obchod]}{s.cenaMesicne ? ` · ${kc(s.cenaMesicne)}/měs.` : ""}{s.zakazky30 !== null ? ` · ${cislo(s.zakazky30)} zakázek za 30 dní` : ""}</span>
        <span className="ow-rs-akce">
          {akceCrm?.(s, z.signaly)}
          <a className="ow-btn" data-maly href={sestavHash({ sekce: "servisy", servis: s.id, zalozka: "analytika" })}>Analytika</a>
        </span>
      </div>
      {signaly.length === 0 ? <div className="ow-rs-omezeni">Bez signálu.</div> : signaly.map((g) => (
        <div key={g.id} className="ow-rs-signal">
          <span className="ow-rs-vaha" data-vaha={g.vaha}>{VAHA[g.vaha]}</span>
          <span><b>{g.nazev}</b><p>{g.duvod}</p><small>Pravidlo: {g.pravidlo}</small></span>
          {g.akce ? <a className="ow-btn" data-maly href={g.akce.href}>{g.akce.text}</a> : <span />}
        </div>
      ))}
      {(z.omezeni || info > 0) && <div className="ow-rs-omezeni">{z.omezeni}{z.omezeni && info > 0 ? " · " : ""}{info > 0 ? `+ ${info} informativní ${info === 1 ? "signál" : info < 5 ? "signály" : "signálů"}` : ""}</div>}
    </article>
  );
}
