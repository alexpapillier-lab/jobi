/**
 * Obchod › Úkoly: globální přehled interních úkolů – Po splatnosti, Dnes,
 * Nadcházející, Dokončené (posledních 90 dní). Úkoly po termínu a na dnešek jsou
 * zároveň v centru K vyřízení. Jen připomínky, nic se nikomu neposílá.
 */
import { useMemo, useState } from "react";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Prazdno, Skelet } from "../ui";
import { SKUPINY_UKOLU_CRM, denPraha, rozdelUkoly, type SkupinaUkoluCrm, type UkolCrm } from "./model";
import { useCrm } from "./data";
import { StavCrm } from "./prvky";
import { FormularUkolu, RadekUkolu } from "./PoznamkyUkoly";

export function UkolyPrehled({ cesta, souhrny }: { cesta: Cesta; souhrny: SouhrnServisu[] }) {
  const crm = useCrm();
  const p = cesta.parametry ?? {};
  const dnes = denPraha(new Date());
  const [novyStav, setNovy] = useState(false);
  const novy = novyStav || !!p.novy;
  const [hotove, setHotove] = useState(false);
  const sk = useMemo(() => rozdelUkoly(crm.ukoly, dnes), [crm.ukoly, dnes]);
  const nazvy = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);
  const zajemci = useMemo(() => new Map(crm.zajemci.map((z) => [z.id, z.nazev])), [crm.zajemci]);
  const servisy = useMemo(() => souhrny.map((s) => ({ id: s.id, nazev: s.nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")), [souhrny]);
  // Odkaz z K vyřízení nebo ⌘K (?ukol=…) otevře úkol k úpravě.
  const [upravaStav, setUprava] = useState<UkolCrm | null>(null);
  const uprava = upravaStav ?? (p.ukol ? crm.ukoly.find((u) => u.id === p.ukol) ?? null : null);
  const zavriUpravu = () => { setUprava(null); if (p.ukol) nastavParametry(cesta, { ukol: null }); };

  const vazba = (u: UkolCrm) => u.serviceId ? { text: nazvy.get(u.serviceId) ?? "servis", href: sestavHash({ sekce: "servisy", servis: u.serviceId }) }
    : u.zajemceId ? { text: zajemci.get(u.zajemceId) ?? "zájemce", href: sestavHash({ sekce: "obchod", cast: "zajemci", parametry: { z: u.zajemceId, faze: "vse" } }) } : null;

  const skupina = (id: SkupinaUkoluCrm, nazev: string) => {
    const seznam = sk[id];
    if (id === "dokoncene") return (
      <section key={id} className="ow-box crm-sekce" aria-label={nazev}>
        <button type="button" className="ow-box-hlava crm-rozbal" aria-expanded={hotove} onClick={() => setHotove((x) => !x)}>{nazev} <span>{seznam.length}</span><small className="ow-dim">{hotove ? "skrýt" : "zobrazit"}</small></button>
        {hotove && (seznam.length ? seznam.map((u) => <RadekUkolu key={u.id} u={u} dnes={dnes} vazba={vazba(u)} />) : <Prazdno nadpis="Za posledních 90 dní nic" />)}
      </section>
    );
    return (
      <section key={id} className="ow-box crm-sekce" aria-label={nazev} data-skupina={id}>
        <div className="ow-box-hlava">{nazev} <span data-ton={id === "po_splatnosti" && seznam.length ? "problem" : undefined}>{seznam.length || ""}</span></div>
        {seznam.length ? seznam.map((u) => <RadekUkolu key={u.id} u={u} dnes={dnes} vazba={vazba(u)} />) : <div className="crm-prazdny-radek">Nic</div>}
      </section>
    );
  };

  return (
    <>
      <div className="ow-head">
        <div><h1>Úkoly</h1><p className="ow-dim" style={{ margin: "2px 0 0" }}>Interní připomínky k servisům a zájemcům. Po termínu a na dnešek jsou i v K vyřízení.</p></div>
        <div className="ow-head-akce"><button type="button" className="ow-btn" data-hlavni onClick={() => setNovy(true)} disabled={crm.nenasazeno}>Nový úkol</button></div>
      </div>
      <StavCrm nenasazeno={crm.nenasazeno} chyba={crm.chyba} obnov={() => void crm.obnov()} />
      {!crm.nacteno ? <div className="ow-box"><div className="ow-row"><Skelet sirka={240} /></div></div>
        : crm.ukoly.length === 0 && !crm.nenasazeno ? <div className="ow-box"><Prazdno nadpis="Zatím žádný úkol">Úkol založíte tady, v profilu servisu nebo u zájemce.</Prazdno></div>
        : <div className="crm-ukoly">{SKUPINY_UKOLU_CRM.map((g) => skupina(g.id, g.nazev))}</div>}
      {novy && <FormularUkolu vazby={{ servisy }} vychozi={p.s && nazvy.has(p.s) ? { serviceId: p.s } : undefined} onZavrit={() => { setNovy(false); if (p.novy) nastavParametry(cesta, { novy: null, s: null }); }} />}
      {uprava && <FormularUkolu key={uprava.id} u={uprava} vazby={{ servisy }} onZavrit={zavriUpravu} />}
    </>
  );
}
