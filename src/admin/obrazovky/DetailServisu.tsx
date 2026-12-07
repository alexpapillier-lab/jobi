import { EkonomikaServisu } from "../ekonomika/EkonomikaServisu";
import { useEffect, useMemo, useState } from "react";
import { EntitlementsPanel, MODULE_LABELS } from "../../pages/Settings/EntitlementsPanel";
import { OwnerSettings } from "../../pages/Settings/OwnerSettings";
import { PrepravaDpdPanel } from "../../pages/Settings/PrepravaDpdPanel";
import { POPIS_STAVU, obdobiZData } from "../../lib/platbyServisu";
import { NAZEV_AKTIVITY, NAZEV_OBCHODU, TON_AKTIVITY, TON_OBCHODU, TON_PLATBY, platnyNarok, seskupChyby, type SouhrnServisu } from "../prehled";
import { ZALOZKY_SERVISU, sestavHash, type Cesta } from "../smerovani";
import { AnalytikaServisu } from "./AnalytikaServisu";
import { jeDemo } from "../demoRezim";
import { useAnalytikaServisu } from "../analytika/hooky";
import { obdobiAPredtim, radaZeDnu, seskup } from "../analytika/rady";
import { signalyDetailu } from "../analytika/signaly";
import type { Kontext } from "../analytika/zdroj";
import { useDetailServisu, type AdminData, type DetailData } from "../data";
import { cislo, datum, kc, predCasem, zmena } from "../format";
import { Kpi, Nabidka, Prazdno, Skelet, Stav, TRI_TECKY } from "../ui";
import { Graf } from "../Graf";
import { useZapisPlatby } from "../finance/kontext";
import { sousede } from "../seznamServisu";
import { ProfilCrm } from "../crm/ProfilCrm";
import { HvezdaServisu } from "../crm/Oblibene";

/** „3 roky 2 měsíce“, „5 měsíců“, „12 dní“. */
function delkaVztahu(od: string, ted: Date): string {
  const a = new Date(od);
  let m = (ted.getFullYear() - a.getFullYear()) * 12 + ted.getMonth() - a.getMonth() - (ted.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) { const dni = Math.max(0, Math.floor((ted.getTime() - a.getTime()) / 86_400_000)); return `${dni} ${dni === 1 ? "den" : dni < 5 && dni > 0 ? "dny" : "dní"}`; }
  const r = Math.floor(m / 12); m %= 12;
  const tr = r ? `${r} ${r === 1 ? "rok" : r < 5 ? "roky" : "let"}` : "";
  const tm = m ? `${m} ${m === 1 ? "měsíc" : m < 5 ? "měsíce" : "měsíců"}` : "";
  return [tr, tm].filter(Boolean).join(" ");
}

type ServisProPanel = { service_id: string; service_name: string; role: string; active?: boolean; member_count?: number };

const ZDROJ: Record<string, string> = { rucne: "ruční výjimka", zkusebni: "zkušební období", faktura: "z faktury", stripe: "ze Stripe" };

