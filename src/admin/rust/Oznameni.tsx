/**
 * Analytika → Oznámení zákazníkům (bod 24). Koncept, náhled, období,
 * cílení a PŘESNÝ seznam příjemců před zveřejněním. Zveřejnění je samostatný
 * výslovný krok (opsat počet příjemců) – server ho bez potvrzení a se
 * změněným počtem odmítne. Příjemci se při zveřejnění zmrazí.
 * V aplikaci servisů se zobrazuje proužkem OznameniZakaznikum (AppLayout, pod TrialBannerem).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import "../ekonomika/ekonomika.css";
import "./rust.css";
import type { AdminData } from "../data";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { cislo } from "../format";
import { Prazdno, Skelet, Stav } from "../ui";
import { Info } from "../ekonomika/prvky";
import { NAZEV_MODULU } from "../../lib/cenik";
import { CILE_OZNAMENI, NEPODPOROVANE_CILE, TYPY_OZNAMENI, zkontrolujOznameni, type CilOznameni, type NavrhOznameni } from "./model";
import { nactiOznameni, nactiPrijemce, novyKlic, stahnoutOznameni, ulozOznameni, useNacteni, zverejnitOznameni, type OznameniOwner } from "./data";
import { StavDat, VyberServisu } from "./prvky";

const NAZEV_TYPU = Object.fromEntries(TYPY_OZNAMENI.map((t) => [t.id, t.nazev])) as Record<string, string>;
const NAZEV_CILE = Object.fromEntries(CILE_OZNAMENI.map((t) => [t.id, t.nazev])) as Record<CilOznameni, string>;
const STAV = { koncept: { nazev: "Koncept", ton: "klid" }, zverejneno: { nazev: "Zveřejněno", ton: "ok" }, stazeno: { nazev: "Staženo", ton: "klid" } } as const;

/** ISO → hodnota pro <input type="datetime-local"> (místní čas). */
const kVstupu = (iso: string) => { const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const casText = (iso: string) => new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function Oznameni({ cesta, souhrny, data }: { cesta: Cesta; souhrny: SouhrnServisu[]; data: AdminData }) {
  const p = cesta.parametry ?? {};
  const otevrene = p.o ?? null;
  const seznam = useNacteni<OznameniOwner[]>(data.nacteno ? "rust:oznameni" : null, () => nactiOznameni());
  const otevrit = (id: string | null) => nastavParametry(cesta, { o: id });
  const ted = data.nacteno ?? new Date();
  const vybrane = otevrene && otevrene !== "nove" ? seznam.data?.find((x) => x.id === otevrene) ?? null : null;

  return (
    <>
      <div className="ek-hlava">
        <div>
          <h1>Oznámení zákazníkům
            <Info nadpis="Jak oznámení funguje">
              <p>Koncept si můžete libovolně upravovat a prohlížet – nikdo ho nevidí. Před zveřejněním se ukáže přesný seznam servisů, kterým se oznámení zobrazí.</p>
              <p>Zveřejnění je samostatný krok: opíšete počet příjemců a server zkontroluje, že se mezitím nezměnil. Seznam příjemců se v tu chvíli zmrazí. Zveřejněné oznámení už nejde upravit, jen stáhnout.</p>
              <p>Zveřejněné oznámení se členům cílových servisů ukáže jako proužek nahoře v aplikaci, nejvýš dvě najednou. Na webu hned; v desktopové aplikaci až od první verze vydané po 0.8.0 (starší proužek nemá). Každý si ho může křížkem zavřít; otevřená aplikace si nová oznámení načte do 5 minut.</p>
            </Info>
          </h1>
          <p>Novinky, plánované údržby a významné změny pro zákazníky Jobi.</p>
        </div>
        <div className="ek-hlava-akce">
          <button type="button" className="ow-btn" data-hlavni onClick={() => otevrit("nove")} disabled={!seznam.data}>Nové oznámení</button>
        </div>
      </div>

      <div className="ek-upozorneni" style={{ marginTop: 0, marginBottom: 14 }}>
        <div data-ton="klid"><span>Zveřejněná oznámení se v období zobrazení ukazují členům cílových servisů jako proužek nahoře v aplikaci.</span></div>
      </div>

      {otevrene ? (
        seznam.data ? (otevrene === "nove" || vybrane
          ? <Editor key={otevrene} puvodni={vybrane} souhrny={souhrny} ted={ted} zavri={() => otevrit(null)} obnov={seznam.obnov} otevri={otevrit} />
          : <div className="ow-box"><Prazdno nadpis="Oznámení nenalezeno"><a href={sestavHash({ ...cesta, parametry: {} })}>Zpět na seznam</a></Prazdno></div>)
          : <div className="ow-box"><div style={{ padding: 16 }}><Skelet sirka={320} /></div></div>
      ) : (
        <section className="ow-box">
          {seznam.chyba ? <StavDat n={seznam} co="Oznámení" />
            : !seznam.data ? <div style={{ padding: 16 }}><Skelet sirka={320} /></div>
            : seznam.data.length === 0 ? <Prazdno nadpis="Zatím žádné oznámení">Začněte konceptem – nikdo ho neuvidí, dokud ho výslovně nezveřejníte.</Prazdno>
            : seznam.data.map((o) => {
              const bezi = o.stav === "zverejneno" && new Date(o.zobrazitOd) <= ted && new Date(o.zobrazitDo) > ted;
              return (
                <button key={o.id} type="button" className="ow-row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, borderTop: "1px solid var(--ow-line-soft)", font: "inherit", color: "inherit", cursor: "pointer" }} onClick={() => otevrit(o.id)}>
                  <span className="ow-row-text"><b>{o.nazev}</b><small>{NAZEV_TYPU[o.typ] ?? o.typ} · {casText(o.zobrazitOd)} – {casText(o.zobrazitDo)} · {NAZEV_CILE[o.cil]}{o.cil === "modul" && o.cilModul ? ` (${NAZEV_MODULU[o.cilModul] ?? o.cilModul})` : ""}</small></span>
                  <span className="ow-num ow-dim" style={{ minWidth: 90, textAlign: "right" }}>{o.prijemcu !== null ? `${cislo(o.prijemcu)} servisů` : ""}</span>
                  <span style={{ minWidth: 110 }}><Stav ton={STAV[o.stav].ton}>{bezi ? "Právě běží" : STAV[o.stav].nazev}</Stav></span>
                </button>
              );
            })}
        </section>
      )}
    </>
  );
}

function navrhZ(o: OznameniOwner | null, ted: Date): NavrhOznameni {
  if (o) return { typ: o.typ, nazev: o.nazev, text: o.text, odkaz: o.odkaz ?? "", zobrazitOd: kVstupu(o.zobrazitOd), zobrazitDo: kVstupu(o.zobrazitDo), cil: o.cil, cilServisy: o.cilServisy, cilModul: o.cilModul ?? "" };
  const zitra = new Date(ted.getTime() + 86_400_000); zitra.setHours(8, 0, 0, 0);
  return { typ: "novinka", nazev: "", text: "", odkaz: "", zobrazitOd: kVstupu(zitra.toISOString()), zobrazitDo: kVstupu(new Date(zitra.getTime() + 14 * 86_400_000).toISOString()), cil: "vsichni", cilServisy: [], cilModul: "" };
}

function Editor({ puvodni, souhrny, ted, zavri, obnov, otevri }: { puvodni: OznameniOwner | null; souhrny: SouhrnServisu[]; ted: Date; zavri: () => void; obnov: () => void; otevri: (id: string) => void }) {
  const [n, setN] = useState<NavrhOznameni>(() => navrhZ(puvodni, ted));
  const ulozeny = useMemo(() => navrhZ(puvodni, ted), [puvodni, ted]);
  const zmeneno = JSON.stringify(n) !== JSON.stringify(ulozeny);
  const jeKoncept = !puvodni || puvodni.stav === "koncept";
  const [klic] = useState(() => novyKlic());
  const [odesilam, setOdesilam] = useState(false);
  const zamek = useRef(false);
  const [zprava, setZprava] = useState<{ ok: boolean; text: string } | null>(null);
  const [potvrzeni, setPotvrzeni] = useState("");
  const [duvod, setDuvod] = useState("");
  const chyba = zkontrolujOznameni(n);
  const prijemci = useNacteni(puvodni ? `rust:oznameni-prijemci:${puvodni.id}:${puvodni.stav}:${puvodni.zverejnenoAt ?? ""}:${JSON.stringify(ulozeny)}` : null, () => nactiPrijemce(puvodni!.id));
  const vEditaci = useRef<HTMLDivElement>(null);
  useEffect(() => { vEditaci.current?.scrollIntoView({ block: "start" }); }, []);

  const proved = async (akce: () => Promise<{ ok: true; id?: string } | { ok: false; zprava: string }>, uspech: string, po?: (id?: string) => void) => {
    if (zamek.current) return;
    zamek.current = true; setOdesilam(true);
    const r = await akce();
    zamek.current = false; setOdesilam(false);
    setZprava(r.ok ? { ok: true, text: uspech } : { ok: false, text: r.zprava });
    if (r.ok) { obnov(); po?.(r.id); }
  };
  const ulozit = () => proved(() => ulozOznameni(puvodni?.id ?? null, {
    typ: n.typ, nazev: n.nazev.trim(), text: n.text.trim(), odkaz: n.odkaz.trim(), zobrazit_od: new Date(n.zobrazitOd).toISOString(), zobrazit_do: new Date(n.zobrazitDo).toISOString(),
    cil: n.cil, cil_servisy: n.cil === "vybrane" ? n.cilServisy : [], cil_modul: n.cil === "modul" ? n.cilModul : "",
  }, puvodni ? null : klic), "Koncept uložen. Nikdo ho nevidí.", (id) => { if (!puvodni && id) otevri(id); else prijemci.obnov(); });
  const pocet = prijemci.data?.length ?? null;
  const muzeZverejnit = jeKoncept && !!puvodni && !zmeneno && !chyba && pocet !== null && pocet > 0 && new Date(puvodni.zobrazitDo) > ted;

  return (
    <div ref={vEditaci} style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", alignItems: "start" }}>
      <section className="ow-box">
        <div className="ow-box-hlava">{puvodni ? (jeKoncept ? "Upravit koncept" : "Oznámení") : "Nový koncept"} {puvodni && <Stav ton={STAV[puvodni.stav].ton}>{STAV[puvodni.stav].nazev}</Stav>}
          <button type="button" className="ow-btn" data-tichy data-maly onClick={zavri}>Zpět na seznam</button>
        </div>
        <form style={{ padding: 14, display: "grid", gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (!chyba && jeKoncept) void ulozit(); }}>
          <fieldset disabled={!jeKoncept || odesilam} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <div className="ek-form-mriz">
              <label className="ek-pole s2"><span>Typ</span><select className="ow-input" value={n.typ} onChange={(e) => setN({ ...n, typ: e.target.value })}>{TYPY_OZNAMENI.map((t) => <option key={t.id} value={t.id}>{t.nazev}</option>)}</select></label>
              <label className="ek-pole s4"><span>Nadpis</span><input className="ow-input" value={n.nazev} maxLength={140} onChange={(e) => setN({ ...n, nazev: e.target.value })} placeholder="např. Nově: tisk štítků z detailu zakázky" /></label>
              <label className="ek-pole s6"><span>Text</span><textarea className="ow-input" rows={5} maxLength={4000} value={n.text} onChange={(e) => setN({ ...n, text: e.target.value })} /></label>
              <label className="ek-pole s6"><span>Odkaz (nepovinné, https)</span><input className="ow-input" type="url" value={n.odkaz} onChange={(e) => setN({ ...n, odkaz: e.target.value })} placeholder="https://jobi.cz/napoveda/…" /></label>
              <label className="ek-pole s3"><span>Zobrazit od</span><input className="ow-input" type="datetime-local" value={n.zobrazitOd} onChange={(e) => setN({ ...n, zobrazitOd: e.target.value })} /></label>
              <label className="ek-pole s3"><span>Zobrazit do</span><input className="ow-input" type="datetime-local" value={n.zobrazitDo} onChange={(e) => setN({ ...n, zobrazitDo: e.target.value })} /></label>
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="ow-dim" style={{ fontSize: 12, fontWeight: 550, marginBottom: 6 }}>Komu</div>
              <div className="ow-segment" role="radiogroup" aria-label="Cílení" style={{ flexWrap: "wrap" }}>
                {CILE_OZNAMENI.map((c) => <button key={c.id} type="button" role="radio" aria-checked={n.cil === c.id} aria-pressed={n.cil === c.id} onClick={() => setN({ ...n, cil: c.id })} title={c.popis}>{c.nazev}</button>)}
              </div>
              <p className="ow-dim" style={{ margin: "6px 0 0", fontSize: 12 }}>{CILE_OZNAMENI.find((c) => c.id === n.cil)!.popis} Vypnuté servisy nikdy.</p>
              {n.cil === "vybrane" && <div style={{ marginTop: 8 }}><VyberServisu souhrny={souhrny} vybrane={n.cilServisy} nastav={(ids) => setN({ ...n, cilServisy: ids })} max={200} popis="Přidat servis…" /></div>}
              {n.cil === "modul" && (
                <label className="ek-pole" style={{ marginTop: 8 }}><span>Modul</span>
                  <select className="ow-input" value={n.cilModul} onChange={(e) => setN({ ...n, cilModul: e.target.value })}><option value="">Vyberte modul…</option>{Object.entries(NAZEV_MODULU).map(([id, nazev]) => <option key={id} value={id}>{nazev}</option>)}</select>
                </label>
              )}
              <details style={{ marginTop: 8 }}>
                <summary className="ow-dim" style={{ cursor: "pointer", fontSize: 12 }}>Proč nejde cílit na beta testery a platformu</summary>
                <ul className="ow-dim" style={{ fontSize: 12, margin: "6px 0 0", paddingLeft: 18 }}>{NEPODPOROVANE_CILE.map((c) => <li key={c.nazev}><b>{c.nazev}</b>: {c.proc}</li>)}</ul>
              </details>
            </div>
          </fieldset>
          {chyba && (n.nazev || n.text) && jeKoncept && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
          {zprava && <p className="ow-hlaska" data-ton={zprava.ok ? "ok" : "problem"} role="status">{zprava.text}</p>}
          {jeKoncept && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam || (!!puvodni && !zmeneno)}>{odesilam ? "Ukládám…" : puvodni ? "Uložit koncept" : "Vytvořit koncept"}</button>
            </div>
          )}
        </form>
      </section>

      <div style={{ display: "grid", gap: 14 }}>
        <section className="ow-box">
          <div className="ow-box-hlava">Náhled <span>tak to uvidí zákazník</span></div>
          <div style={{ padding: 14 }}>
            <div className="ow-rs-nahled">
              <small style={{ marginTop: 0, marginBottom: 4 }}>{NAZEV_TYPU[n.typ]}</small>
              <b>{n.nazev || "Nadpis oznámení"}</b>
              <p>{n.text || "Text oznámení…"}</p>
              {n.odkaz && <small><a href={n.odkaz} target="_blank" rel="noreferrer noopener">Více informací ↗</a></small>}
              <small>Zobrazí se {n.zobrazitOd ? casText(new Date(n.zobrazitOd).toISOString()) : "?"} – {n.zobrazitDo ? casText(new Date(n.zobrazitDo).toISOString()) : "?"}; zákazník ho může zavřít.</small>
            </div>
          </div>
        </section>

        <section className="ow-box">
          <div className="ow-box-hlava">Příjemci <span>{pocet !== null ? `${cislo(pocet)} servisů` : ""}</span></div>
          <div style={{ padding: 14, display: "grid", gap: 10 }}>
            {!puvodni ? <p className="ow-dim" style={{ margin: 0 }}>Přesný seznam příjemců se ukáže po uložení konceptu.</p>
              : zmeneno ? <p className="ow-hlaska" data-ton="pozor">Máte neuložené změny. Seznam níže odpovídá uloženému konceptu – uložte, ať vidíte přesné příjemce.</p> : null}
            {puvodni && (prijemci.chyba ? <StavDat n={prijemci} co="Příjemci" /> : !prijemci.data ? <Skelet sirka={200} /> : (
              <>
                <p style={{ margin: 0 }}>{puvodni.stav === "koncept" ? "Po zveřejnění" : "Zmrazený seznam při zveřejnění"}: <b>{cislo(prijemci.data.length)} {prijemci.data.length === 1 ? "servis" : prijemci.data.length > 1 && prijemci.data.length < 5 ? "servisy" : "servisů"}</b> ({NAZEV_CILE[puvodni.cil]}). Vidí ho jejich aktivní členové.</p>
                {prijemci.data.length > 0 && <div className="ow-rs-prijemci">{prijemci.data.map((r) => <div key={r.serviceId}><a href={sestavHash({ sekce: "servisy", servis: r.serviceId })}>{r.nazev}</a></div>)}</div>}
              </>
            ))}

            {jeKoncept && puvodni && !zmeneno && (
              <div className="ow-hlaska" data-ton="pozor" style={{ display: "grid", gap: 8 }}>
                <b>Zveřejnit</b>
                <span>Zveřejnění nejde vrátit – jen stáhnout. Pro potvrzení opište počet příjemců{pocet !== null ? ` (${pocet})` : ""}.</span>
                <input className="ow-input" inputMode="numeric" value={potvrzeni} onChange={(e) => setPotvrzeni(e.target.value.replace(/\D/g, ""))} aria-label="Počet příjemců pro potvrzení" placeholder="počet příjemců" disabled={!muzeZverejnit || odesilam} />
                <div><button type="button" className="ow-btn" data-hlavni disabled={!muzeZverejnit || odesilam || potvrzeni !== String(pocet)} onClick={() => void proved(() => zverejnitOznameni(puvodni.id, pocet!), `Zveřejněno pro ${pocet} servisů.`, () => prijemci.obnov())}>{odesilam ? "Zveřejňuji…" : `Zveřejnit pro ${pocet ?? "?"} servisů`}</button></div>
                {pocet === 0 && <span>Cílení teď nemá žádného příjemce.</span>}
                {new Date(puvodni.zobrazitDo) <= ted && <span>Období zobrazení už skončilo.</span>}
              </div>
            )}
            {puvodni?.stav === "zverejneno" && (
              <div className="ow-hlaska" style={{ display: "grid", gap: 8 }}>
                <span>Zveřejněno {puvodni.zverejnenoAt ? casText(puvodni.zverejnenoAt) : ""}. Stažením se oznámení přestane zobrazovat všem.</span>
                <input className="ow-input" value={duvod} maxLength={500} onChange={(e) => setDuvod(e.target.value)} placeholder="Důvod stažení" aria-label="Důvod stažení" />
                <div><button type="button" className="ow-btn" disabled={duvod.trim().length < 3 || odesilam} onClick={() => void proved(() => stahnoutOznameni(puvodni.id, duvod.trim()), "Oznámení staženo.")}>Stáhnout oznámení</button></div>
              </div>
            )}
            {puvodni?.stav === "stazeno" && <p className="ow-dim" style={{ margin: 0 }}>Staženo {puvodni.stazenoAt ? casText(puvodni.stazenoAt) : ""}{puvodni.stazenoDuvod ? ` – ${puvodni.stazenoDuvod}` : ""}.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
