/**
 * Interní poznámky (poznámka, telefonát, schůzka, požadavek, technický problém, nabídka)
 * a úkoly k servisu nebo zájemci. Rychlé přidání, autor a čas, připnutí.
 * Jen interní evidence – nic se nikomu neposílá.
 *
 * API: <PoznamkyUkoly serviceId=… /> nebo <PoznamkyUkoly zajemceId=… />; s oběma
 * (servis propojený se zájemcem) ukáže poznámky obou, nové ukládá k servisu.
 */
import { useEffect, useMemo, useState } from "react";
import { Nabidka, Prazdno, Skelet, TRI_TECKY } from "../ui";
import { predCasem } from "../format";
import { archivujPoznamku, nactiPoznamky, ulozPoznamku, ulozUkol, useCrm, useVerzeCrm, type Vysledek } from "./data";
import { NAZEV_PRIORITY, NAZEV_TYPU_POZNAMKY, PRIORITY, TYPY_POZNAMEK, denPraha, jeHotovy, rozdelUkoly, type Poznamka, type Priorita, type TypPoznamky, type UkolCrm } from "./model";
import { Dialog, Pole, VysledekZapisu } from "./prvky";
import { datumCz, nebo, useKlic } from "./pomocne";

export function PoznamkyUkoly({ serviceId, zajemceId, kompaktni }: { serviceId?: string | null; zajemceId?: string | null; kompaktni?: boolean }) {
  return (
    <div className={kompaktni ? "crm-sloupec-sekci" : "crm-dva"}>
      <Poznamky serviceId={serviceId ?? null} zajemceId={zajemceId ?? null} />
      <UkolyCile serviceId={serviceId ?? null} zajemceId={zajemceId ?? null} />
    </div>
  );
}

