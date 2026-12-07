/**
 * Obchodní příležitosti: ruční (s očekávaným navýšením MRR, které se NIKDY nepočítá
 * do MRR) a objektivní signály z existujících dat Owneru (limity členů a poboček,
 * SMS, růst zakázek, požadavky zákazníka). Signál bez datového zdroje se nevytváří.
 *
 * API: <PrilezitostiServisu serviceId=… souhrn=… data=… sms=… />  (do profilu servisu)
 *      <PrilezitostiPrehled souhrny=… data=… />                 (Obchod › Příležitosti)
 */
import { useMemo, useState } from "react";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { kc } from "../format";
import { sestavHash } from "../smerovani";
import { Prazdno, Skelet, Stav } from "../ui";
import {
  NAZEV_STAVU_PRILEZITOSTI, NAZEV_TYPU_PRILEZITOSTI, STAVY_PRILEZITOSTI, TON_PRILEZITOSTI, TYPY_PRILEZITOSTI, denPraha, jeOtevrenaPrilezitost, posunDen,
  potencialPrilezitosti, signalyPrilezitosti, type Prilezitost, type SignalPrilezitosti, type StavPrilezitosti, type TypPrilezitosti,
} from "./model";
import { ulozPrilezitost, useCrm, type Vysledek } from "./data";
import { vstupSignalu } from "./signaly";
import { Dialog, Pole, StavCrm, VysledekZapisu } from "./prvky";
import { datumCz, nebo, useKlic } from "./pomocne";

export function PrilezitostiServisu({ serviceId, souhrn, data, sms }: { serviceId: string; souhrn?: SouhrnServisu | null; data?: AdminData | null; sms?: { segmenty: number; limit: number | null } | null }) {
  const crm = useCrm();
  const moje = crm.prilezitosti.filter((p) => p.serviceId === serviceId);
  const signaly = useMemo(() => (crm.nacteno && souhrn && data?.nacteno ? signalyPrilezitosti(vstupSignalu(souhrn, data, crm, sms)) : []), [souhrn, data, crm, sms]);
  const [form, setForm] = useState<{ p?: Prilezitost; signal?: SignalPrilezitosti } | null>(null);
  const [uzavrene, setUzavrene] = useState(false);
  const otevrene = moje.filter((p) => jeOtevrenaPrilezitost(p.stav));
  const ostatni = moje.filter((p) => !jeOtevrenaPrilezitost(p.stav));
  const pot = potencialPrilezitosti(moje);
  return (
    <section className="ow-box crm-sekce" aria-label="Obchodní příležitosti">
      <div className="ow-box-hlava">Příležitosti <span>{pot.mrr ? `+${kc(pot.mrr)}/měs. potenciál` : ""}</span><button type="button" className="ow-btn" data-maly onClick={() => setForm({})} disabled={crm.nenasazeno}>Nová</button></div>
      {!crm.nacteno ? <div className="ow-row"><Skelet sirka={200} /></div> : <>
        {signaly.filter((g) => !g.zalozena).map((g) => <RadekSignalu key={g.kod} g={g} onZalozit={() => setForm({ signal: g })} bezServisu />)}
        {otevrene.map((p) => <RadekPrilezitosti key={p.id} p={p} onUprav={() => setForm({ p })} />)}
        {otevrene.length === 0 && signaly.every((g) => g.zalozena) && <Prazdno nadpis="Žádná otevřená příležitost">Signály se počítají z limitů tarifu, růstu zakázek a požadavků zákazníka.</Prazdno>}
        {ostatni.length > 0 && <button type="button" className="ow-btn ow-vic" onClick={() => setUzavrene((x) => !x)}>{uzavrene ? "Skrýt uzavřené" : `Uzavřené a odložené (${ostatni.length})`}</button>}
        {uzavrene && ostatni.map((p) => <RadekPrilezitosti key={p.id} p={p} onUprav={() => setForm({ p })} />)}
      </>}
      {form && <FormularPrilezitosti p={form.p} signal={form.signal} serviceId={serviceId} onZavrit={() => setForm(null)} />}
    </section>
  );
}

