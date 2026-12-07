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
import { POPIS_POVINNOSTI, mesicZData, posunMesic, sestavPovinnosti, type Povinnost } from "./model";
import { novyKlic } from "../../lib/fakturyJobi";
import { zapsatPlatbu, zkontroluj, type VysledekZapisu } from "./zapis";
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
  // Měsíce k výběru: otevřené povinnosti za 12 měsíců + aktuální; výchozí = zadaný, jinak nejstarší otevřený.
  const povinnosti = useMemo(() => {
    if (!fin.data) return null;
    const mesice = Array.from({ length: 13 }, (_, i) => posunMesic(tento, i - 12));
    return sestavPovinnosti({ ...fin.data, nastaveni: fin.data.nastaveni.filter((n) => n.serviceId === cil.serviceId) }, mesice, dnes)
      // Jen otevřené měsíce (+ výslovně zadaný): zaplacený měsíc se znovu platit nedá.
      .filter((p) => p.stav !== "bez_povinnosti" && p.stav !== "nedostupne" && (p.zbyva > 0 || p.obdobi === cil.obdobi));
  }, [fin.data, cil.serviceId, cil.obdobi, tento, dnes]);
  const [volba, setVolba] = useState<string | null>(null);
  const vychozi = useMemo(() => {
    if (!povinnosti) return null;
    const zadany = cil.obdobi ? povinnosti.find((p) => p.obdobi === cil.obdobi) : null;
    const otevrena = povinnosti.filter((p) => p.zbyva > 0).sort((a, b) => (a.obdobi < b.obdobi ? -1 : 1))[0];
    return (zadany ?? otevrena ?? povinnosti.find((p) => p.obdobi === tento) ?? null)?.klic ?? null;
  }, [povinnosti, cil.obdobi, tento]);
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
          <h2 id="zapis-nadpis">Zapsat přijatou platbu</h2>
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
                    {povinnosti.map((p) => <option key={p.klic} value={p.klic}>{p.obdobi}{p.faktura ? ` · faktura ${p.faktura.cislo}` : ""} · {POPIS_POVINNOSTI[p.stav].toLowerCase()}{p.zbyva > 0 ? ` · zbývá ${kc(p.zbyva)}` : ""}</option>)}
                  </select>
                </label>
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
  // Ruční evidence má jeden záznam na měsíc: k částečně zapsanému měsíci druhý zápis nejde (doplatek = oprava / faktura).
  const nelze = !pov.faktura && pov.uhrazeno > 0 ? "Za tento měsíc už je v evidenci zapsaná částečná platba. Ruční evidence má jeden záznam na měsíc – doplatek zapište opravou v Platby → Původní evidence, nebo vystavte fakturu (ta umí víc úhrad)." : null;
  const chyba = nelze ?? zkontroluj({ castka: castkaCislo, prijato }, dnes);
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
  return (
    <form className="ow-dialog-form" onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
                {(
                  <dl className="ow-fakta ow-fakta-uzke">
                    <div><dt>Stav</dt><dd><Stav ton={TON_POVINNOSTI[pov.stav]}>{POPIS_POVINNOSTI[pov.stav]}</Stav></dd></div>
                    <div><dt>Očekáváno</dt><dd className="ow-num">{pov.ocekavano !== null ? kc(pov.ocekavano) : "–"}{pov.splatnost ? <span className="ow-dim"> · splatnost {datum(pov.splatnost)}</span> : null}</dd></div>
                    {pov.uhrazeno > 0 && <div><dt>Už uhrazeno</dt><dd className="ow-num">{kc(pov.uhrazeno)}</dd></div>}
                    <div><dt>Zapíše se do</dt><dd>{pov.faktura ? `úhrady faktury ${pov.faktura.cislo} (částečná i přeplatek do kreditu)` : "ruční evidence plateb (jeden záznam na měsíc)"}</dd></div>
                  </dl>
                )}
                {pov?.nahlasenoAt && pov.zbyva > 0 && (
                  <p className="ow-hlaska" data-ton="pozor">Servis {datum(pov.nahlasenoAt)} nahlásil „Zaplaceno“. To není přijatá platba – zapište ji, až peníze uvidíte na účtu.</p>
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
                {pov && !pov.faktura && pov.ocekavano !== null && castkaCislo > 0 && castkaCislo !== pov.ocekavano && !chyba && (
                  <p className="ow-hlaska" data-ton="pozor">{castkaCislo < pov.ocekavano ? `Částka je nižší než očekávaných ${kc(pov.ocekavano)} – měsíc bude „Částečně“.` : `Částka je vyšší než očekávaných ${kc(pov.ocekavano)}. Ruční evidence přeplatek do kreditu nepřevádí.`}</p>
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
