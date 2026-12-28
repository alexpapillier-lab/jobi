/**
 * Jeden formulář „Zapsat platbu“ pro celý Owner (Přehled, Servisy, detail,
 * Platby, faktura). Otevírá se přes kontext: `useZapisPlatby().otevri(servis, měsíc?)`.
 * Předvyplní servis, období, očekávanou částku a fakturu; zapisuje přes `zapis.ts`.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AdminData } from "../data";
import { kc, datum } from "../format";
import { Stav } from "../ui";
import { useFinance } from "./data";
import { POPIS_POVINNOSTI, mesicZData, posunMesic, sestavPovinnosti, vyberPovinnost, type Povinnost } from "./model";
import { novyKlic } from "../../lib/fakturyJobi";
import { opravitPlatbu, zapsatPlatbu, zkontroluj, zrusitCastPlatby, type VysledekZapisu } from "./zapis";
import { KontextZapisu, TON_POVINNOSTI, type CilZapisu } from "./kontext";

export function ZapisPlatbyProvider({ data, children, poZapisu }: { data: AdminData; children: ReactNode; poZapisu: () => void }) {
  const [cil, setCil] = useState<CilZapisu | null>(null);
  const [zmena, setZmena] = useState(0);
  const otevri = useCallback((c: CilZapisu) => setCil(c), []);
  const hodnota = useMemo(() => ({ otevri, zmena }), [otevri, zmena]);
  return (
    <KontextZapisu.Provider value={hodnota}>
      {children}
      {cil && <Formular data={data} cil={cil} zavri={() => setCil(null)} hotovo={() => { setZmena((x) => x + 1); poZapisu(); }} />}
    </KontextZapisu.Provider>
  );
}

const dnesIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function Formular({ data, cil, zavri, hotovo }: { data: AdminData; cil: CilZapisu; zavri: () => void; hotovo: () => void }) {
  const dnes = useMemo(() => new Date(), []);
  const tento = mesicZData(dnes);
  const fin = useFinance(data, posunMesic(tento, -12));
  const nazev = data.platby.find((p) => p.serviceId === cil.serviceId)?.nazev ?? "Servis";
  // Měsíce k výběru: otevřené povinnosti za 12 měsíců + aktuální (a zadaný měsíc, i když je starší);
  // výchozí = zadaná faktura, jinak zadaný měsíc, jinak nejstarší otevřený (vyberPovinnost).
  const povinnosti = useMemo(() => {
    if (!fin.data) return null;
    const mesice = Array.from({ length: 13 }, (_, i) => posunMesic(tento, i - 12));
    if (cil.obdobi && !mesice.includes(cil.obdobi)) mesice.unshift(cil.obdobi);
    return sestavPovinnosti({ ...fin.data, nastaveni: fin.data.nastaveni.filter((n) => n.serviceId === cil.serviceId) }, mesice, dnes)
      // Jen otevřené měsíce (+ výslovně zadaný): zaplacený měsíc se znovu platit nedá.
      .filter((p) => p.stav !== "bez_povinnosti" && p.stav !== "nedostupne" && (p.zbyva > 0 || p.obdobi === cil.obdobi || (!!cil.fakturaId && p.faktura?.id === cil.fakturaId)));
  }, [fin.data, cil.serviceId, cil.obdobi, cil.fakturaId, tento, dnes]);
  const [volba, setVolba] = useState<string | null>(null);
  const vyber = useMemo(() => (povinnosti ? vyberPovinnost(povinnosti, cil, tento) : null), [povinnosti, cil, tento]);
  const vychozi = vyber?.klic ?? null;
  const klicPov = volba ?? vychozi;
  const pov: Povinnost | null = povinnosti?.find((p) => p.klic === klicPov) ?? null;
  const [odesilam, setOdesilam] = useState(false);
  const [hotovoOk, setHotovoOk] = useState(false);

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={dialog} className="ow-dialog" aria-labelledby="zapis-nadpis" onClose={zavri} onCancel={(e) => { if (odesilam) e.preventDefault(); }}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava">
          <h2 id="zapis-nadpis">{pov && !pov.faktura && pov.evidence && pov.zbyva <= 0 ? "Opravit zapsanou platbu" : "Zapsat přijatou platbu"}</h2>
          <button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} disabled={odesilam} aria-label="Zavřít">✕</button>
        </div>
        <div className="ow-dialog-telo">
          <div className="ow-pole"><span>Servis</span><b>{nazev}</b></div>
          {fin.chyba ? <p className="ow-hlaska" data-ton="problem">Podklady se nenačetly: {fin.chyba}</p>
            : !povinnosti ? <p className="ow-dim">Načítám povinnosti…</p>
            : povinnosti.length === 0 ? <p className="ow-hlaska">Servis nemá za posledních 12 měsíců nic otevřeného k zaplacení – vše je uhrazené, nebo servis neplatí (interní, testovací, bez nastavené platby). Cenu a den platby nastavíte v Platby → Původní evidence.</p>
            : (
              <>
                <label className="ow-pole"><span>Období</span>
                  <select className="ow-input" value={klicPov ?? ""} onChange={(e) => setVolba(e.target.value)} disabled={odesilam || hotovoOk}>
                    {!klicPov && <option value="">Vyberte období…</option>}
                    {povinnosti.map((p) => <option key={p.klic} value={p.klic}>{p.obdobi}{p.faktura ? ` · faktura ${p.faktura.cislo}` : ""} · {POPIS_POVINNOSTI[p.stav].toLowerCase()}{p.zbyva > 0 ? ` · zbývá ${kc(p.zbyva)}` : ""}</option>)}
                  </select>
                </label>
                {vyber?.nenalezeno && !volba && <p className="ow-hlaska" data-ton="pozor" role="alert">{cil.fakturaId ? "Faktura, ze které jste formulář otevřeli," : `Měsíc ${cil.obdobi}`} není mezi otevřenými povinnostmi servisu (je uhrazená, stornovaná, nebo ji servis neplatí). Nic jsem nepředvybral – zkontrolujte, kam platba patří.</p>}
                {pov && <Pole key={pov.klic} pov={pov} dnes={dnes} odesilam={odesilam} setOdesilam={setOdesilam} hotovo={() => { setHotovoOk(true); setVolba(pov.klic); hotovo(); }} zavri={zavri} />}
              </>
            )}
        </div>
        {(!pov || fin.chyba) && <div className="ow-dialog-pata"><button type="button" className="ow-btn" onClick={zavri}>Zavřít</button></div>}
      </div>
    </dialog>
  );
}

/** Pole formuláře pro jednu povinnost. Klíč komponenty = povinnost, takže změna období začne s čistým stavem i novým klíčem idempotence. */
function Pole({ pov, dnes, odesilam, setOdesilam, hotovo, zavri }: { pov: Povinnost; dnes: Date; odesilam: boolean; setOdesilam: (v: boolean) => void; hotovo: () => void; zavri: () => void }) {
  const [castka, setCastka] = useState(String(pov.zbyva > 0 ? pov.zbyva : pov.ocekavano ?? ""));
  const [prijato, setPrijato] = useState(dnesIso(dnes));
  const [poznamka, setPoznamka] = useState("");
  const [vysledek, setVysledek] = useState<VysledekZapisu | null>(null);
  // Jeden klíč pro všechna opakování téže platby: po chybě sítě se nezapíše dvakrát.
  const [klic] = useState(novyKlic);
  const castkaCislo = Number(castka.replace(/\s/g, "").replace(",", "."));
  // Zaplacený ruční měsíc se znovu neplatí – jen opravuje s důvodem.
  const [oprava, setOprava] = useState(!pov.faktura && !!pov.evidence && pov.zbyva <= 0);
  const chyba = zkontroluj({ castka: castkaCislo, prijato }, dnes);
  const jakoCast = !pov.faktura && !pov.evidence && ((pov.casti?.length ?? 0) > 0 || (pov.ocekavano !== null && castkaCislo > 0 && castkaCislo < pov.ocekavano));
  const hotovoOk = vysledek?.ok === true;
  // Synchronní pojistka: dvě kliknutí v jednom okamžiku stav Reactu nestihne zablokovat.
  const bezi = useRef(false);
  const odeslat = async () => {
    if (chyba || odesilam || hotovoOk || bezi.current) return;
    bezi.current = true;
    setOdesilam(true);
    const r = await zapsatPlatbu({ povinnost: pov, castka: castkaCislo, prijato, poznamka: poznamka.trim(), klic });
    bezi.current = false;
    setOdesilam(false);
    setVysledek(r);
    if (r.ok) hotovo();
  };
  if (oprava && pov.evidence) return <OpravaPlatby pov={pov} dnes={dnes} odesilam={odesilam} setOdesilam={setOdesilam} hotovo={hotovo} zavri={zavri} zpet={pov.zbyva > 0 ? () => setOprava(false) : null} />;
  return (
    <form className="ow-dialog-form" onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
                {(
                  <dl className="ow-fakta ow-fakta-uzke">
                    <div><dt>Stav</dt><dd><Stav ton={TON_POVINNOSTI[pov.stav]}>{POPIS_POVINNOSTI[pov.stav]}</Stav></dd></div>
                    <div><dt>Očekáváno</dt><dd className="ow-num">{pov.ocekavano !== null ? kc(pov.ocekavano) : "–"}{pov.splatnost ? <span className="ow-dim"> · splatnost {datum(pov.splatnost)}</span> : null}</dd></div>
                    {pov.uhrazeno > 0 && <div><dt>Už uhrazeno</dt><dd className="ow-num">{kc(pov.uhrazeno)}</dd></div>}
                    <div><dt>Zapíše se do</dt><dd>{pov.faktura ? `úhrady faktury ${pov.faktura.cislo} (částečná i přeplatek do kreditu)`
                      : pov.evidence ? "doplatek k zapsané platbě – auditovaná oprava s důvodem „Doplatek…“"
                      : jakoCast ? "části platby – měsíc bude zaplacený až po doplacení"
                      : "ruční evidence plateb"}</dd></div>
                  </dl>
                )}
                {pov.casti && pov.casti.length > 0 && <CastiPlatby casti={pov.casti} hotovo={hotovo} />}
                {pov.evidence && !hotovoOk && <button type="button" className="ow-btn" data-tichy data-maly onClick={() => setOprava(true)} disabled={odesilam} style={{ justifySelf: "start" }}>Opravit nebo zrušit zapsanou platbu…</button>}
                {pov?.nahlasenoAt && pov.zbyva > 0 && (
                  <p className="ow-hlaska" data-ton="pozor">Servis {datum(pov.nahlasenoAt)} nahlásil „Zaplaceno“. To není přijatá platba – zapište ji, až peníze uvidíte na účtu.{!pov.faktura && pov.ocekavano !== null && (pov.nahlasenoCastka ?? 0) > pov.ocekavano && <> Na účet má přijít <b>{kc(pov.nahlasenoCastka!)}</b>, z toho {kc(pov.nahlasenoCastka! - pov.ocekavano)} jsou provize. Sem zapište jen {kc(pov.ocekavano)}, provize označte jako přijaté v Provizích.</>}</p>
                )}
                <div className="ow-pole-radek">
                  <label className="ow-pole"><span>Přijatá částka (Kč)</span>
                    <input className="ow-input ow-num" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} disabled={odesilam || hotovoOk} required aria-invalid={!!chyba} />
                  </label>
                  <label className="ow-pole"><span>Datum přijetí</span>
                    <input className="ow-input" type="date" value={prijato} max={dnesIso(dnes)} onChange={(e) => setPrijato(e.target.value)} disabled={odesilam || hotovoOk} required />
                  </label>
                </div>
                <label className="ow-pole"><span>Poznámka <i className="ow-dim">(nepovinné)</i></span>
                  <input className="ow-input" value={poznamka} onChange={(e) => setPoznamka(e.target.value)} maxLength={200} disabled={odesilam || hotovoOk} placeholder="např. VS, převod z účtu…" />
                </label>
                {pov && !pov.faktura && pov.ocekavano !== null && castkaCislo > 0 && (castkaCislo !== pov.ocekavano || pov.uhrazeno > 0) && !chyba && !hotovoOk && (
                  <p className="ow-hlaska" data-ton="pozor">{castkaCislo < pov.zbyva ? `Částka je nižší než zbývajících ${kc(pov.zbyva)} – zapíše se jako část, měsíc zůstane „Částečně“.` : castkaCislo > pov.zbyva ? `Částka je vyšší než zbývajících ${kc(pov.zbyva)}. Ruční evidence přeplatek do kreditu nepřevádí.` : `Doplatí zbývajících ${kc(pov.zbyva)}.`}</p>
                )}
                {chyba && castka !== "" && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
      {vysledek && <p className="ow-hlaska" data-ton={vysledek.ok ? "ok" : "problem"} role="status">{vysledek.zprava}</p>}
      <div className="ow-dialog-pata">
        {hotovoOk ? <button type="button" className="ow-btn" data-hlavni onClick={zavri}>Hotovo</button> : (
          <>
            <button type="button" className="ow-btn" onClick={zavri} disabled={odesilam}>Zrušit</button>
            <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam || (vysledek?.ok === false && vysledek.trvale)}>
              {odesilam ? "Zapisuji…" : vysledek && !vysledek.ok && !vysledek.trvale ? "Zkusit znovu" : `Zapsat ${castkaCislo > 0 ? kc(castkaCislo) : "platbu"}`}
            </button>
          </>
        )}
      </div>
    </form>
  );
}