function RadekSignalu({ g, onZalozit, bezServisu }: { g: SignalPrilezitosti; onZalozit: () => void; bezServisu?: boolean }) {
  return (
    <div className="ow-row crm-signal">
      <span className="ow-row-text" data-zalom>
        <b>{bezServisu ? g.nazev : <><a className="crm-odkaz-tucny" href={sestavHash({ sekce: "servisy", servis: g.serviceId })}>{g.servis}</a> · {g.nazev}</>}</b>
        <small>{g.duvod} <span className="ow-dim" title={g.pravidlo}>· signál z dat</span></small>
      </span>
      <span className="ow-stitek">{NAZEV_TYPU_PRILEZITOSTI[g.typ]}</span>
      {g.zalozena ? <span className="ow-dim">založeno</span> : <button type="button" className="ow-btn" data-maly onClick={onZalozit}>Založit</button>}
    </div>
  );
}

function RadekPrilezitosti({ p, onUprav, servis }: { p: Prilezitost; onUprav: () => void; servis?: { nazev: string; href: string } | null }) {
  const dnes = denPraha(new Date());
  const pozde = jeOtevrenaPrilezitost(p.stav) && !!p.termin && p.termin < dnes;
  return (
    <div className="ow-row crm-prilezitost" role="button" tabIndex={0} onClick={onUprav} onKeyDown={(e) => { if (e.key === "Enter") onUprav(); }}>
      <span className="ow-row-text" data-zalom>
        <b>{servis && <><a className="crm-odkaz-tucny" href={servis.href} onClick={(e) => e.stopPropagation()}>{servis.nazev}</a> · </>}{p.nazev}</b>
        <small>
          {NAZEV_TYPU_PRILEZITOSTI[p.typ]}
          {p.termin && <> · <span data-ton={pozde ? "problem" : undefined}>{pozde ? "po termínu " : ""}{datumCz(p.termin)}</span></>}
          {p.signal && " · ze signálu"}
          {p.duvod && ` · ${p.duvod}`}
        </small>
      </span>
      {p.mrrNavyseni !== null && <span className="ow-num crm-mrr" title="Očekávané navýšení – nepočítá se do MRR">+{kc(p.mrrNavyseni)}</span>}
      <Stav ton={TON_PRILEZITOSTI[p.stav]}>{NAZEV_STAVU_PRILEZITOSTI[p.stav]}</Stav>
    </div>
  );
}

