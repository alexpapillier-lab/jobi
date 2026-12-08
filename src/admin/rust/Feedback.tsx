/**
 * Analytika → Feedback Center (bod 23). Požadavky zákazníků (funkce, chyby,
 * UX, obchod, integrace, ceny) s původem: každý zdroj (servis nebo jméno,
 * kanál, datum) zůstává i po sloučení podobných požadavků. Počet nezávislých
 * zákazníků = různé servisy a jména přes celý strom sloučených. Zápisy jen
 * přes RPC rust_feedback_* (root, audit).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { cislo, datum } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import { Info } from "../ekonomika/prvky";
import {
  KANALY, PRIORITY, ROADMAPA, STAVY_FEEDBACKU, TYPY_FEEDBACKU, jeOtevreny, nezavisliZakaznici, roadmapa, seznamPozadavku, stromPozadavku, zkontrolujPozadavek,
  type Pozadavek, type Priorita, type Roadmapa, type StavFeedbacku, type TypFeedbacku, type ZdrojFeedbacku,
} from "./model";
import { nactiFeedback, novyKlic, pridejZdroj, rozdelit, sloucit, ulozPozadavek, useNacteni, zrusZdroj, type FeedbackData } from "./data";
import { StavDat } from "./prvky";

const NAZEV_TYPU = Object.fromEntries(TYPY_FEEDBACKU.map((t) => [t.id, t.nazev])) as Record<TypFeedbacku, string>;
const NAZEV_PRIORITY = Object.fromEntries(PRIORITY.map((t) => [t.id, t.nazev])) as Record<Priorita, string>;
const NAZEV_STAVU = Object.fromEntries(STAVY_FEEDBACKU.map((t) => [t.id, t.nazev])) as Record<StavFeedbacku, string>;
const NAZEV_KANALU = Object.fromEntries(KANALY.map((t) => [t.id, t.nazev])) as Record<string, string>;
const TON_PRIORITY = { kriticka: "problem", vysoka: "pozor", stredni: "klid", nizka: "klid" } as const;
const dnesIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function Feedback({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const p = cesta.parametry ?? {};
  const pohled = p.pohled === "roadmapa" ? "roadmapa" : "seznam";
  const typ = TYPY_FEEDBACKU.some((t) => t.id === p.typ) ? (p.typ as TypFeedbacku) : null;
  const vse = p.vse === "1";
  const otevreny = p.p ?? null;
  const fb = useNacteni<FeedbackData>(data.nacteno ? "rust:feedback-center" : null, () => nactiFeedback());
  const nazvy = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);
  const seznam = useMemo(() => (fb.data ? seznamPozadavku(fb.data.pozadavky, fb.data.zdroje) : null), [fb.data]);
  const filtrovane = useMemo(() => (seznam ?? []).filter((x) => (!typ || x.typ === typ) && (vse || jeOtevreny(x))), [seznam, typ, vse]);
  const rm = useMemo(() => (fb.data ? roadmapa(fb.data.pozadavky, fb.data.zdroje) : null), [fb.data]);
  const otevrit = (id: string | null) => nastavParametry(cesta, { p: id });
  const pocetOtevrenych = (seznam ?? []).filter(jeOtevreny).length;
  const kritickych = (seznam ?? []).filter((x) => jeOtevreny(x) && x.priorita === "kriticka").length;

  return (
    <>
      <div className="ek-hlava">
        <div>
          <h1>Feedback Center
            <Info nadpis="Jak Feedback Center funguje">
              <p>Každý požadavek má zdroje – kdo ho chtěl (servis nebo jméno zájemce), kudy a kdy. Podobné požadavky se slučují do jednoho hlavního; zdroje i původní záznam zůstávají a sloučení jde vrátit.</p>
              <p>Počet nezávislých zákazníků = různé servisy a různá jména napříč hlavním požadavkem a všemi sloučenými (zrušené zdroje se nepočítají).</p>
              <p>Otevřené chyby od servisů se ukazují i ve Zdraví zákazníků.</p>
            </Info>
          </h1>
          <p>Požadavky a chyby od zákazníků, kolik zákazníků je chce a co s nimi děláme.</p>
        </div>
        <div className="ek-hlava-akce">
          <button type="button" className="ow-btn" onClick={fb.obnov} disabled={fb.nacitam}>{fb.nacitam ? "Načítám…" : "Obnovit"}</button>
          <button type="button" className="ow-btn" data-hlavni onClick={() => otevrit("novy")} disabled={!fb.data}>Nový požadavek</button>
        </div>
      </div>

      <div className="ow-tabs ek-tabs" role="tablist" aria-label="Pohled">
        <button type="button" role="tab" className="ow-tab" aria-selected={pohled === "seznam"} aria-pressed={pohled === "seznam"} onClick={() => nastavParametry(cesta, { pohled: null })}>Požadavky {seznam && <small>{pocetOtevrenych}</small>}</button>
        <button type="button" role="tab" className="ow-tab" aria-selected={pohled === "roadmapa"} aria-pressed={pohled === "roadmapa"} onClick={() => nastavParametry(cesta, { pohled: "roadmapa" })}>Roadmapa</button>
      </div>

      {fb.chyba ? <div className="ow-box"><StavDat n={fb} co="Feedback Center" /></div>
        : !seznam || !rm ? <div className="ow-box"><div style={{ padding: 16 }}><Skelet sirka={320} /></div></div>
        : pohled === "roadmapa" ? (
          <div className="ow-rs-roadmapa">
            {([...ROADMAPA.map((r) => ({ id: r.id as Roadmapa | "hotovo", nazev: r.nazev })), { id: "hotovo" as const, nazev: "Hotovo" }]).map((sl) => (
              <section key={sl.id} className="ow-rs-sloupec">
                <h3>{sl.nazev}<span className="ow-dim">{rm[sl.id].length}</span></h3>
                {rm[sl.id].length === 0 ? <div className="ow-rs-omezeni" style={{ borderTop: 0 }}>Nic.</div> : rm[sl.id].map((x) => (
                  <button key={x.id} type="button" className="ow-rs-polozka" onClick={() => otevrit(x.id)}>
                    {x.nazev}<small>{NAZEV_TYPU[x.typ]} · {NAZEV_PRIORITY[x.priorita]} · {x.zakazniku} {x.zakazniku === 1 ? "zákazník" : x.zakazniku < 5 && x.zakazniku > 0 ? "zákazníci" : "zákazníků"}{x.githubUrl ? " · GitHub" : ""}</small>
                  </button>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <>
            <div className="ek-lista">
              <button type="button" className="ek-chip" aria-pressed={!typ} onClick={() => nastavParametry(cesta, { typ: null })}>Vše</button>
              {TYPY_FEEDBACKU.map((t) => {
                const n = seznam.filter((x) => x.typ === t.id && (vse || jeOtevreny(x))).length;
                return <button key={t.id} type="button" className="ek-chip" aria-pressed={typ === t.id} onClick={() => nastavParametry(cesta, { typ: t.id })}>{t.nazev}{n > 0 && <b>{n}</b>}</button>;
              })}
              <label className="ow-dim" style={{ display: "inline-flex", gap: 6, alignItems: "center", marginLeft: "auto" }}><input type="checkbox" checked={vse} onChange={(e) => nastavParametry(cesta, { vse: e.target.checked ? "1" : null })} />i hotové a zamítnuté</label>
            </div>
            {kritickych > 0 && <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 12 }}><div data-ton="problem"><span>{kritickych} {kritickych === 1 ? "otevřený kritický požadavek" : "otevřené kritické požadavky"}.</span></div></div>}
            <section className="ow-box">
              {filtrovane.length === 0 ? <Prazdno nadpis={seznam.length ? "V tomhle výběru nic není" : "Zatím žádný požadavek"}>{seznam.length ? "" : "Zapište první požadavek tlačítkem Nový požadavek – stačí název, typ a kdo ho chtěl."}</Prazdno>
                : filtrovane.map((x) => (
                  <button key={x.id} type="button" className="ow-row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderTop: "1px solid var(--ow-line-soft)", font: "inherit", color: "inherit", cursor: "pointer" }} onClick={() => otevrit(x.id)}>
                    <span className="ow-row-text"><b>{x.nazev}</b><small>{NAZEV_TYPU[x.typ]} · přijato {datum(x.prijato)}{x.sloucenych ? ` · sloučeno ${x.sloucenych}` : ""}{x.roadmapa ? ` · roadmapa: ${ROADMAPA.find((r) => r.id === x.roadmapa)!.nazev}` : ""}{x.githubUrl ? " · GitHub" : ""}</small></span>
                    <span className="ow-num" title="Nezávislí zákazníci" style={{ minWidth: 70, textAlign: "right" }}>{cislo(x.zakazniku)} <span className="ow-dim">zák.</span></span>
                    <span style={{ minWidth: 92 }}><Stav ton={TON_PRIORITY[x.priorita]}>{NAZEV_PRIORITY[x.priorita]}</Stav></span>
                    <span className="ow-dim" style={{ minWidth: 96 }}>{NAZEV_STAVU[x.stav]}</span>
                  </button>
                ))}
            </section>
          </>
        )}

      {otevreny && fb.data && <DetailPozadavku key={`${otevreny}:${fb.data.pozadavky.some((x) => x.id === otevreny) ? "ok" : "chybi"}`} id={otevreny === "novy" ? null : otevreny} fb={fb.data} souhrny={souhrny} nazvy={nazvy} dnes={data.nacteno ?? new Date()} zavri={() => otevrit(null)} hotovo={fb.obnov} otevri={otevrit} />}
    </>
  );
}

function DetailPozadavku({ id, fb, souhrny, nazvy, dnes, zavri, hotovo, otevri }: {
  id: string | null; fb: FeedbackData; souhrny: SouhrnServisu[]; nazvy: Map<string, string>; dnes: Date; zavri: () => void; hotovo: () => void; otevri: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const puvodni = id ? fb.pozadavky.find((x) => x.id === id) ?? null : null;
  const [f, setF] = useState(() => ({
    typ: (puvodni?.typ ?? "funkce") as TypFeedbacku, nazev: puvodni?.nazev ?? "", popis: puvodni?.popis ?? "", priorita: (puvodni?.priorita ?? "stredni") as Priorita,
    stav: (puvodni?.stav ?? "novy") as StavFeedbacku, prijato: puvodni?.prijato ?? dnesIso(dnes), poznamka: puvodni?.poznamka ?? "", githubUrl: puvodni?.githubUrl ?? "", roadmapa: (puvodni?.roadmapa ?? "") as Roadmapa | "",
  }));
  const [klic] = useState(() => novyKlic());
  const [zdroj, setZdroj] = useState({ serviceId: "", zakaznik: "", kanal: "email", prijato: dnesIso(dnes), poznamka: "" });
  const [klicZdroje, setKlicZdroje] = useState(() => novyKlic());
  const [sloucitDo, setSloucitDo] = useState({ id: "", duvod: "" });
  const [rusim, setRusim] = useState<{ id: string; duvod: string } | null>(null);
  const [odesilam, setOdesilam] = useState(false);
  const zamek = useRef(false);
  const [zprava, setZprava] = useState<{ ok: boolean; text: string } | null>(null);

  if (id && !puvodni) {
    return (
      <dialog ref={ref} className="ow-dialog" onClose={zavri}>
        <div className="ow-dialog-hlava"><h2>Požadavek nenalezen</h2><button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} aria-label="Zavřít">✕</button></div>
        <div className="ow-dialog-telo"><p className="ow-hlaska">Odkaz vede na požadavek, který tu není (nebo se ještě nenačetl).</p></div>
      </dialog>
    );
  }
  const strom = id ? stromPozadavku(id, fb.pozadavky) : [];
  const zakaznici = id ? nezavisliZakaznici(id, fb.pozadavky, fb.zdroje) : null;
  const zdrojeStromu: (ZdrojFeedbacku & { puvod: Pozadavek | undefined })[] = id ? fb.zdroje.filter((z) => strom.some((s) => s.id === z.pozadavekId)).map((z) => ({ ...z, puvod: strom.find((s) => s.id === z.pozadavekId) })) : [];
  const sloucene = strom.filter((s) => s.id !== id && s.sloucenDo === id);
  const cile = fb.pozadavky.filter((x) => x.id !== id && !x.sloucenDo && !strom.some((s) => s.id === x.id));
  const chyba = zkontrolujPozadavek({ nazev: f.nazev, githubUrl: f.githubUrl.trim() || null, popis: f.popis });

  const proved = async (akce: () => Promise<{ ok: true; id?: string } | { ok: false; zprava: string }>, uspech: string, poUspechu?: (id?: string) => void) => {
    if (zamek.current) return;
    zamek.current = true; setOdesilam(true);
    const r = await akce();
    zamek.current = false; setOdesilam(false);
    setZprava(r.ok ? { ok: true, text: uspech } : { ok: false, text: r.zprava });
    if (r.ok) { hotovo(); poUspechu?.(r.id); }
  };
  const ulozit = () => proved(() => ulozPozadavek(id, {
    typ: f.typ, nazev: f.nazev.trim(), popis: f.popis.trim(), priorita: f.priorita, stav: f.stav, prijato: f.prijato, poznamka: f.poznamka.trim(), github_url: f.githubUrl.trim(), roadmapa: f.roadmapa,
  }, id ? null : klic), id ? "Uloženo." : "Požadavek založen – teď přidejte, kdo ho chtěl.", (noveId) => { if (!id && noveId) otevri(noveId); });
  const zdrojOk = (zdroj.serviceId || zdroj.zakaznik.trim()) && zdroj.prijato && zdroj.prijato <= dnesIso(dnes);

  return (
    <dialog ref={ref} className="ow-dialog" data-siroky aria-labelledby="fb-nadpis" onClose={zavri} onCancel={(e) => { if (odesilam) e.preventDefault(); }}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava">
          <h2 id="fb-nadpis">{id ? puvodni!.nazev : "Nový požadavek"}</h2>
          {puvodni?.sloucenDo && <Stav ton="klid">sloučený</Stav>}
          <button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} disabled={odesilam} aria-label="Zavřít" style={{ marginLeft: "auto" }}>✕</button>
        </div>
        <form className="ow-dialog-telo ow-rs-form" onSubmit={(e) => { e.preventDefault(); if (!chyba) void ulozit(); }}>
          {puvodni?.sloucenDo && (
            <p className="ow-hlaska">Sloučeno do <button type="button" className="ow-btn" data-tichy data-maly onClick={() => otevri(puvodni.sloucenDo!)}>{fb.pozadavky.find((x) => x.id === puvodni.sloucenDo)?.nazev ?? "hlavního požadavku"}</button>{puvodni.sloucenDuvod ? ` – ${puvodni.sloucenDuvod}` : ""}.
              <button type="button" className="ow-btn" data-maly style={{ marginLeft: 8 }} disabled={odesilam} onClick={() => void proved(() => rozdelit(puvodni.id), "Sloučení zrušeno – požadavek je zase samostatný.")}>Zrušit sloučení</button>
            </p>
          )}
          <div className="ek-form-mriz">
            <label className="ek-pole s6"><span>Název</span><input className="ow-input" value={f.nazev} maxLength={200} onChange={(e) => setF({ ...f, nazev: e.target.value })} autoFocus={!id} placeholder="např. Tisk štítků na Zebra tiskárnu" /></label>
            <label className="ek-pole s2"><span>Typ</span><select className="ow-input" value={f.typ} onChange={(e) => setF({ ...f, typ: e.target.value as TypFeedbacku })}>{TYPY_FEEDBACKU.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></label>
            <label className="ek-pole s2"><span>Priorita</span><select className="ow-input" value={f.priorita} onChange={(e) => setF({ ...f, priorita: e.target.value as Priorita })}>{PRIORITY.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></label>
            <label className="ek-pole s2"><span>Stav</span><select className="ow-input" value={f.stav} onChange={(e) => setF({ ...f, stav: e.target.value as StavFeedbacku })}>{STAVY_FEEDBACKU.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></label>
            <label className="ek-pole s6"><span>Popis</span><textarea className="ow-input" rows={3} maxLength={5000} value={f.popis} onChange={(e) => setF({ ...f, popis: e.target.value })} placeholder="Co přesně zákazník potřebuje a proč" /></label>
            <label className="ek-pole s2"><span>Přijato</span><input className="ow-input" type="date" value={f.prijato} max={dnesIso(dnes)} onChange={(e) => setF({ ...f, prijato: e.target.value })} /></label>
            <label className="ek-pole s2"><span>Roadmapa</span><select className="ow-input" value={f.roadmapa} onChange={(e) => setF({ ...f, roadmapa: e.target.value as Roadmapa | "" })}><option value="">Není v roadmapě</option>{ROADMAPA.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></label>
            <label className="ek-pole s2"><span>GitHub issue / PR</span><input className="ow-input" type="url" value={f.githubUrl} onChange={(e) => setF({ ...f, githubUrl: e.target.value })} placeholder="https://github.com/…/issues/12" /></label>
            <label className="ek-pole s6"><span>Interní poznámka</span><input className="ow-input" value={f.poznamka} maxLength={2000} onChange={(e) => setF({ ...f, poznamka: e.target.value })} /></label>
          </div>
          {chyba && f.nazev !== "" && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
          {puvodni?.githubUrl && <p className="ow-dim" style={{ margin: 0 }}><a href={puvodni.githubUrl} target="_blank" rel="noreferrer noopener">Otevřít na GitHubu ↗</a></p>}

          {id && zakaznici && (
            <>
              <h3 style={{ margin: "6px 0 0", fontSize: 14 }}>Kdo to chce · {zakaznici.pocet} {zakaznici.pocet === 1 ? "nezávislý zákazník" : zakaznici.pocet > 1 && zakaznici.pocet < 5 ? "nezávislí zákazníci" : "nezávislých zákazníků"}</h3>
              {zakaznici.servisy.length > 0 && <p className="ow-dim" style={{ margin: 0 }}>Dotčené servisy: {zakaznici.servisy.map((s, i) => <span key={s}>{i ? ", " : ""}<a href={sestavHash({ sekce: "servisy", servis: s })}>{nazvy.get(s) ?? s.slice(0, 8)}</a></span>)}</p>}
              <div className="ek-hist">
                {zdrojeStromu.length === 0 ? <p className="ow-dim" style={{ margin: 0 }}>Zatím bez zdroje.</p> : zdrojeStromu.map((z) => (
                  <div key={z.id} className="ek-hist-radek">
                    <span>{datum(z.prijato)}</span>
                    <b style={z.zruseno ? { textDecoration: "line-through", color: "var(--ow-faint)" } : undefined}>{z.serviceId ? nazvy.get(z.serviceId) ?? z.serviceId.slice(0, 8) : z.zakaznik}</b>
                    <span>{NAZEV_KANALU[z.kanal] ?? z.kanal}{z.puvod && z.puvod.id !== id ? ` · ze sloučeného „${z.puvod.nazev}“` : ""}{z.poznamka ? ` · ${z.poznamka}` : ""}{z.zruseno ? " · zrušeno" : ""}</span>
                    {!z.zruseno && rusim?.id !== z.id && <button type="button" className="ow-btn" data-tichy data-maly onClick={() => setRusim({ id: z.id, duvod: "" })}>Zrušit…</button>}
                  </div>
                ))}
              </div>
              {rusim && (
                <div className="ow-hlaska" data-ton="pozor">
                  <label className="ek-pole"><span>Důvod zrušení zdroje (zůstane v historii)</span><input className="ow-input" value={rusim.duvod} maxLength={500} onChange={(e) => setRusim({ ...rusim, duvod: e.target.value })} placeholder="např. duplicitní zápis" /></label>
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button type="button" className="ow-btn" data-maly onClick={() => setRusim(null)} disabled={odesilam}>Ponechat</button>
                    <button type="button" className="ow-btn" data-maly disabled={odesilam || rusim.duvod.trim().length < 3} onClick={() => void proved(() => zrusZdroj(rusim.id, rusim.duvod.trim()), "Zdroj zrušen.", () => setRusim(null))}>Zrušit zdroj</button>
                  </div>
                </div>
              )}
              {!puvodni?.sloucenDo && (
                <div className="ek-form-mriz" style={{ borderTop: "1px solid var(--ow-line-soft)", paddingTop: 10 }}>
                  <label className="ek-pole s3"><span>Servis</span>
                    <select className="ow-input" value={zdroj.serviceId} onChange={(e) => setZdroj({ ...zdroj, serviceId: e.target.value })}>
                      <option value="">— zájemce mimo Jobi —</option>
                      {[...souhrny].sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")).map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}
                    </select>
                  </label>
                  <label className="ek-pole s3"><span>Jméno zájemce (bez servisu)</span><input className="ow-input" value={zdroj.zakaznik} maxLength={200} disabled={!!zdroj.serviceId} onChange={(e) => setZdroj({ ...zdroj, zakaznik: e.target.value })} placeholder="firma nebo jméno" /></label>
                  <label className="ek-pole s2"><span>Kanál</span><select className="ow-input" value={zdroj.kanal} onChange={(e) => setZdroj({ ...zdroj, kanal: e.target.value })}>{KANALY.map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}</select></label>
                  <label className="ek-pole s2"><span>Kdy</span><input className="ow-input" type="date" value={zdroj.prijato} max={dnesIso(dnes)} onChange={(e) => setZdroj({ ...zdroj, prijato: e.target.value })} /></label>
                  <label className="ek-pole s2"><span>Poznámka</span><input className="ow-input" value={zdroj.poznamka} maxLength={1000} onChange={(e) => setZdroj({ ...zdroj, poznamka: e.target.value })} /></label>
                  <div className="s6"><button type="button" className="ow-btn" data-maly disabled={!zdrojOk || odesilam} onClick={() => void proved(() => pridejZdroj({ pozadavek: id, serviceId: zdroj.serviceId || null, zakaznik: zdroj.serviceId ? null : zdroj.zakaznik.trim(), kanal: zdroj.kanal, prijato: zdroj.prijato, poznamka: zdroj.poznamka.trim() || null, klic: klicZdroje }), "Zdroj přidán.", () => { setZdroj({ ...zdroj, serviceId: "", zakaznik: "", poznamka: "" }); setKlicZdroje(novyKlic()); })}>Přidat zdroj</button></div>
                </div>
              )}

              {sloucene.length > 0 && (
                <>
                  <h3 style={{ margin: "6px 0 0", fontSize: 14 }}>Sloučené požadavky</h3>
                  {sloucene.map((s) => (
                    <div key={s.id} className="ek-hist-radek">
                      <span>{datum(s.prijato)}</span>
                      <b><button type="button" className="ow-btn" data-tichy data-maly onClick={() => otevri(s.id)}>{s.nazev}</button></b>
                      <span>{NAZEV_TYPU[s.typ]}{s.sloucenDuvod ? ` · ${s.sloucenDuvod}` : ""}</span>
                      <button type="button" className="ow-btn" data-tichy data-maly disabled={odesilam} onClick={() => void proved(() => rozdelit(s.id), "Sloučení zrušeno.")}>Oddělit</button>
                    </div>
                  ))}
                </>
              )}
              {!puvodni?.sloucenDo && cile.length > 0 && (
                <details>
                  <summary className="ow-dim" style={{ cursor: "pointer" }}>Sloučit do jiného požadavku…</summary>
                  <div className="ek-form-mriz" style={{ marginTop: 8 }}>
                    <label className="ek-pole s3"><span>Hlavní požadavek</span><select className="ow-input" value={sloucitDo.id} onChange={(e) => setSloucitDo({ ...sloucitDo, id: e.target.value })}><option value="">Vyberte…</option>{cile.map((c) => <option key={c.id} value={c.id}>{c.nazev}</option>)}</select></label>
                    <label className="ek-pole s3"><span>Proč (nepovinné)</span><input className="ow-input" value={sloucitDo.duvod} maxLength={500} onChange={(e) => setSloucitDo({ ...sloucitDo, duvod: e.target.value })} placeholder="např. stejná potřeba" /></label>
                    <div className="s6"><button type="button" className="ow-btn" data-maly disabled={!sloucitDo.id || odesilam} onClick={() => void proved(() => sloucit(id, sloucitDo.id, sloucitDo.duvod.trim() || null), "Sloučeno. Zdroje zůstaly u původního záznamu a počítají se pod hlavním.", () => otevri(sloucitDo.id))}>Sloučit</button></div>
                  </div>
                </details>
              )}
            </>
          )}

          {zprava && <p className="ow-hlaska" data-ton={zprava.ok ? "ok" : "problem"} role="status">{zprava.text}</p>}
          <div className="ow-dialog-pata">
            <button type="button" className="ow-btn" onClick={zavri} disabled={odesilam}>Zavřít</button>
            <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam}>{odesilam ? "Ukládám…" : id ? "Uložit změny" : "Založit požadavek"}</button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