export function DetailServisu({ id, zalozka, souhrn, data, servisy, obnov, cesta, kontext }: {
  id: string; zalozka: string; souhrn: SouhrnServisu | undefined; data: AdminData; servisy: ServisProPanel[]; obnov: () => Promise<void>; cesta: Cesta; kontext: Kontext;
}) {
  const [zkopirovano, setZkopirovano] = useState(false);
  const jeden = useMemo(() => servisy.filter((s) => s.service_id === id), [servisy, id]);
  const d = useDetailServisu(id);
  const { otevri } = useZapisPlatby();
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  // Klávesy J / K = další / předchozí servis v posledním seznamu.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest("input, textarea, select, dialog, [contenteditable]")) return;
      if (e.key !== "j" && e.key !== "k") return;
      const o = sousede(id);
      const cil = e.key === "j" ? o?.dalsi : o?.predchozi;
      if (cil) window.location.hash = sestavHash({ sekce: "servisy", servis: cil, zalozka: zalozka === "souhrn" ? undefined : zalozka });
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [id, zalozka]);

  if (!souhrn) {
    return (
      <div className="ow-box">
        {data.nacitam ? <div className="ow-row"><Skelet sirka={240} /></div>
          : <Prazdno nadpis="Servis tu není">Mohl být smazán, nebo adresa neodpovídá žádnému servisu. <a className="ow-odkaz" style={{ marginLeft: 0, textDecoration: "underline" }} href={sestavHash({ sekce: "servisy" })}>Zpět na servisy</a></Prazdno>}
      </div>
    );
  }

  const kopiruj = async () => {
    try { await navigator.clipboard.writeText(id); setZkopirovano(true); window.setTimeout(() => setZkopirovano(false), 1600); } catch { /* ID je vidět a dá se označit */ }
  };
  const potrebujePlatbu = souhrn.platbaOverit || souhrn.platba === "po_splatnosti" || souhrn.platba === "splatne";
  const bezTarifu = souhrn.obchod === "zkusebni" || souhrn.obchod === "bez_tarifu";
  const vztah = d.zalozen ? delkaVztahu(d.zalozen, ted) : null;
  const okoli = sousede(id);

  return (
    <>
      <div className="ow-profil">
        <div className="ow-profil-id">
          <h1>{souhrn.nazev} <HvezdaServisu id={id} /></h1>
          <div className="ow-profil-meta">
            <Stav ton={TON_OBCHODU[souhrn.obchod]}>{NAZEV_OBCHODU[souhrn.obchod]}</Stav>
            <span title="Tarif">{souhrn.tarif ?? <span className="ow-dim">bez tarifu</span>}{souhrn.cenaMesicne ? <> · <b className="ow-num">{kc(souhrn.cenaMesicne)}</b>/měs.</> : null}</span>
            {souhrn.obchodni && souhrn.platba !== "neaktivni" && <Stav ton={souhrn.platbaOverit ? "pozor" : TON_PLATBY[souhrn.platba]}>{souhrn.platbaOverit ? "platba k ověření" : POPIS_STAVU[souhrn.platba]}</Stav>}
            <span title={d.zalozen ? `Servis založen ${datum(d.zalozen)}` : "Datum založení se nenačetlo"}>{vztah ? `v Jobi ${vztah}` : d.nacitam ? <Skelet sirka={70} /> : <span className="ow-dim">založení neznámé</span>}</span>
            <span title="Poslední založená zakázka (bez ukázkových a smazaných)">{souhrn.posledniZakazka ? `poslední zakázka ${predCasem(souhrn.posledniZakazka, ted)}` : <span className="ow-dim">žádná zakázka</span>}</span>
            <button type="button" className="ow-mono ow-dim ow-id" onClick={() => void kopiruj()} title="Zkopírovat ID servisu">{zkopirovano ? "zkopírováno" : id.slice(0, 8)}</button>
          </div>
        </div>
        <div className="ow-head-akce">
          {okoli && (
            <div className="ow-sousede" aria-label={`Servis ${okoli.poradi} z ${okoli.celkem} (${okoli.popis})`}>
              <a className="ow-btn" data-maly href={okoli.predchozi ? sestavHash({ sekce: "servisy", servis: okoli.predchozi, zalozka: zalozka === "souhrn" ? undefined : zalozka }) : undefined} aria-disabled={!okoli.predchozi} title="Předchozí v seznamu (K)">‹</a>
              <span className="ow-num ow-dim" title={okoli.popis}>{okoli.poradi}/{okoli.celkem}</span>
              <a className="ow-btn" data-maly href={okoli.dalsi ? sestavHash({ sekce: "servisy", servis: okoli.dalsi, zalozka: zalozka === "souhrn" ? undefined : zalozka }) : undefined} aria-disabled={!okoli.dalsi} title="Další v seznamu (J)">›</a>
            </div>
          )}
          <button type="button" className="ow-btn" data-hlavni={potrebujePlatbu ? "" : undefined} onClick={() => otevri({ serviceId: id })}>Zapsat platbu</button>
          <a className="ow-btn" data-hlavni={!potrebujePlatbu && bezTarifu ? "" : undefined} href={sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly" })}>{bezTarifu ? "Nastavit tarif" : "Upravit tarif"}</a>
          <Nabidka popis="Další akce" tlacitko={TRI_TECKY}>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { q: souhrn.nazev, o: String(ted.getFullYear()) } })}>Platby servisu</a>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "platby", parametry: { z: "rocni", q: souhrn.nazev } })}>Roční historie plateb</a>
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "penize", cast: "faktury" })}>Faktury</a>
            <div className="ow-menu-oddel" />
            <a className="ow-menu-polozka" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "sprava" })}>Export, deaktivace, smazání…</a>
          </Nabidka>
        </div>
      </div>

      <nav className="ow-tabs" aria-label="Části detailu">
        {ZALOZKY_SERVISU.map((z) => <a key={z.id} className="ow-tab" href={sestavHash({ sekce: "servisy", servis: id, zalozka: z.id })} aria-current={zalozka === z.id ? "page" : undefined}>{z.nazev}</a>)}
      </nav>

      {jeDemo() && ["moduly", "integrace", "sprava"].includes(zalozka) ? <div className="ow-box"><Prazdno nadpis="V ukázkovém režimu nedostupné">Tahle záložka zatím používá původní panel s ostrými daty.</Prazdno></div>
        : zalozka === "moduly" ? <div className="ow-puvodni"><EntitlementsPanel services={jeden} /></div>
        : zalozka === "integrace" ? <div className="ow-puvodni"><PrepravaDpdPanel services={jeden} /></div>
        : zalozka === "sprava" ? <div className="ow-puvodni"><OwnerSettings jen="sprava" vybranyServisId={id} services={servisy} refreshServices={obnov} /></div>
        : zalozka === "analytika" ? <AnalytikaServisu id={id} s={souhrn} data={data} cesta={cesta} kontext={kontext} />
        : zalozka === "crm" ? <ProfilCrm id={id} souhrn={souhrn} data={data} detail={d} />
        : <Souhrn id={id} s={souhrn} data={data} kontext={kontext} d={d} />}
    </>
  );
}