export function Poznamky({ serviceId, zajemceId }: { serviceId: string | null; zajemceId: string | null }) {
  const crm = useCrm();
  const nenasazeno = crm.nenasazeno;
  const verze = useVerzeCrm();
  const [poznamky, setPoznamky] = useState<Poznamka[] | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);
  const [typ, setTyp] = useState<TypPoznamky>("poznamka");
  const [text, setText] = useState("");
  const [pripnout, setPripnout] = useState(false);
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const [odesilam, setOdesilam] = useState(false);
  const [uprava, setUprava] = useState<Poznamka | null>(null);
  const [vse, setVse] = useState(false);

  useEffect(() => {
    let zije = true;
    if (crm.nenasazeno) return;
    nactiPoznamky({ serviceId, zajemceId }).then((p) => { if (zije) { setPoznamky(p); setChyba(null); } }, (e: unknown) => { if (zije) setChyba(e instanceof Error ? e.message : String(e)); });
    return () => { zije = false; };
  }, [serviceId, zajemceId, verze, crm.nenasazeno]);

  const serazene = useMemo(() => [...(nenasazeno ? [] : poznamky ?? [])].sort((a, b) => Number(b.pripnuto) - Number(a.pripnuto) || b.createdAt.localeCompare(a.createdAt)), [poznamky, nenasazeno]);
  const pridat = async () => {
    if (!text.trim() || odesilam) return;
    setOdesilam(true);
    const r = await ulozPoznamku(null, { ...(serviceId ? { service_id: serviceId } : { zajemce_id: zajemceId }), typ, text: text.trim(), pripnuto: pripnout }, klic);
    setOdesilam(false);
    setV(r.ok ? null : r);
    if (r.ok) { setText(""); setPripnout(false); novyKlic(); }
  };
  const [klicAkce, novyKlicAkce] = useKlic();
  const akce = async (f: () => Promise<Vysledek>) => { const r = await f(); novyKlicAkce(); setV(r.ok ? null : r); };

  return (
    <section className="ow-box crm-sekce" aria-label="Poznámky">
      <div className="ow-box-hlava">Poznámky <span>{poznamky?.length || ""}</span></div>
      <form className="crm-pridat" onSubmit={(e) => { e.preventDefault(); void pridat(); }}>
        <div className="crm-typy" role="radiogroup" aria-label="Typ záznamu">
          {TYPY_POZNAMEK.map((t) => <button key={t.id} type="button" role="radio" aria-checked={typ === t.id} className="ow-chip" data-maly onClick={() => setTyp(t.id)}>{t.nazev}</button>)}
        </div>
        <textarea className="ow-input crm-textarea" value={text} maxLength={8000} onChange={(e) => setText(e.target.value)} placeholder={`${NAZEV_TYPU_POZNAMKY[typ]}… (⌘ Enter uloží)`} aria-label="Text poznámky" disabled={crm.nenasazeno}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void pridat(); } }} />
        <div className="crm-pridat-pata">
          <label className="crm-check"><input type="checkbox" checked={pripnout} onChange={(e) => setPripnout(e.target.checked)} /> Připnout</label>
          <button type="submit" className="ow-btn" data-hlavni disabled={!text.trim() || odesilam || crm.nenasazeno}>{odesilam ? "Ukládám…" : "Přidat"}</button>
        </div>
        <VysledekZapisu v={v} />
      </form>
      {chyba ? <p className="ow-hlaska" data-ton="problem" style={{ margin: 12 }}>{chyba}</p>
        : !poznamky && !crm.nenasazeno ? <div className="ow-row"><Skelet sirka={200} /></div>
        : serazene.length === 0 ? <Prazdno nadpis="Zatím žádná poznámka" />
        : (vse ? serazene : serazene.slice(0, 8)).map((p) => (
          <article key={p.id} className="crm-poznamka" data-pripnuto={p.pripnuto ? "" : undefined} data-typ={p.typ}>
            <header>
              <span className="ow-stitek">{NAZEV_TYPU_POZNAMKY[p.typ]}</span>
              {p.pripnuto && <span className="crm-pin" title="Připnuto">Připnuto</span>}
              {serviceId && zajemceId && p.zajemceId && <span className="ow-dim">ze zájemce</span>}
              <small title={new Date(p.createdAt).toLocaleString("cs-CZ")}>{p.autorEmail ?? "neznámý autor"} · {predCasem(p.createdAt)}{p.upravenoAt ? " · upraveno" : ""}</small>
              <Nabidka popis="Akce poznámky" tlacitko={TRI_TECKY}>
                <button type="button" className="ow-menu-polozka" onClick={() => void akce(() => ulozPoznamku(p.id, { pripnuto: !p.pripnuto }, klicAkce))}>{p.pripnuto ? "Odepnout" : "Připnout"}</button>
                <button type="button" className="ow-menu-polozka" onClick={() => setUprava(p)}>Upravit</button>
                <div className="ow-menu-oddel" />
                <button type="button" className="ow-menu-polozka" onClick={() => void akce(() => archivujPoznamku(p.id, klicAkce))}>Archivovat</button>
              </Nabidka>
            </header>
            <p>{p.text}</p>
          </article>
        ))}
      {serazene.length > 8 && <button type="button" className="ow-btn ow-vic" onClick={() => setVse((x) => !x)}>{vse ? "Méně" : `Zobrazit všech ${serazene.length}`}</button>}
      {uprava && <UpravaPoznamky p={uprava} onZavrit={() => setUprava(null)} />}
    </section>
  );
}

function UpravaPoznamky({ p, onZavrit }: { p: Poznamka; onZavrit: () => void }) {
  const [typ, setTyp] = useState<TypPoznamky>(p.typ);
  const [text, setText] = useState(p.text);
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  return (
    <Dialog nadpis="Upravit poznámku" onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!text.trim()} onClick={async () => { const r = await ulozPoznamku(p.id, { typ, text: text.trim() }, klic); setV(r); if (r.ok) onZavrit(); }}>Uložit</button></>}>
      <Pole nazev="Typ"><select className="ow-input" value={typ} onChange={(e) => setTyp(e.target.value as TypPoznamky)}>{TYPY_POZNAMEK.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></Pole>
      <Pole nazev="Text"><textarea className="ow-input crm-textarea" style={{ minHeight: 140 }} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} /></Pole>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}