export function FormularPrilezitosti({ p, signal, serviceId, zajemceId, onZavrit, servisy }: { p?: Prilezitost; signal?: SignalPrilezitosti; serviceId?: string | null; zajemceId?: string | null; onZavrit: () => void; servisy?: readonly { id: string; nazev: string }[] }) {
  const [f, setF] = useState({
    nazev: p?.nazev ?? signal?.nazev ?? "", typ: (p?.typ ?? signal?.typ ?? "tarif") as TypPrilezitosti, mrr: p?.mrrNavyseni === null || p?.mrrNavyseni === undefined ? "" : String(p.mrrNavyseni),
    stav: (p?.stav ?? "otevrena") as StavPrilezitosti, termin: p?.termin ?? posunDen(denPraha(new Date()), 14), poznamka: p?.poznamka ?? (signal ? signal.duvod : ""), duvod: p?.duvod ?? "",
    servis: p?.serviceId ?? signal?.serviceId ?? serviceId ?? "",
  });
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const set = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x }));
  const mrr = f.mrr.trim() ? Number(f.mrr.replace(",", ".").replace(/\s/g, "")) : null;
  const chybaMrr = mrr !== null && (!Number.isFinite(mrr) || mrr < 0);
  const vyberServisu = !p && !signal && !serviceId && !zajemceId && !!servisy;
  const uloz = async () => {
    const r = await ulozPrilezitost(p?.id ?? null, {
      nazev: f.nazev.trim(), typ: f.typ, mrr_navyseni: mrr, stav: f.stav, termin: nebo(f.termin), poznamka: nebo(f.poznamka), duvod: f.stav === "prohrana" || f.stav === "odlozena" ? nebo(f.duvod) : null,
      ...(p ? {} : { service_id: f.servis || null, zajemce_id: f.servis ? null : zajemceId ?? null, signal: signal?.kod ?? null }),
    }, p?.verze ?? null, klic);
    setV(r);
    if (r.ok) { novyKlic(); onZavrit(); }
  };
  return (
    <Dialog nadpis={p ? "Příležitost" : "Nová příležitost"} popis="Očekávané navýšení je odhad – nikdy se nezapočítává do MRR ani nemění tarif." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!f.nazev.trim() || chybaMrr || (vyberServisu && !f.servis) || (f.stav === "prohrana" && !f.duvod.trim())} onClick={() => void uloz()}>{p ? "Uložit" : "Založit"}</button></>}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void uloz(); }}>
        {vyberServisu && <Pole nazev="Servis *" siroke><select className="ow-input" value={f.servis} onChange={(e) => set({ servis: e.target.value })}><option value="">Vyberte servis…</option>{servisy!.map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}</select></Pole>}
        <Pole nazev="Název *" siroke><input className="ow-input" autoFocus maxLength={200} value={f.nazev} onChange={(e) => set({ nazev: e.target.value })} placeholder="např. Přechod na vyšší tarif" /></Pole>
        <Pole nazev="Typ"><select className="ow-input" value={f.typ} onChange={(e) => set({ typ: e.target.value as TypPrilezitosti })}>{TYPY_PRILEZITOSTI.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></Pole>
        <Pole nazev="Navýšení MRR (Kč/měs.)" napoveda="Odhad, mimo MRR."><input className="ow-input" inputMode="decimal" value={f.mrr} onChange={(e) => set({ mrr: e.target.value })} aria-invalid={chybaMrr} /></Pole>
        <Pole nazev="Stav"><select className="ow-input" value={f.stav} onChange={(e) => set({ stav: e.target.value as StavPrilezitosti })}>{STAVY_PRILEZITOSTI.map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}</select></Pole>
        <Pole nazev="Termín"><input className="ow-input" type="date" value={f.termin} onChange={(e) => set({ termin: e.target.value })} /></Pole>
        {(f.stav === "prohrana" || f.stav === "odlozena") && <Pole nazev={f.stav === "prohrana" ? "Důvod *" : "Důvod"} siroke><input className="ow-input" maxLength={1000} value={f.duvod} onChange={(e) => set({ duvod: e.target.value })} /></Pole>}
        <Pole nazev="Poznámka" siroke><textarea className="ow-input crm-textarea" maxLength={4000} value={f.poznamka} onChange={(e) => set({ poznamka: e.target.value })} /></Pole>
      </form>
      {signal && <p className="crm-napoveda">Signál: {signal.pravidlo}</p>}
      {f.stav === "vyhrana" && <p className="ow-hlaska" data-ton="pozor">Výhra příležitosti nic nenastavuje – tarif a nároky upravte zvlášť v záložce Moduly.</p>}
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}