/** Otevřené části platby měsíce se zrušením chybné části (s důvodem). */
function CastiPlatby({ casti, hotovo }: { casti: NonNullable<Povinnost["casti"]>; hotovo: () => void }) {
  const [rusim, setRusim] = useState<{ id: string; duvod: string } | null>(null);
  const [vysledek, setVysledek] = useState<VysledekZapisu | null>(null);
  const [bezi, setBezi] = useState(false);
  const zrus = async () => {
    if (!rusim || rusim.duvod.trim().length < 3 || bezi) return;
    setBezi(true);
    const r = await zrusitCastPlatby(rusim.id, rusim.duvod.trim());
    setBezi(false); setVysledek(r);
    if (r.ok) { setRusim(null); hotovo(); }
  };
  return (
    <div className="ow-casti">
      <span className="ow-dim">Přijaté části</span>
      {casti.map((c) => (
        <div key={c.id} className="ow-cast">
          <span>{datum(c.prijato)}</span><b className="ow-num">{kc(c.castka)}</b><span className="ow-dim">{c.poznamka ?? ""}</span>
          {rusim?.id !== c.id && <button type="button" className="ow-btn" data-tichy data-maly onClick={() => setRusim({ id: c.id, duvod: "" })}>Zrušit…</button>}
        </div>
      ))}
      {rusim && (
        <div className="ow-pole-radek">
          <input className="ow-input" value={rusim.duvod} onChange={(e) => setRusim({ ...rusim, duvod: e.target.value })} placeholder="Důvod zrušení části" maxLength={500} autoFocus />
          <button type="button" className="ow-btn" data-maly onClick={() => void zrus()} disabled={bezi || rusim.duvod.trim().length < 3}>Zrušit část</button>
        </div>
      )}
      {vysledek && <p className="ow-hlaska" data-ton={vysledek.ok ? "ok" : "problem"} role="status">{vysledek.zprava}</p>}
    </div>
  );
}