/** Úkoly jednoho servisu nebo zájemce: otevřené s rychlým dokončením a přidání nového. */
export function UkolyCile({ serviceId, zajemceId }: { serviceId: string | null; zajemceId: string | null }) {
  const crm = useCrm();
  const dnes = denPraha(new Date());
  const moje = crm.ukoly.filter((u) => (serviceId && u.serviceId === serviceId) || (zajemceId && u.zajemceId === zajemceId));
  const sk = rozdelUkoly(moje, dnes);
  const otevrene = [...sk.po_splatnosti, ...sk.dnes, ...sk.nadchazejici];
  const [novy, setNovy] = useState(false);
  const [hotove, setHotove] = useState(false);
  return (
    <section className="ow-box crm-sekce" aria-label="Úkoly">
      <div className="ow-box-hlava">Úkoly <span>{otevrene.length ? `${otevrene.length} otevřených` : ""}</span><button type="button" className="ow-btn" data-maly onClick={() => setNovy(true)} disabled={crm.nenasazeno}>Nový úkol</button></div>
      {!crm.nacteno ? <div className="ow-row"><Skelet sirka={200} /></div>
        : otevrene.length === 0 ? <Prazdno nadpis="Žádný otevřený úkol" />
        : otevrene.map((u) => <RadekUkolu key={u.id} u={u} dnes={dnes} />)}
      {sk.dokoncene.length > 0 && <button type="button" className="ow-btn ow-vic" onClick={() => setHotove((x) => !x)}>{hotove ? "Skrýt dokončené" : `Dokončené (${sk.dokoncene.length})`}</button>}
      {hotove && sk.dokoncene.map((u) => <RadekUkolu key={u.id} u={u} dnes={dnes} />)}
      {novy && <FormularUkolu vychozi={{ serviceId, zajemceId }} onZavrit={() => setNovy(false)} />}
    </section>
  );
}

export function RadekUkolu({ u, dnes, vazba }: { u: UkolCrm; dnes: string; vazba?: { text: string; href: string } | null }) {
  const [klic, novyKlic] = useKlic();
  const [chyba, setChyba] = useState<string | null>(null);
  const [uprava, setUprava] = useState(false);
  const [ceka, setCeka] = useState(false);
  const hotovy = jeHotovy(u);
  const pozde = !hotovy && !!u.termin && u.termin < dnes;
  const prepni = async () => {
    if (ceka) return;
    setCeka(true);
    const r = await ulozUkol(u.id, { stav: hotovy ? "otevreny" : "hotovo" }, klic);
    setCeka(false); novyKlic();
    setChyba(r.ok ? null : r.zprava);
  };
  return (
    <div className="ow-row crm-ukol" data-hotovo={hotovy ? "" : undefined}>
      <input type="checkbox" className="crm-ukol-check" checked={u.stav === "hotovo"} disabled={ceka || u.stav === "zruseno"} onChange={() => void prepni()} aria-label={hotovy ? `Vrátit „${u.nazev}“ mezi otevřené` : `Dokončit „${u.nazev}“`} />
      <span className="ow-row-text" data-zalom>
        <b>{u.nazev}</b>
        <small>
          {u.termin ? <span data-ton={pozde ? "problem" : undefined}>{pozde ? "po termínu · " : u.termin === dnes ? "dnes · " : ""}{datumCz(u.termin)}</span> : "bez termínu"}
          {u.priorita !== "normalni" && ` · ${NAZEV_PRIORITY[u.priorita].toLowerCase()} priorita`}
          {u.stav === "rozpracovany" && " · rozpracováno"}{u.stav === "zruseno" && " · zrušeno"}
          {vazba && <> · <a className="ow-odkaz crm-odkaz" href={vazba.href} onClick={(e) => e.stopPropagation()}>{vazba.text}</a></>}
        </small>
        {chyba && <small style={{ color: "var(--ow-bad)" }}>{chyba}</small>}
      </span>
      <button type="button" className="ow-btn" data-maly data-tichy onClick={() => setUprava(true)}>Upravit</button>
      {uprava && <FormularUkolu u={u} onZavrit={() => setUprava(false)} />}
    </div>
  );
}