function Souhrn({ id, s, data, kontext, d }: { id: string; s: SouhrnServisu; data: AdminData; kontext: Kontext; d: DetailData }) {
  const ted = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  // Stejná data jako záložka Aktivita a analytika (90 dní) – po přepnutí z cache.
  const an = useAnalytikaServisu(id, 90, kontext, !!data.nacteno);
  const zal = an.data?.zalozene ?? null;
  // Posledních 91 pražských kalendářních dnů včetně dneška (stejně jako seznam a analytika).
  const rada91 = useMemo(() => (zal?.uplne ? radaZeDnu(zal.dny, ted, 91) : null), [zal, ted]);
  const anNacitam = !an.data && !an.chyba;
  const signaly = useMemo(() => (an.data ? signalyDetailu(s, an.data, { clenu: s.clenu, sms: d.spotreba ? { segmenty: d.spotreba.smsSegmenty, limit: d.spotreba.smsLimit } : null }, ted).filter((g) => g.akce) : []), [an.data, s, d.spotreba, ted]);
  const naroky = data.naroky.filter((n) => n.service_id === id && platnyNarok(n, ted));
  const pristup = naroky.find((n) => n.module === "access");
  const moduly = naroky.filter((n) => n.module !== "access");
  const chyby = useMemo(() => seskupChyby(data.chyby.filter((ch) => ch.service_id === id), ted), [data.chyby, id, ted]);
  const platba = data.platby.find((p) => p.serviceId === id);

  const pocet = (dni: number) => (rada91 ? obdobiAPredtim(rada91.hodnoty, dni).ted : null);
  const z7 = pocet(7), z30 = pocet(30), z90 = pocet(90);
  const t30 = zmena(s.zakazky30 ?? 0, s.zakazkyPred30);
  const mesice = useMemo(() => Array.from({ length: 12 }, (_, i) => { const m = new Date(ted.getFullYear(), ted.getMonth() - 11 + i, 1); return { obdobi: obdobiZData(m), nazev: m.toLocaleDateString("cs-CZ", { month: "short" }) }; }), [ted]);
  const prijato12 = d.platby ? Object.values(d.platby).reduce((a, b) => a + b, 0) : null;

  return (
    <>
      <div className="ow-kpis">
        <Kpi nazev="Měsíční cena" hodnota={s.cenaMesicne !== null ? kc(s.cenaMesicne) : "–"} neni={s.cenaMesicne === null ? "Neplatí" : null}
          napoveda="Měsíční platba nastavená u servisu." poznamka={platba?.aktivni ? `splatnost ${platba.denPlatby}. v měsíci` : s.zkusebniDo ? `zkušební do ${datum(s.zkusebniDo)}` : "bez nastavené platby"} />
        <Kpi nazev="Platba tento měsíc" hodnota={<Stav ton={s.platbaOverit ? "pozor" : TON_PLATBY[s.platba]}>{s.platbaOverit ? "K ověření" : POPIS_STAVU[s.platba].replace(/^./, (c) => c.toUpperCase())}</Stav>} neni={s.platba === "neaktivni" ? "–" : null}
          napoveda="Stav platby za aktuální kalendářní měsíc podle ruční evidence plateb." poznamka={platba?.zaplacenoAt ? `zapsáno ${datum(platba.zaplacenoAt)}` : s.platba === "po_splatnosti" ? `${s.dniPoSplatnosti} dní po splatnosti` : s.platbaOverit ? "servis nahlásil zaplacení" : ""} />
        <Kpi nazev="Zakázky za 30 dní" nacitam={anNacitam && s.zakazky30 === null} hodnota={cislo(z30 ?? s.zakazky30 ?? 0)} neni={z30 === null && s.zakazky30 === null ? "Nedostupné" : null}
          napoveda="Počet zakázek založených za posledních 30 dní. Počítá se založení, ne dokončení." poznamka={t30 ? <><span className="ow-trend" data-smer={t30.smer}>{t30.text}</span> proti předchozím 30 dnům</> : "bez srovnání"} />
        <Kpi nazev="SMS tento měsíc" nacitam={d.nacitam} hodnota={cislo(d.spotreba?.smsSegmenty ?? 0)} neni={!d.spotreba ? "Nedostupné" : !d.spotreba.smsZapnuto ? "Vypnuto" : null}
          napoveda="Odeslané SMS segmenty v aktuálním měsíci (rezervace spotřeby)." poznamka={d.spotreba?.smsLimit ? `z limitu ${cislo(d.spotreba.smsLimit)}` : d.spotreba?.smsZapnuto ? "bez limitu" : "modul SMS není zapnutý"} />
      </div>

      <EkonomikaServisu id={id} data={data} />

      {signaly.length > 0 && (
        <section className="ow-box" style={{ marginTop: 16 }}>
          <div className="ow-box-hlava">Doporučené kroky <span>{signaly.length}</span><a className="ow-odkaz" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "analytika" })}>Zdraví a analytika</a></div>
          {signaly.slice(0, 4).map((g) => (
            <div key={g.id} className="ow-row">
              <span className="ow-tecka" data-ton={g.vaha === "info" ? "klid" : g.vaha} />
              <span className="ow-row-text" data-zalom title={`Pravidlo: ${g.pravidlo}`}><b>{g.nazev}</b><small>{g.duvod}</small></span>
              <a className="ow-btn" href={g.akce!.href}>{g.akce!.text}</a>
            </div>
          ))}
        </section>
      )}

      <div className="ow-grid" style={{ marginTop: 16 }}>
        <section className="ow-box" style={{ gridColumn: "span 7" }}>
          <div className="ow-box-hlava">Aktivita <span>nové zakázky po týdnech, 13 týdnů</span></div>
          {anNacitam ? <div style={{ padding: 14 }}><Skelet sirka={320} /></div>
            : zal && !zal.uplne ? <Prazdno nadpis="Neúplná data">Zakázek je víc, než prohlížeč načte; čísla se neukazují (nutná serverová agregace).</Prazdno>
            : !rada91 ? <Prazdno nadpis="Aktivita není k dispozici">Zakázky servisu se nepodařilo načíst.</Prazdno>
            : pocet(91) === 0 ? <Prazdno nadpis="Žádná zakázka za 90 dní">Servis za poslední tři měsíce nezaložil žádnou zakázku.</Prazdno>
            : <Graf body={seskup(rada91.dny, rada91.hodnoty, "tyden")} jednotka={(n) => n === 1 ? "nová zakázka" : n >= 2 && n <= 4 ? "nové zakázky" : "nových zakázek"} />}
          <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
            <div><dt>Stav</dt><dd><Stav ton={TON_AKTIVITY[s.aktivita]}>{NAZEV_AKTIVITY[s.aktivita]}</Stav></dd></div>
            <div><dt>Poslední zakázka</dt><dd>{zal?.posledni ? predCasem(zal.posledni, ted) : rada91 ? "žádná" : "–"}</dd></div>
            <div><dt>Zakázky za 7 / 30 / 90 dní</dt><dd className="ow-num">{z7 ?? "–"} / {z30 ?? "–"} / {z90 ?? "–"}</dd></div>
            <div><dt>Členů týmu</dt><dd>{s.clenu ?? "–"}</dd></div>
          </dl>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 5" }}>
          <div className="ow-box-hlava">Platby <span>12 měsíců</span><a className="ow-odkaz" href={sestavHash({ sekce: "penize", cast: "platby" })}>Evidence plateb</a></div>
          {d.nacitam ? <div style={{ padding: 14 }}><Skelet sirka={240} /></div>
            : !d.platby ? <Prazdno nadpis="Platby nejsou k dispozici" />
            : (
              <div className="ow-mesice" role="img" aria-label="Zapsané platby po měsících">
                {mesice.map((m) => {
                  const castka = d.platby![m.obdobi];
                  const aktualni = m.obdobi === obdobiZData(ted);
                  const stav = castka !== undefined ? "ok" : aktualni && (s.platba === "po_splatnosti" || s.platba === "splatne") ? "dluh" : "nic";
                  return <div key={m.obdobi} data-stav={stav} title={`${m.nazev}: ${castka !== undefined ? kc(castka) : stav === "dluh" ? "nezaplaceno" : "bez zapsané platby"}`}><i /><span>{m.nazev}</span></div>;
                })}
              </div>
            )}
          <dl className="ow-fakta" style={{ borderTop: "1px solid var(--ow-line-soft)" }}>
            <div><dt>Přijato za 12 měsíců</dt><dd>{prijato12 === null ? "–" : kc(prijato12)}</dd></div>
            <div><dt>Přístup do aplikace</dt><dd>{!pristup ? "nemá" : pristup.valid_until ? `do ${datum(pristup.valid_until)}` : "bez omezení"}{pristup?.zdroj ? ` · ${ZDROJ[pristup.zdroj] ?? pristup.zdroj}` : ""}</dd></div>
            {s.chybiFakturacni.length > 0 && <div><dt>Fakturační údaje</dt><dd style={{ color: "var(--ow-warn)" }}>chybí {s.chybiFakturacni.join(", ")}</dd></div>}
          </dl>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 7" }}>
          <div className="ow-box-hlava">Moduly <span>{moduly.length === 0 ? "" : `${moduly.length} povolených`}</span><a className="ow-odkaz" href={sestavHash({ sekce: "servisy", servis: id, zalozka: "moduly" })}>Upravit</a></div>
          {moduly.length === 0 ? <Prazdno nadpis="Žádný placený modul" />
            : moduly.map((n) => (
              <div key={n.module} className="ow-row" style={{ minHeight: 38 }}>
                <span className="ow-row-text"><b>{MODULE_LABELS[n.module] ?? n.module}</b></span>
                {typeof n.quota === "number" && <span className="ow-dim ow-num">limit {cislo(n.quota)}</span>}
                {(() => {
                  const f = an.data?.funkce.find((x) => x.funkce.narok?.includes(n.module));
                  return f ? <span className="ow-dim" title={f.funkce.mira.definice} style={{ fontSize: 12 }}>{f.stav === "pouziva" ? "používá" : f.stav === "nenastaveno" ? "nedokončené nastavení" : f.stav === "bez_pouziti" ? "bez použití za 90 dní" : ""}</span> : null;
                })()}
                <span className="ow-stitek">{n.zdroj ? (ZDROJ[n.zdroj] ?? n.zdroj) : "povoleno"}</span>
                <span className="ow-dim ow-num" style={{ width: 96, textAlign: "right" }}>{n.valid_until ? `do ${datum(n.valid_until)}` : "trvale"}</span>
              </div>
            ))}
          <div className="ow-box-pata ow-dim" style={{ fontSize: 12 }}>Povolené moduly a doložené použití za 90 dní. Všechny funkce včetně základních: <a className="ow-odkaz" style={{ marginLeft: 0 }} href={sestavHash({ sekce: "servisy", servis: id, zalozka: "analytika" })}>Využití funkcí</a>.</div>
        </section>

        <section className="ow-box" style={{ gridColumn: "span 5" }}>
          <div className="ow-box-hlava">Chyby za 24 h <span>{chyby.length === 0 ? "" : `${chyby.reduce((a, c) => a + c.pocet, 0)}×`}</span>{chyby.length > 0 && <a className="ow-odkaz" href={sestavHash({ sekce: "provoz", cast: "chyby" })}>Všechny chyby</a>}</div>
          {chyby.length === 0 ? <Prazdno nadpis="Bez chyb">Za posledních 24 hodin aplikace u servisu nic nehlásila.</Prazdno>
            : chyby.slice(0, 6).map((ch) => (
              <div key={ch.kod} className="ow-row">
                <span className="ow-row-text"><b className="ow-mono">{ch.kod}</b><small>{predCasem(ch.posledni, ted)}{ch.verze.length ? ` · verze ${ch.verze.join(", ")}` : ""}</small></span>
                <span className="ow-num" style={{ fontWeight: 550 }}>{ch.pocet}×</span>
              </div>
            ))}
        </section>
      </div>
    </>
  );
}