/** Auditovaná oprava nebo zrušení ruční platby měsíce (povinný důvod). Platby z faktur se opravují na faktuře. */
function OpravaPlatby({ pov, dnes, odesilam, setOdesilam, hotovo, zavri, zpet }: { pov: Povinnost; dnes: Date; odesilam: boolean; setOdesilam: (v: boolean) => void; hotovo: () => void; zavri: () => void; zpet: (() => void) | null }) {
  const ev = pov.evidence!;
  const zFaktury = ev.poznamka?.startsWith("Faktura ") ?? false;
  const [akce, setAkce] = useState<"oprava" | "zruseni">("oprava");
  const [castka, setCastka] = useState(String(ev.castka));
  const [zaplaceno, setZaplaceno] = useState(pov.zaplacenoAt ? dnesIso(new Date(pov.zaplacenoAt)) : dnesIso(dnes));
  const [duvod, setDuvod] = useState("");
  const [klic] = useState(novyKlic);
  const [vysledek, setVysledek] = useState<VysledekZapisu | null>(null);
  const bezi = useRef(false);
  const c = Number(castka.replace(/\s/g, "").replace(",", "."));
  const chyba = zFaktury ? "Platba pochází z faktury – opravte ji na faktuře (storno úhrady nebo opravný doklad)."
    : duvod.trim().length < 3 ? "Napište důvod opravy (zůstane v historii)."
    : akce === "oprava" && (!Number.isFinite(c) || c <= 0) ? "Zadejte kladnou částku."
    : akce === "oprava" && c === ev.castka && zaplaceno === (pov.zaplacenoAt ? dnesIso(new Date(pov.zaplacenoAt)) : "") ? "Nic se nemění."
    : zaplaceno > dnesIso(dnes) ? "Datum nesmí být v budoucnosti." : null;
  const hotovoOk = vysledek?.ok === true;
  const odeslat = async () => {
    if (chyba || bezi.current || hotovoOk) return;
    bezi.current = true; setOdesilam(true);
    const r = await opravitPlatbu({ serviceId: pov.serviceId, obdobi: pov.obdobi, castka: akce === "zruseni" ? null : c, zaplaceno: akce === "zruseni" ? null : zaplaceno, duvod: duvod.trim(), klic });
    bezi.current = false; setOdesilam(false); setVysledek(r);
    if (r.ok) hotovo();
  };
  return (
    <form className="ow-dialog-form" onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
      <p className="ow-hlaska" data-ton="pozor">Oprava zapsané platby za {pov.obdobi}: zapsáno {kc(ev.castka)}{pov.zaplacenoAt ? ` (${datum(pov.zaplacenoAt)})` : ""}. Původní hodnoty, nové hodnoty a důvod zůstanou v historii.</p>
      <div className="ow-segment" role="group" aria-label="Co udělat">
        <button type="button" aria-pressed={akce === "oprava"} onClick={() => setAkce("oprava")} disabled={odesilam || hotovoOk}>Opravit částku nebo datum</button>
        <button type="button" aria-pressed={akce === "zruseni"} onClick={() => setAkce("zruseni")} disabled={odesilam || hotovoOk}>Zrušit platbu</button>
      </div>
      {akce === "oprava" ? (
        <div className="ow-pole-radek">
          <label className="ow-pole"><span>Správná částka (Kč)</span><input className="ow-input ow-num" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} disabled={odesilam || hotovoOk} /></label>
          <label className="ow-pole"><span>Datum přijetí</span><input className="ow-input" type="date" value={zaplaceno} max={dnesIso(dnes)} onChange={(e) => setZaplaceno(e.target.value)} disabled={odesilam || hotovoOk} /></label>
        </div>
      ) : <p className="ow-hlaska">Měsíc bude znovu nezaplacený (otevřená povinnost). Použijte, když platba patřila jinému servisu nebo měsíci.</p>}
      <label className="ow-pole"><span>Důvod (povinný)</span><input className="ow-input" value={duvod} onChange={(e) => setDuvod(e.target.value)} maxLength={500} disabled={odesilam || hotovoOk} placeholder="např. servis poslal 900 Kč, ne 990 Kč" /></label>
      {chyba && (duvod !== "" || zFaktury) && !hotovoOk && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
      {vysledek && <p className="ow-hlaska" data-ton={vysledek.ok ? "ok" : "problem"} role="status">{vysledek.zprava}</p>}
      <div className="ow-dialog-pata">
        {hotovoOk ? <button type="button" className="ow-btn" data-hlavni onClick={zavri}>Hotovo</button> : (
          <>
            {zpet && <button type="button" className="ow-btn" data-tichy onClick={zpet} disabled={odesilam} style={{ marginRight: "auto" }}>Zpět k zápisu</button>}
            <button type="button" className="ow-btn" onClick={zavri} disabled={odesilam}>Zavřít</button>
            <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam}>{odesilam ? "Ukládám…" : akce === "zruseni" ? "Zrušit platbu" : "Uložit opravu"}</button>
          </>
        )}
      </div>
    </form>
  );
}