export function FormularUkolu({ u, vychozi, onZavrit, vazby }: { u?: UkolCrm; vychozi?: { serviceId?: string | null; zajemceId?: string | null }; onZavrit: () => void; vazby?: { servisy: { id: string; nazev: string }[] } }) {
  const crm = useCrm();
  const [nazev, setNazev] = useState(u?.nazev ?? "");
  const [popis, setPopis] = useState(u?.popis ?? "");
  const [termin, setTermin] = useState(u?.termin ?? denPraha(new Date()));
  const [priorita, setPriorita] = useState<Priorita>(u?.priorita ?? "normalni");
  const [stav, setStav] = useState(u?.stav ?? "otevreny");
  const [vazba, setVazba] = useState(u?.serviceId ? `s:${u.serviceId}` : u?.zajemceId ? `z:${u.zajemceId}` : vychozi?.serviceId ? `s:${vychozi.serviceId}` : vychozi?.zajemceId ? `z:${vychozi.zajemceId}` : "");
  const [klic, novyKlic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  // Z profilu servisu / zájemce je vazba pevná; z globálních Úkolů (⌘K „Nový úkol – servis“) jen předvyplněná.
  const pevnaVazba = !!vychozi && !u && !vazby;
  const uloz = async () => {
    const [druh, id] = vazba ? vazba.split(":") : [null, null];
    const r = await ulozUkol(u?.id ?? null, { nazev: nazev.trim(), popis: nebo(popis), termin: termin || null, priorita, ...(u ? { stav } : {}), service_id: druh === "s" ? id : null, zajemce_id: druh === "z" ? id : null }, klic);
    setV(r);
    if (r.ok) { novyKlic(); onZavrit(); }
  };
  return (
    <Dialog nadpis={u ? "Upravit úkol" : "Nový úkol"} popis="Interní připomínka v Owneru. Nikomu se nic neposílá." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!nazev.trim()} onClick={() => void uloz()}>{u ? "Uložit" : "Vytvořit úkol"}</button></>}>
      <form className="crm-form" onSubmit={(e) => { e.preventDefault(); void uloz(); }}>
        <Pole nazev="Úkol *" siroke><input className="ow-input" autoFocus maxLength={200} value={nazev} onChange={(e) => setNazev(e.target.value)} placeholder="např. Zavolat kvůli prodloužení" /></Pole>
        <Pole nazev="Termín"><input className="ow-input" type="date" value={termin ?? ""} onChange={(e) => setTermin(e.target.value)} /></Pole>
        <Pole nazev="Priorita"><select className="ow-input" value={priorita} onChange={(e) => setPriorita(e.target.value as Priorita)}>{PRIORITY.map((p) => <option key={p.id} value={p.id}>{p.nazev}</option>)}</select></Pole>
        {u && <Pole nazev="Stav"><select className="ow-input" value={stav} onChange={(e) => setStav(e.target.value as UkolCrm["stav"])}><option value="otevreny">Otevřený</option><option value="rozpracovany">Rozpracovaný</option><option value="hotovo">Hotovo</option><option value="zruseno">Zrušeno</option></select></Pole>}
        {!pevnaVazba && (
          <Pole nazev="Vazba" siroke>
            <select className="ow-input" value={vazba} onChange={(e) => setVazba(e.target.value)}>
              <option value="">Bez vazby (obecný úkol)</option>
              {crm.zajemci.length > 0 && <optgroup label="Zájemci">{crm.zajemci.map((z) => <option key={z.id} value={`z:${z.id}`}>{z.nazev}</option>)}</optgroup>}
              {(vazby?.servisy.length ?? 0) > 0 && <optgroup label="Servisy">{vazby!.servisy.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.nazev}</option>)}</optgroup>}
              {vazba.startsWith("s:") && !vazby?.servisy.some((s) => `s:${s.id}` === vazba) && <option value={vazba}>Servis {vazba.slice(2, 10)}</option>}
            </select>
          </Pole>
        )}
        <Pole nazev="Popis" siroke><textarea className="ow-input crm-textarea" maxLength={4000} value={popis} onChange={(e) => setPopis(e.target.value)} /></Pole>
      </form>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}