/** Obchod › Příležitosti: signály napříč servisy a seznam ručních příležitostí. */
export function PrilezitostiPrehled({ souhrny, data }: { souhrny: SouhrnServisu[]; data: AdminData }) {
  const crm = useCrm();
  const [form, setForm] = useState<{ p?: Prilezitost; signal?: SignalPrilezitosti } | null>(null);
  const [filtr, setFiltr] = useState<"otevrene" | "vse">("otevrene");
  const nazvy = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);
  const zajemci = useMemo(() => new Map(crm.zajemci.map((z) => [z.id, z.nazev])), [crm.zajemci]);
  const signaly = useMemo(() => (crm.nacteno && data.nacteno ? souhrny.flatMap((s) => signalyPrilezitosti(vstupSignalu(s, data, crm))) : []), [souhrny, data, crm]);
  const nove = signaly.filter((g) => !g.zalozena);
  const seznam = crm.prilezitosti.filter((p) => filtr === "vse" || jeOtevrenaPrilezitost(p.stav));
  const pot = potencialPrilezitosti(crm.prilezitosti);
  const servisy = useMemo(() => souhrny.map((s) => ({ id: s.id, nazev: s.nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")), [souhrny]);
  return (
    <>
      <div className="ow-head">
        <div><h1>Příležitosti</h1><p className="ow-dim" style={{ margin: "2px 0 0" }}>Možnosti rozšíření u stávajících zákazníků. Očekávané navýšení je odhad a do MRR se nepočítá.</p></div>
        <div className="ow-head-akce"><button type="button" className="ow-btn" data-hlavni onClick={() => setForm({})} disabled={crm.nenasazeno}>Nová příležitost</button></div>
      </div>
      <StavCrm nenasazeno={crm.nenasazeno} chyba={crm.chyba} obnov={() => void crm.obnov()} />
      <div className="crm-souhrn">
        <div><span>Otevřené příležitosti</span><b className="ow-num">{crm.nacteno ? pot.pocet : <Skelet sirka={30} />}</b></div>
        <div title="Součet očekávaného navýšení otevřených příležitostí. Nikdy se nezapočítává do MRR."><span>Potenciál</span><b className="ow-num">{crm.nacteno ? `+${kc(pot.mrr)}/měs.` : <Skelet sirka={80} />}</b><small>{pot.bezCastky ? `${pot.bezCastky} bez částky · ` : ""}odhad, není MRR</small></div>
        <div><span>Nové signály z dat</span><b className="ow-num">{crm.nacteno && data.nacteno ? nove.length : <Skelet sirka={30} />}</b></div>
      </div>

      <section className="ow-box crm-sekce" aria-label="Signály">
        <div className="ow-box-hlava">Signály z dat <span>{nove.length || ""}</span></div>
        {!crm.nacteno || !data.nacteno ? <div className="ow-row"><Skelet sirka={240} /></div>
          : nove.length === 0 ? <Prazdno nadpis="Žádný nový signál">Signál vzniká z limitů tarifu (členové, pobočky), růstu zakázek a požadavků zákazníka v poznámkách. Spotřeba SMS a nedokončené funkce jsou jen v profilu servisu.</Prazdno>
          : nove.slice(0, 50).map((g) => <RadekSignalu key={`${g.serviceId}:${g.kod}`} g={g} onZalozit={() => setForm({ signal: g })} />)}
      </section>

      <section className="ow-box crm-sekce" aria-label="Příležitosti">
        <div className="ow-box-hlava">Příležitosti
          <span className="ow-segment" data-maly role="group" aria-label="Filtr" style={{ marginLeft: "auto" }}>
            <button type="button" aria-pressed={filtr === "otevrene"} onClick={() => setFiltr("otevrene")}>Otevřené</button>
            <button type="button" aria-pressed={filtr === "vse"} onClick={() => setFiltr("vse")}>Všechny</button>
          </span>
        </div>
        {!crm.nacteno ? <div className="ow-row"><Skelet sirka={240} /></div>
          : seznam.length === 0 ? <Prazdno nadpis={filtr === "otevrene" ? "Žádná otevřená příležitost" : "Zatím žádná příležitost"} />
          : seznam.map((p) => <RadekPrilezitosti key={p.id} p={p} onUprav={() => setForm({ p })}
            servis={p.serviceId ? { nazev: nazvy.get(p.serviceId) ?? "servis", href: sestavHash({ sekce: "servisy", servis: p.serviceId }) } : p.zajemceId ? { nazev: zajemci.get(p.zajemceId) ?? "zájemce", href: sestavHash({ sekce: "obchod", cast: "zajemci", parametry: { z: p.zajemceId, faze: "vse" } }) } : null} />)}
      </section>
      {form && <FormularPrilezitosti p={form.p} signal={form.signal} servisy={servisy} onZavrit={() => setForm(null)} />}
    </>
  );
}
