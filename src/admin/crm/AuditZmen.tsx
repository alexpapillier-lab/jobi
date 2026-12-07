/**
 * Obchod › Audit změn: Owner Audit Trail (kdo, kdy, servis, typ změny, před/po, důvod).
 * Záznamy nikdo neupravuje ani nemaže. Vrátit jde jen bezpečné změny CRM profilu
 * a zájemce, a jen dokud se pole od té doby nezměnila (hlídá databáze).
 *
 * API: <AuditZmen cesta=… souhrny=… /> (filtr servisu v adrese: ?s=<service_id>)
 */
import { useEffect, useMemo, useState } from "react";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Prazdno, Skelet } from "../ui";
import { popisAuditu, type AuditZaznam } from "./model";
import { nactiAudit, useCrm, useVerzeCrm, vratZmenu, type Vysledek } from "./data";
import { Dialog, Pole, StavCrm, VysledekZapisu } from "./prvky";
import { useKlic } from "./pomocne";

const ENTITY = [
  { id: "crm_zakaznik", nazev: "CRM profil" }, { id: "crm_zajemce", nazev: "Zájemci" }, { id: "crm_kontakt", nazev: "Kontakty" },
  { id: "crm_poznamka", nazev: "Poznámky" }, { id: "crm_ukol", nazev: "Úkoly" }, { id: "crm_prilezitost", nazev: "Příležitosti" },
];

