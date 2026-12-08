/**
 * Formulář nákladu: nový, úprava, potvrzení očekávané platby.
 * Cizí měna: skutečná částka v Kč z výpisu, historický kurz ČNB k datu (víkend/svátek → poslední lístek), nebo ruční kurz.
 * Uložený přepočet se později nemění podle dnešního kurzu. Oprava uhrazeného nákladu vyžaduje důvod (audit).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { datum, kc } from "../format";
import { novyKlic } from "../../lib/fakturyJobi";
import { Stav } from "../ui";
import { posunMesic } from "../finance/model";
import {
  MESICU_PERIODY, POPIS_DPH, POPIS_KURZU, POPIS_STAVU_NAKLADU, mesicZIso, mesiceMezi, prepocet, zkontrolujNaklad,
  type DphRezim, type KurzZdroj, type Naklad, type Perioda, type StavNakladu,
} from "./model";
import { kurzCnb, nactiAudit, novaKategorie, novyDodavatel, stornovatNaklad, ulozNaklad, type AuditNakladu, type EkonomikaData, type ZapisNakladu } from "./data";
import { Info } from "./prvky";
import { vMene } from "./formatEk";

export type RezimFormulare = "novy" | "upravit" | "potvrdit";
const dnesIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const konecMesice = (iso: string) => { const [r, m] = iso.split("-").map(Number); return `${iso.slice(0, 7)}-${String(new Date(r, m, 0).getDate()).padStart(2, "0")}`; };
const cisloZ = (t: string): number | null => { const s = t.replace(/\s/g, "").replace(",", "."); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : NaN; };
const MENY = ["CZK", "EUR", "USD", "GBP", "PLN"];
const POLE_AUDITU: Record<string, string> = { nazev: "název", stav: "stav", castka: "částka", mena: "měna", castka_czk: "částka v Kč", kurz: "kurz", kurz_zdroj: "zdroj kurzu", uhrazeno: "uhrazeno", obdobi_od: "období od", obdobi_do: "období do", kategorie_id: "kategorie", dodavatel_id: "dodavatel", service_id: "servis", rozpocitat: "rozpočítat", poznamka: "poznámka" };
const AKCE: Record<string, string> = { vytvoren: "Vytvořen", zmenen: "Změněn", uhrazen: "Uhrazen", stornovan: "Stornován", opraven: "Opraven (uhrazený)" };

export function FormularNakladu({ ek, servisy, naklad, rezim, zavri, hotovo, dnes }: {
  ek: EkonomikaData; servisy: { id: string; nazev: string }[]; naklad: Naklad | null; rezim: RezimFormulare; zavri: () => void; hotovo: () => void; dnes: Date;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  const n = naklad;
  const [nazev, setNazev] = useState(n?.nazev ?? "");
  const [popis, setPopis] = useState(n?.popis ?? "");
  const [dodavatele, setDodavatele] = useState(ek.dodavatele);
  const [kategorie, setKategorie] = useState(ek.kategorie);
  const [dodavatelId, setDodavatelId] = useState(n?.dodavatelId ?? "");
  const [kategorieId, setKategorieId] = useState(n?.kategorieId ?? ek.kategorie.find((k) => k.kod === "ostatni")?.id ?? ek.kategorie[0]?.id ?? "");
  const [stav, setStav] = useState<Exclude<StavNakladu, "storno">>(rezim === "potvrdit" ? "uhrazeny" : n && n.stav !== "storno" ? n.stav : "uhrazeny");
  const [castka, setCastka] = useState(n?.castka !== null && n?.castka !== undefined ? String(n.castka).replace(".", ",") : "");
  const [mena, setMena] = useState(n?.mena ?? "CZK");
  const [uhrazeno, setUhrazeno] = useState(n?.uhrazeno ?? dnesIso(dnes));
  const [dokladPrijat, setDokladPrijat] = useState(n?.dokladPrijat ?? "");
  const [obdobiOd, setObdobiOd] = useState(n?.obdobiOd ?? `${dnesIso(dnes).slice(0, 7)}-01`);
  const [obdobiDo, setObdobiDo] = useState(n?.obdobiDo ?? konecMesice(dnesIso(dnes)));
  const [rozpocitat, setRozpocitat] = useState(n?.rozpocitat ?? false);
  const [serviceId, setServiceId] = useState(n?.serviceId ?? "");
  const [dphRezim, setDphRezim] = useState<DphRezim>(n?.dphRezim ?? "bez_dph");
  const [dphSazba, setDphSazba] = useState(n?.dphSazba !== null && n?.dphSazba !== undefined ? String(n.dphSazba) : "");
  const [poznamka, setPoznamka] = useState(n?.poznamka ?? "");
  const [kurzZdroj, setKurzZdroj] = useState<KurzZdroj>(n?.kurzZdroj && n.kurzZdroj !== "czk" ? n.kurzZdroj : "cnb");
  const [czkVypis, setCzkVypis] = useState(n?.kurzZdroj === "banka" && n.castkaCzk !== null ? String(n.castkaCzk).replace(".", ",") : "");
  const [kurz, setKurz] = useState(n?.kurz !== null && n?.kurz !== undefined && n.kurzZdroj !== "banka" ? String(n.kurz).replace(".", ",") : "");
  const [kurzDatum, setKurzDatum] = useState(n?.kurzDatum ?? "");
  const [cnbStav, setCnbStav] = useState<{ nacitam: boolean; chyba: string | null; platnost: string | null }>({ nacitam: false, chyba: null, platnost: null });
  const [duvod, setDuvod] = useState("");
  const [novyDod, setNovyDod] = useState<string | null>(null);
  const [novaKat, setNovaKat] = useState<string | null>(null);
  const [odesilam, setOdesilam] = useState(false);
  const [vysledek, setVysledek] = useState<{ ok: boolean; zprava: string } | null>(null);
  const [storno, setStorno] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditNakladu[] | null>(null);
  const [klic] = useState(novyKlic);
  const bezi = useRef(false);
  // Rychlý režim: dodavatel, kategorie, částka, měna, datum, uhrazeno. Ostatní volby se ukážou podle
  // relevance (kurz u cizí měny, rozpočítání u čtvrtletí/roku) nebo v „Další volby“.
  const mesicuPuv = n ? mesiceMezi(mesicZIso(n.obdobiOd), mesicZIso(n.obdobiDo)).length : 1;
  const [perioda, setPerioda] = useState<Perioda | "vlastni">(mesicuPuv === 1 ? "mesic" : mesicuPuv === 3 ? "ctvrtleti" : mesicuPuv === 12 ? "rok" : "vlastni");
  const [dalsi, setDalsi] = useState(() => !!n && (!!n.serviceId || n.dphRezim !== "bez_dph" || !!n.poznamka || !!n.popis || n.stav === "ocekavany" || ![1, 3, 12].includes(mesicuPuv)));

  useEffect(() => { if (n && rezim === "upravit") nactiAudit(n.id).then(setAudit, () => setAudit([])); }, [n, rezim]);

  const nazevVychozi = dodavatele.find((d) => d.id === dodavatelId)?.nazev ?? kategorie.find((k) => k.id === kategorieId)?.nazev ?? "";
  const nazevEf = nazev.trim() || nazevVychozi;
  /** Datum v rychlém režimu: u uhrazeného datum úhrady, jinak datum dokladu. */
  const datumZakl = stav === "uhrazeny" ? uhrazeno : dokladPrijat;
  const nastavObdobi = (p: Perioda, zDatumu: string) => {
    const od = `${(zDatumu || obdobiOd).slice(0, 7)}-01`;
    setObdobiOd(od);
    setObdobiDo(konecMesice(`${posunMesic(od.slice(0, 7), MESICU_PERIODY[p] - 1)}-01`));
    setRozpocitat(p !== "mesic");
  };
  const nastavDatum = (d: string) => {
    if (stav === "uhrazeny") setUhrazeno(d); else setDokladPrijat(d);
    if (d && perioda !== "vlastni") nastavObdobi(perioda, d);
  };
  const castkaN = cisloZ(castka);
  const cizi = mena !== "CZK";
  const prep = useMemo(() => (cizi ? prepocet(castkaN === null || Number.isNaN(castkaN) ? null : castkaN, kurzZdroj, { czkZVypisu: cisloZ(czkVypis), kurz: cisloZ(kurz) }) : { castkaCzk: castkaN, kurz: null }), [cizi, castkaN, kurzZdroj, czkVypis, kurz]);
  const pouzitPrepocet = cizi && prep.castkaCzk !== null && !Number.isNaN(prep.castkaCzk);
  const mesicu = obdobiOd && obdobiDo && obdobiDo >= obdobiOd ? mesiceMezi(mesicZIso(obdobiOd), mesicZIso(obdobiDo)).length : 1;
  const datumKurzu = (stav === "uhrazeny" ? uhrazeno : dokladPrijat) || obdobiOd;
  const zapis: ZapisNakladu = {
    nazev: nazevEf, popis: popis.trim() || null, dodavatelId: dodavatelId || null, kategorieId, stav,
    castka: castkaN === null || Number.isNaN(castkaN) ? null : castkaN, mena,
    castkaCzk: cizi ? (pouzitPrepocet ? prep.castkaCzk : null) : castkaN, kurz: cizi && pouzitPrepocet ? prep.kurz : null,
    kurzZdroj: cizi ? (pouzitPrepocet ? kurzZdroj : null) : "czk", kurzDatum: cizi && pouzitPrepocet ? (kurzZdroj === "cnb" ? kurzDatum || datumKurzu : datumKurzu) : null,
    dokladPrijat: dokladPrijat || null, uhrazeno: stav === "uhrazeny" ? uhrazeno : null, obdobiOd, obdobiDo, rozpocitat: mesicu > 1 && rozpocitat,
    serviceId: serviceId || null, dphRezim, dphSazba: dphSazba ? Number(dphSazba.replace(",", ".")) : null, poznamka: poznamka.trim() || null,
  };
  const citliveZmeny = !!n && n.stav === "uhrazeny" && (zapis.castka !== n.castka || zapis.castkaCzk !== n.castkaCzk || zapis.mena !== n.mena || zapis.uhrazeno !== n.uhrazeno || zapis.obdobiOd !== n.obdobiOd || zapis.obdobiDo !== n.obdobiDo || zapis.kategorieId !== n.kategorieId || zapis.serviceId !== n.serviceId || zapis.stav !== n.stav || zapis.rozpocitat !== n.rozpocitat || zapis.kurz !== n.kurz);
  const chyba = castkaN !== null && Number.isNaN(castkaN) ? "Částka není číslo."
    : zkontrolujNaklad({ ...zapis, kurzZdroj: zapis.kurzZdroj }, dnes)
    ?? (citliveZmeny && duvod.trim().length < 3 ? "Uhrazený náklad opravujete – napište důvod opravy (uloží se do auditu)." : null)
    ?? (cizi && kurzZdroj === "cnb" && castkaN !== null && !kurz && stav === "uhrazeny" ? "Načtěte kurz ČNB k datu úhrady." : null);
  const hotovoOk = vysledek?.ok === true;
  const zamceno = odesilam || hotovoOk;

  const nactiKurz = async () => {
    setCnbStav({ nacitam: true, chyba: null, platnost: null });
    try {
      const k = await kurzCnb(mena, datumKurzu);
      setKurz(String(Math.round(k.kurz * 1e6) / 1e6).replace(".", ","));
      setKurzDatum(k.platnost ?? datumKurzu);
      setCnbStav({ nacitam: false, chyba: null, platnost: k.platnost });
    } catch (e) { setCnbStav({ nacitam: false, chyba: e instanceof Error ? e.message : String(e), platnost: null }); }
  };
  const odeslat = async () => {
    if (chyba || zamceno || bezi.current) return;
    bezi.current = true; setOdesilam(true);
    const r = await ulozNaklad(zapis, { id: n && rezim !== "novy" ? n.id : undefined, klic, duvod: citliveZmeny ? duvod.trim() : null });
    bezi.current = false; setOdesilam(false); setVysledek(r);
    if (r.ok) hotovo();
  };
  const stornovat = async () => {
    if (!n || !storno || storno.trim().length < 3 || bezi.current) return;
    bezi.current = true; setOdesilam(true);
    const r = await stornovatNaklad(n.id, storno.trim(), n.stav === "uhrazeny");
    bezi.current = false; setOdesilam(false); setVysledek(r);
    if (r.ok) hotovo();
  };
  const zalozDodavatele = async () => {
    if (!novyDod?.trim()) return;
    const r = await novyDodavatel(novyDod);
    if (r.ok && r.id) { setDodavatele((d) => [...d, { id: r.id!, nazev: novyDod.trim(), aktivni: true }].sort((a, b) => a.nazev.localeCompare(b.nazev, "cs"))); setDodavatelId(r.id); setNovyDod(null); }
    else setVysledek(r);
  };
  const zalozKategorii = async () => {
    if (!novaKat?.trim()) return;
    const r = await novaKategorie(novaKat);
    if (r.ok && r.id) { setKategorie((d) => [...d, { id: r.id!, kod: null, nazev: novaKat.trim(), poradi: 500, rozpocet: null, aktivni: true }]); setKategorieId(r.id); setNovaKat(null); }
    else setVysledek(r);
  };
  const nadpis = rezim === "novy" ? "Přidat náklad" : rezim === "potvrdit" ? "Potvrdit očekávanou platbu" : "Upravit náklad";

  return (
    <dialog ref={dialog} className="ow-dialog" data-siroky aria-labelledby="naklad-nadpis" onClose={zavri} onCancel={(e) => { if (odesilam) e.preventDefault(); }}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava">
          <h2 id="naklad-nadpis">{nadpis}</h2>
          {n && <Stav ton={n.stav === "uhrazeny" ? "ok" : n.stav === "storno" ? "klid" : "pozor"}>{POPIS_STAVU_NAKLADU[n.stav]}</Stav>}
          <button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} disabled={odesilam} aria-label="Zavřít" style={{ marginLeft: "auto" }}>✕</button>
        </div>
        <form className="ow-dialog-telo" onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
          {rezim === "potvrdit" && n && <p className="ow-hlaska">Platba z pravidelného nákladu „{n.nazev}“ za {datum(n.obdobiOd)} – {datum(n.obdobiDo)}. Zkontrolujte skutečnou částku a datum úhrady. Nic se nezaplatí – jen zapíšete, co se stalo.</p>}
          {n?.stav === "uhrazeny" && rezim === "upravit" && <p className="ow-hlaska" data-ton="pozor">Náklad je uhrazený. Změna částky, data, období, kategorie nebo servisu je oprava – vyžaduje důvod a zůstane v auditu s původními hodnotami.</p>}
          <div className="ek-form-mriz">
            <div className="ek-pole s3"><span>Dodavatel</span>
              {novyDod === null ? (
                <select className="ow-input" value={dodavatelId} onChange={(e) => (e.target.value === "+" ? setNovyDod("") : setDodavatelId(e.target.value))} disabled={zamceno} autoFocus={rezim === "novy"}>
                  <option value="">— bez dodavatele —</option>
                  {dodavatele.filter((d) => d.aktivni || d.id === dodavatelId).map((d) => <option key={d.id} value={d.id}>{d.nazev}</option>)}
                  <option value="+">+ Nový dodavatel…</option>
                </select>
              ) : (
                <div style={{ display: "flex", gap: 6 }}><input className="ow-input" style={{ flex: 1 }} value={novyDod} onChange={(e) => setNovyDod(e.target.value)} placeholder="Název dodavatele" autoFocus maxLength={120} /><button type="button" className="ow-btn" onClick={() => void zalozDodavatele()}>Založit</button><button type="button" className="ow-btn" data-tichy onClick={() => setNovyDod(null)}>✕</button></div>
              )}
            </div>
            <div className="ek-pole s3"><span>Kategorie</span>
              {novaKat === null ? (
                <select className="ow-input" value={kategorieId} onChange={(e) => (e.target.value === "+" ? setNovaKat("") : setKategorieId(e.target.value))} disabled={zamceno} required>
                  {kategorie.filter((k) => k.aktivni || k.id === kategorieId).map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}
                  <option value="+">+ Nová kategorie…</option>
                </select>
              ) : (
                <div style={{ display: "flex", gap: 6 }}><input className="ow-input" style={{ flex: 1 }} value={novaKat} onChange={(e) => setNovaKat(e.target.value)} placeholder="Název kategorie" autoFocus maxLength={80} /><button type="button" className="ow-btn" onClick={() => void zalozKategorii()}>Založit</button><button type="button" className="ow-btn" data-tichy onClick={() => setNovaKat(null)}>✕</button></div>
              )}
            </div>
            <label className="ek-pole s2"><span>Částka{stav === "ocekavany" ? " (nepovinné)" : ""}</span><input className="ow-input ow-num" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} disabled={zamceno} placeholder="0,00" aria-invalid={castkaN !== null && Number.isNaN(castkaN)} /></label>
            <label className="ek-pole" style={{ gridColumn: "span 1" }}><span>Měna</span>
              <select className="ow-input" value={MENY.includes(mena) ? mena : "jina"} onChange={(e) => setMena(e.target.value === "jina" ? "CHF" : e.target.value)} disabled={zamceno}>
                {MENY.map((m) => <option key={m}>{m}</option>)}<option value="jina">Jiná…</option>
              </select>
            </label>
            {!MENY.includes(mena) && <label className="ek-pole" style={{ gridColumn: "span 1" }}><span>Kód</span><input className="ow-input" value={mena} maxLength={3} onChange={(e) => setMena(e.target.value.toUpperCase())} disabled={zamceno} /></label>}
            <label className="ek-pole s2"><span>{stav === "uhrazeny" ? "Datum úhrady" : "Datum dokladu"}</span><input className="ow-input" type="date" value={datumZakl} max={stav === "uhrazeny" ? dnesIso(dnes) : undefined} onChange={(e) => nastavDatum(e.target.value)} disabled={zamceno} required={stav === "uhrazeny"} /></label>
            {stav !== "ocekavany" && (
              <label className="ek-zaskrt ek-uhrazeno">
                <input type="checkbox" checked={stav === "uhrazeny"} disabled={zamceno} onChange={(e) => { const u = e.target.checked; setStav(u ? "uhrazeny" : "k_uhrade"); if (u && !uhrazeno) setUhrazeno(dokladPrijat || dnesIso(dnes)); if (!u && !dokladPrijat) setDokladPrijat(uhrazeno); }} />
                <span>Uhrazeno</span>
              </label>
            )}
          </div>
          <div className="ek-volba" role="radiogroup" aria-label="Za jaké období">
            {(["mesic", "ctvrtleti", "rok", "vlastni"] as const).map((p) => (
              <label key={p}><input type="radio" name="perioda" checked={perioda === p} disabled={zamceno} onChange={() => { setPerioda(p); if (p === "vlastni") { setDalsi(true); setRozpocitat(true); } else nastavObdobi(p, datumZakl); }} />
                {p === "mesic" ? "Za měsíc" : p === "ctvrtleti" ? "Za čtvrtletí" : p === "rok" ? "Za rok" : "Vlastní období"}</label>
            ))}
            <span className="ow-dim" style={{ alignSelf: "center", fontSize: 12 }}>{datum(obdobiOd)} – {datum(obdobiDo)}</span>
          </div>
          {mesicu > 1 && (
            <label className="ek-zaskrt">
              <input type="checkbox" checked={rozpocitat} disabled={zamceno} onChange={(e) => setRozpocitat(e.target.checked)} />
              <span>Rozpočítat do {mesicu} měsíců (manažersky {zapis.castkaCzk ? kc(zapis.castkaCzk / mesicu) : `1/${mesicu}`} měsíčně)<small>Peněžně zůstane celý náklad v měsíci úhrady.</small></span>
            </label>
          )}

          {cizi && (
            <div className="ek-cast">
              <b>Přepočet na Kč <Info nadpis="Přepočet cizí měny"><p>Nejpřesnější je skutečná částka v Kč z bankovního výpisu (zahrnuje kurz i poplatky banky).</p><p>Kurz ČNB se bere k datu {stav === "uhrazeny" ? "úhrady" : "dokladu"}; o víkendu a svátcích platí poslední vyhlášený lístek. Uložený přepočet se později nemění.</p></Info></b>
              <div className="ek-volba" role="radiogroup" aria-label="Zdroj přepočtu">
                {(["banka", "cnb", "rucne"] as const).map((z) => <label key={z}><input type="radio" name="kurz" checked={kurzZdroj === z} onChange={() => setKurzZdroj(z)} disabled={zamceno} />{POPIS_KURZU[z]}</label>)}
              </div>
              <div className="ek-form-mriz" style={{ marginTop: 10 }}>
                {kurzZdroj === "banka" && <label className="ek-pole s3"><span>Odepsáno z účtu (Kč)</span><input className="ow-input ow-num" inputMode="decimal" value={czkVypis} onChange={(e) => setCzkVypis(e.target.value)} disabled={zamceno} /></label>}
                {kurzZdroj === "cnb" && (
                  <div className="ek-pole s6"><span>Kurz ČNB k {datumKurzu ? datum(datumKurzu) : "datu"}</span>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <button type="button" className="ow-btn" onClick={() => void nactiKurz()} disabled={zamceno || cnbStav.nacitam || !datumKurzu}>{cnbStav.nacitam ? "Načítám…" : kurz ? "Načíst znovu" : "Načíst kurz ČNB"}</button>
                      {kurz && <span className="ow-num"><b>1 {mena} = {kurz} Kč</b>{kurzDatum && kurzDatum !== datumKurzu ? <span className="ow-dim"> · lístek z {datum(kurzDatum)} (víkend/svátek)</span> : kurzDatum ? <span className="ow-dim"> · lístek z {datum(kurzDatum)}</span> : null}</span>}
                      {cnbStav.chyba && <span className="ek-zaporne">{cnbStav.chyba}</span>}
                    </div>
                  </div>
                )}
                {kurzZdroj === "rucne" && <label className="ek-pole s2"><span>Kurz (Kč za 1 {mena})</span><input className="ow-input ow-num" inputMode="decimal" value={kurz} onChange={(e) => setKurz(e.target.value)} disabled={zamceno} /></label>}
              </div>
              <div className="ek-prepocet"><span className="ow-dim">{vMene(zapis.castka, mena)} =</span><strong>{pouzitPrepocet ? kc(prep.castkaCzk!) : "–"}</strong></div>
            </div>
          )}

          <details className="ek-dalsi" open={dalsi} onToggle={(e) => setDalsi((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>Další volby <span className="ow-dim">název, stav, období, DPH, servis, poznámka</span></summary>
            <div className="ek-form-mriz" style={{ marginTop: 10 }}>
              <label className="ek-pole s4"><span>Název</span><input className="ow-input" value={nazev} onChange={(e) => setNazev(e.target.value)} maxLength={200} disabled={zamceno} placeholder={nazevVychozi ? `výchozí: ${nazevVychozi}` : "např. Supabase Pro"} /></label>
              <label className="ek-pole s2"><span>Stav</span>
                <select className="ow-input" value={stav} onChange={(e) => setStav(e.target.value as typeof stav)} disabled={zamceno}>
                  <option value="uhrazeny">Uhrazený</option><option value="k_uhrade">K úhradě (doklad je)</option><option value="ocekavany">Očekávaný (bez dokladu)</option>
                </select>
              </label>
              {perioda === "vlastni" && <>
                <label className="ek-pole s2"><span>Období od</span><input className="ow-input" type="date" value={obdobiOd} onChange={(e) => { setObdobiOd(e.target.value); if (e.target.value > obdobiDo) setObdobiDo(konecMesice(e.target.value)); }} disabled={zamceno} required /></label>
                <label className="ek-pole s2"><span>Období do</span><input className="ow-input" type="date" value={obdobiDo} min={obdobiOd} onChange={(e) => setObdobiDo(e.target.value)} disabled={zamceno} required /></label>
              </>}
              {stav === "uhrazeny" && <label className="ek-pole s2"><span>Doklad přijat</span><input className="ow-input" type="date" value={dokladPrijat} onChange={(e) => setDokladPrijat(e.target.value)} disabled={zamceno} /></label>}
              <label className="ek-pole s3"><span>Přímý náklad servisu <Info nadpis="Přímý náklad servisu"><p>Náklad, který vznikl jen kvůli jednomu servisu (individuální integrace, vlastní číslo…). Započte se do ziskovosti toho servisu jako doložený přímý náklad. Ostatní náklady jsou sdílené.</p></Info></span>
                <select className="ow-input" value={serviceId} onChange={(e) => setServiceId(e.target.value)} disabled={zamceno}>
                  <option value="">— sdílený náklad —</option>
                  {servisy.map((x) => <option key={x.id} value={x.id}>{x.nazev}</option>)}
                </select>
              </label>
              <label className="ek-pole s2"><span>DPH</span>
                <select className="ow-input" value={dphRezim} onChange={(e) => setDphRezim(e.target.value as DphRezim)} disabled={zamceno}>
                  {Object.entries(POPIS_DPH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              {dphRezim === "vcetne_dph" && <label className="ek-pole" style={{ gridColumn: "span 1" }}><span>Sazba %</span><input className="ow-input ow-num" inputMode="decimal" value={dphSazba} onChange={(e) => setDphSazba(e.target.value)} disabled={zamceno} placeholder="21" /></label>}
              <label className="ek-pole s6"><span>Poznámka</span><input className="ow-input" value={poznamka} onChange={(e) => setPoznamka(e.target.value)} maxLength={2000} disabled={zamceno} placeholder="číslo dokladu, VS, k čemu…" /></label>
              <label className="ek-pole s6"><span>Popis</span><textarea className="ow-input" value={popis} onChange={(e) => setPopis(e.target.value)} maxLength={2000} disabled={zamceno} /></label>
            </div>
          </details>
          {citliveZmeny && <label className="ek-pole"><span>Důvod opravy (povinné)</span><input className="ow-input" value={duvod} onChange={(e) => setDuvod(e.target.value)} maxLength={500} disabled={zamceno} placeholder="např. chybně zadaná částka, správně 625 Kč dle výpisu" /></label>}
          <p className="ow-dim" style={{ margin: 0, fontSize: 12 }}>Doklady (PDF) se zatím nenahrávají – bezpečné neveřejné úložiště je navržené v jobi-interni:docs/OWNER_2.md. Číslo dokladu pište do poznámky.</p>

          {audit && audit.length > 0 && (
            <details className="ek-cast"><summary style={{ cursor: "pointer", fontWeight: 600 }}>Historie změn ({audit.length})</summary>
              <ul className="ek-audit" style={{ marginTop: 8 }}>
                {audit.map((a, i) => <li key={i}><b>{AKCE[a.akce] ?? a.akce}</b> · {new Date(a.at).toLocaleString("cs-CZ")}{a.duvod && <small>Důvod: {a.duvod}</small>}{a.zmeny.length > 0 && <small>{a.zmeny.map((z) => `${POLE_AUDITU[z.pole] ?? z.pole}: ${fmt(z.puvodni)} → ${fmt(z.nove)}`).join(" · ")}</small>}</li>)}
              </ul>
            </details>
          )}
          {storno !== null && (
            <div className="ek-cast"><b>Stornovat náklad</b>
              <p className="ow-dim" style={{ margin: "0 0 8px" }}>Náklad se nesmaže – zůstane v auditu se stavem Stornovaný a do výsledku se nepočítá.</p>
              <div style={{ display: "flex", gap: 6 }}><input className="ow-input" style={{ flex: 1 }} value={storno} onChange={(e) => setStorno(e.target.value)} placeholder="Důvod storna" maxLength={500} autoFocus /><button type="button" className="ow-btn" onClick={() => void stornovat()} disabled={storno.trim().length < 3 || odesilam}>Stornovat</button></div>
            </div>
          )}
          {chyba && (castka !== "" || nazev !== "" || dodavatelId !== "") && !hotovoOk && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
          {vysledek && <p className="ow-hlaska" data-ton={vysledek.ok ? "ok" : "problem"} role="status">{vysledek.zprava}</p>}
          <div className="ow-dialog-pata">
            {n && rezim === "upravit" && n.stav !== "storno" && storno === null && !hotovoOk && <button type="button" className="ow-btn" data-tichy onClick={() => setStorno("")} style={{ marginRight: "auto" }}>Stornovat…</button>}
            {hotovoOk ? <button type="button" className="ow-btn" data-hlavni onClick={zavri}>Hotovo</button> : (
              <>
                <button type="button" className="ow-btn" onClick={zavri} disabled={odesilam}>Zrušit</button>
                <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam}>{odesilam ? "Ukládám…" : rezim === "potvrdit" ? `Potvrdit${zapis.castkaCzk ? ` ${kc(zapis.castkaCzk)}` : ""}` : rezim === "novy" ? "Zapsat náklad" : "Uložit změny"}</button>
              </>
            )}
          </div>
        </form>
      </div>
    </dialog>
  );
}
const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "–" : typeof v === "boolean" ? (v ? "ano" : "ne") : String(v));