export function AuditZmen({ cesta, souhrny }: { cesta: Cesta; souhrny: SouhrnServisu[] }) {
  const crm = useCrm();
  const verze = useVerzeCrm();
  const p = cesta.parametry ?? {};
  const entita = ENTITY.some((e) => e.id === p.entita) ? p.entita : null;
  const servis = p.s ?? null;
  const klicFiltru = `${entita ?? ""}|${servis ?? ""}|${verze}`;
  const [nacteno, setZaznamy] = useState<{ klic: string; seznam: AuditZaznam[] } | null>(null);
  const zaznamy = nacteno?.klic === klicFiltru ? nacteno.seznam : null;
  const [vracene, setVracene] = useState<Set<number>>(new Set());
  const [chyba, setChyba] = useState<string | null>(null);
  const [dalsi, setDalsi] = useState(true);
  const [nacitam, setNacitam] = useState(false);
  const [vratit, setVratit] = useState<AuditZaznam | null>(null);
  const nazvy = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);
  const zajemci = useMemo(() => new Map(crm.zajemci.map((z) => [z.id, z.nazev])), [crm.zajemci]);
  const LIMIT = 100;

  useEffect(() => {
    let zije = true;
    nactiAudit({ entita, serviceId: servis, limit: LIMIT }).then((r) => { if (zije) { setZaznamy({ klic: `${entita ?? ""}|${servis ?? ""}|${verze}`, seznam: r.zaznamy }); setVracene(r.vracene); setDalsi(r.zaznamy.length === LIMIT); setChyba(null); } }, (e: unknown) => { if (zije) setChyba(e instanceof Error ? e.message : String(e)); });
    return () => { zije = false; };
  }, [entita, servis, verze]);

  const starsi = async () => {
    if (!zaznamy?.length) return;
    setNacitam(true);
    try {
      const r = await nactiAudit({ entita, serviceId: servis, limit: LIMIT, predId: zaznamy[zaznamy.length - 1].id });
      setZaznamy({ klic: klicFiltru, seznam: [...zaznamy, ...r.zaznamy] }); setVracene(new Set([...vracene, ...r.vracene])); setDalsi(r.zaznamy.length === LIMIT);
    } catch (e) { setChyba(e instanceof Error ? e.message : String(e)); }
    setNacitam(false);
  };

  return (
    <>
      <div className="ow-head">
        <div><h1>Audit změn</h1><p className="ow-dim" style={{ margin: "2px 0 0" }}>Každý zápis Owneru do CRM: kdo, kdy, co se změnilo a proč. Záznamy nejdou upravit ani smazat.</p></div>
      </div>
      <StavCrm nenasazeno={crm.nenasazeno} chyba={null} obnov={() => void crm.obnov()} />
      <div className="ow-lista">
        <select className="ow-input" aria-label="Typ záznamu" value={entita ?? ""} onChange={(e) => nastavParametry(cesta, { entita: e.target.value || null })}>
          <option value="">Všechny typy</option>
          {ENTITY.map((e) => <option key={e.id} value={e.id}>{e.nazev}</option>)}
        </select>
        <select className="ow-input" aria-label="Servis" value={servis ?? ""} onChange={(e) => nastavParametry(cesta, { s: e.target.value || null })}>
          <option value="">Všechny servisy</option>
          {souhrny.slice().sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")).map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}
        </select>
      </div>
      {chyba ? <p className="ow-hlaska" data-ton="problem">{chyba}</p>
        : !zaznamy ? <div className="ow-box"><div className="ow-row"><Skelet sirka={240} /></div></div>
        : zaznamy.length === 0 ? <div className="ow-box"><Prazdno nadpis="Žádné záznamy">Audit se plní zápisy v Obchodu a CRM profilech.</Prazdno></div>
        : (
          <div className="ow-box crm-audit">
            {zaznamy.map((a) => {
              const popis = popisAuditu(a);
              const lzeVratit = a.vratitelne && !vracene.has(a.id) && a.akce !== "vraceni";
              const cil = a.serviceId ? { text: nazvy.get(a.serviceId) ?? `servis ${a.serviceId.slice(0, 8)}`, href: sestavHash({ sekce: "servisy", servis: a.serviceId, zalozka: "crm" }) }
                : a.zajemceId ? { text: zajemci.get(a.zajemceId) ?? "archivovaný zájemce", href: sestavHash({ sekce: "obchod", cast: "zajemci", parametry: { z: a.zajemceId, faze: "vse" } }) } : null;
              return (
                <details key={a.id} className="crm-audit-radek">
                  <summary>
                    <span className="ow-row-text" data-zalom>
                      <b>{popis.nazev}{cil && <> · <a className="crm-odkaz-tucny" href={cil.href} onClick={(e) => e.stopPropagation()}>{cil.text}</a></>}</b>
                      <small>{new Date(a.at).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" })} · {a.kdoEmail ?? "systém"}{a.duvod ? ` · důvod: ${a.duvod}` : ""}</small>
                    </span>
                    {vracene.has(a.id) && <span className="ow-stitek">vráceno</span>}
                    {lzeVratit && <button type="button" className="ow-btn" data-maly onClick={(e) => { e.preventDefault(); setVratit(a); }}>Vrátit</button>}
                  </summary>
                  {popis.zmeny.length ? (
                    <table className="crm-zmeny">
                      <thead><tr><th>Pole</th><th>Před</th><th>Po</th></tr></thead>
                      <tbody>{popis.zmeny.map((z) => <tr key={z.pole}><td>{z.pole}</td><td>{z.puvodni || "–"}</td><td>{z.nove || "–"}</td></tr>)}</tbody>
                    </table>
                  ) : <p className="crm-menu-text" style={{ padding: "0 14px 10px" }}>Bez podrobností (osobní údaje a texty poznámek se do auditu neukládají).</p>}
                </details>
              );
            })}
            {dalsi && <button type="button" className="ow-btn ow-vic" disabled={nacitam} onClick={() => void starsi()}>{nacitam ? "Načítám…" : "Starší záznamy"}</button>}
          </div>
        )}
      {vratit && <VraceniZmeny a={vratit} onZavrit={() => setVratit(null)} />}
    </>
  );
}

function VraceniZmeny({ a, onZavrit }: { a: AuditZaznam; onZavrit: () => void }) {
  const [duvod, setDuvod] = useState("");
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const popis = popisAuditu(a);
  return (
    <Dialog nadpis="Vrátit změnu" popis="Vrátí pole na původní hodnoty. Vrácení se zapíše jako nový záznam auditu." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!duvod.trim()} onClick={async () => { const r = await vratZmenu(a.id, duvod.trim(), klic); setV(r); if (r.ok) onZavrit(); }}>Vrátit změnu</button></>}>
      <ul className="crm-vycet">{popis.zmeny.map((z) => <li key={z.pole}><b>{z.pole}</b>: {z.nove || "–"} → {z.puvodni || "–"}</li>)}</ul>
      <Pole nazev="Důvod *"><input className="ow-input" autoFocus maxLength={500} value={duvod} onChange={(e) => setDuvod(e.target.value)} /></Pole>
      <p className="crm-napoveda">Pokud se pole od té doby znovu změnila, databáze vrácení odmítne – nic se nepřepíše.</p>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}
