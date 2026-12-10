/**
 * Doložený příjem provize (tabulka provize_prijmy).
 * Značka „vyplaceno“ ve vyúčtování není důkaz příjmu – do přijatých příjmů jde provize až se zápisem,
 * kdy a jak peníze přišly. Víc zápisů k jednomu vyúčtování = částečné přijetí. Zápis nejde přepsat,
 * jen zrušit s důvodem (zůstává v historii). Provize přijatá fakturou Jobi se do příjmů nepřičítá podruhé.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { datum, kc } from "../format";
import { novyKlic } from "../../lib/fakturyJobi";
import { Stav } from "../ui";
import type { Faktura } from "../finance/model";
import { POPIS_STAVU_PROVIZE, prijmyPodleVyuctovani, stavVyuctovani, type ProvizePrijem, type Vyuctovani } from "./model";
import { prijmoutProvizi, zrusitPrijemProvize, type EkonomikaData } from "./data";
import { Info } from "./prvky";

const dnesIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const cisloZ = (t: string): number => { const s = t.replace(/\s/g, "").replace(",", "."); return s ? Number(s) : NaN; };
const ZDROJ: Record<ProvizePrijem["zdroj"], string> = { ucet: "na účet", hotove: "hotově", faktura: "fakturou Jobi" };

export function ProvizePrijmy({ ek, faktury, nazvy, interni, obnov, dnes, serviceId, nadpis = "Provize k doložení" }: {
  ek: EkonomikaData; faktury: readonly Faktura[]; nazvy: ReadonlyMap<string, string>; interni: ReadonlySet<string>; obnov: () => void; dnes: Date;
  /** Jen vyúčtování jednoho servisu (obrazovka Provize). */
  serviceId?: string; nadpis?: string;
}) {
  const [vse, setVse] = useState(false);
  const [dialog, setDialog] = useState<Vyuctovani | null>(null);
  const radky = useMemo(() => {
    // Příjmy po vyúčtováních jedním průchodem (dřív dva filtry přes všechny příjmy pro každé vyúčtování).
    const prijmyPodle = prijmyPodleVyuctovani(ek.prijmyProvizi);
    return ek.vyuctovani.filter((v) => !serviceId || v.serviceId === serviceId).map((v) => { const prijmy = prijmyPodle.get(v.id) ?? []; return { v, ...stavVyuctovani(v, prijmy), prijmy }; })
    .sort((a, b) => (a.stav === "prijato" ? 1 : 0) - (b.stav === "prijato" ? 1 : 0) || (interni.has(a.v.serviceId) ? 1 : 0) - (interni.has(b.v.serviceId) ? 1 : 0) || b.v.createdAt.localeCompare(a.v.createdAt));
  }, [ek, interni, serviceId]);
  const otevrene = radky.filter((r) => r.stav !== "prijato");
  const zobrazit = vse ? radky : otevrene.slice(0, 8);
  const zbyva = otevrene.filter((r) => !interni.has(r.v.serviceId)).reduce((s, r) => s + r.zbyva, 0);
  if (ek.nenasazeno.includes("provize_prijmy")) return null;

  return (
    <section className="ek-karta ek-s12" id="ek-provize">
      <div className="ek-karta-hlava">
        <h2>{nadpis}</h2>
        <span>{otevrene.length ? `${otevrene.length} vyúčtování · externí zbývá ${kc(zbyva)}` : "vše doloženo"}</span>
        <span className="ek-vpravo"><Info nadpis="Doložený příjem provize" vpravo>
          <p>Značka „vyplaceno“ ve vyúčtování příjmem není – nastavuje se ručně a neříká kdy ani kolik. Do přijatých příjmů jde provize až se zápisem přijetí.</p>
          <p>Částečné přijetí = víc zápisů. Zápis nejde přepsat; chybný zrušte s důvodem a zapište znovu.</p>
          <p>Provize zaplacená fakturou Jobi je už v platbách faktur – v příjmech se ukáže jen jednou.</p>
        </Info></span>
      </div>
      {radky.length === 0 ? <div className="ek-prazdno"><b>Zatím žádná vyúčtování provizí</b>Vyúčtování vznikají v kroku 2 na obrazovce Provize.</div> : (
        <div className="ek-tab-obal">
          <table className="ow-tabulka ek-tab" data-husta data-karty>
            <thead><tr><th>Vyúčtování</th>{!serviceId && <th>Servis</th>}<th className="r">Vyúčtováno</th><th className="r">Přijato</th><th className="r">Zbývá</th><th>Stav</th><th /></tr></thead>
            <tbody>
              {zobrazit.map((r) => (
                <tr key={r.v.id}>
                  <td><b>{r.v.oznaceni}</b><span className="ek-pod">{datum(r.v.createdAt)}{r.v.vyplacenoAt ? " · značka „vyplaceno“" : ""}</span></td>
                  {!serviceId && <td data-k="Servis">{nazvy.get(r.v.serviceId) ?? "?"}{interni.has(r.v.serviceId) && <span className="ek-pod">interní – mimo výsledek</span>}</td>}
                  <td className="r" data-k="Vyúčtováno">{kc(r.v.soucetProvize)}</td>
                  <td className="r" data-k="Přijato">{r.prijato ? kc(r.prijato) : "–"}{r.prijmy.filter((p) => !p.zruseno).map((p) => <span key={p.id} className="ek-pod">{datum(p.prijato)} {ZDROJ[p.zdroj]}</span>)}</td>
                  <td className="r" data-k="Zbývá">{r.zbyva ? kc(r.zbyva) : "–"}</td>
                  <td data-k="Stav"><Stav ton={r.stav === "prijato" ? "ok" : r.stav === "castecne" ? "pozor" : "klid"}>{POPIS_STAVU_PROVIZE[r.stav]}</Stav></td>
                  <td className="r ek-karta-akce"><button type="button" className="ow-btn" data-maly onClick={() => setDialog(r.v)}>{r.stav === "prijato" ? "Historie" : "Zapsat přijetí"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {radky.length > 8 || (!vse && radky.length > otevrene.length) ? (
        <div className="ek-karta-pata"><span>{vse ? `Všech ${radky.length} vyúčtování` : `Nedoložená vyúčtování: ${Math.min(8, otevrene.length)} z ${otevrene.length}, externí první`}</span><button type="button" className="ow-btn" data-tichy data-maly onClick={() => setVse((x) => !x)}>{vse ? "Jen nedoložená" : "Zobrazit vše"}</button></div>
      ) : null}
      {dialog && <DialogPrijeti v={dialog} prijmy={ek.prijmyProvizi.filter((p) => p.vyuctovaniId === dialog.id)} faktury={faktury.filter((f) => f.serviceId === dialog.serviceId && f.stav !== "stornovana")} nazev={nazvy.get(dialog.serviceId) ?? ""} dnes={dnes} zavri={() => setDialog(null)} hotovo={obnov} />}
    </section>
  );
}

function DialogPrijeti({ v, prijmy, faktury, nazev, dnes, zavri, hotovo }: { v: Vyuctovani; prijmy: ProvizePrijem[]; faktury: Faktura[]; nazev: string; dnes: Date; zavri: () => void; hotovo: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  const s = stavVyuctovani(v, prijmy);
  const [castka, setCastka] = useState(s.zbyva ? String(s.zbyva).replace(".", ",") : "");
  const [prijato, setPrijato] = useState(dnesIso(dnes));
  // Provize se na účet nevyplácí: nový zápis jen hotově nebo fakturou Jobi (stará data „na účet“ se dál zobrazí).
  const [zdroj, setZdroj] = useState<ProvizePrijem["zdroj"]>("hotove");
  const [fakturaId, setFakturaId] = useState("");
  const [poznamka, setPoznamka] = useState("");
  const [klic] = useState(() => novyKlic());
  const [odesilam, setOdesilam] = useState(false);
  const zamek = useRef(false);
  const [vysledek, setVysledek] = useState<{ ok: boolean; zprava: string } | null>(null);
  const [rusim, setRusim] = useState<{ id: string; duvod: string } | null>(null);
  const c = cisloZ(castka);
  const chyba = !Number.isFinite(c) || c <= 0 ? "Zadejte přijatou částku větší než 0."
    : Math.round(c * 100) !== c * 100 ? "Nejvýš na haléře."
    : !prijato || prijato > dnesIso(dnes) ? "Datum přijetí nesmí být v budoucnu."
    : zdroj === "faktura" && !fakturaId ? "Vyberte fakturu, kterou provize přišla."
    : null;
  const preplatek = !chyba && c > s.zbyva + 0.005;
  const hotovoOk = vysledek?.ok === true;

  const odeslat = async () => {
    if (chyba || zamek.current) return;
    zamek.current = true; setOdesilam(true);
    const r = await prijmoutProvizi({ vyuctovaniId: v.id, prijato, castka: c, zdroj, fakturaId: zdroj === "faktura" ? fakturaId : null, poznamka: poznamka.trim() || null, klic });
    setVysledek(r); setOdesilam(false);
    if (r.ok) hotovo(); else zamek.current = false;
  };
  const zrusit = async () => {
    if (!rusim || rusim.duvod.trim().length < 3 || zamek.current) return;
    zamek.current = true; setOdesilam(true);
    const r = await zrusitPrijemProvize(rusim.id, rusim.duvod.trim());
    setVysledek(r); setOdesilam(false); zamek.current = false;
    if (r.ok) { setRusim(null); hotovo(); }
  };

  return (
    <dialog ref={ref} className="ow-dialog" data-siroky aria-labelledby="provize-nadpis" onClose={zavri} onCancel={(e) => { if (odesilam) e.preventDefault(); }}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava">
          <h2 id="provize-nadpis">Přijetí provize {v.oznaceni}</h2>
          <Stav ton={s.stav === "prijato" ? "ok" : s.stav === "castecne" ? "pozor" : "klid"}>{POPIS_STAVU_PROVIZE[s.stav]}</Stav>
          <button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} disabled={odesilam} aria-label="Zavřít" style={{ marginLeft: "auto" }}>✕</button>
        </div>
        <form className="ow-dialog-telo" onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
          <p className="ow-hlaska">{nazev} · vyúčtováno {kc(v.soucetProvize)} · přijato {kc(s.prijato)} · zbývá <b>{kc(s.zbyva)}</b>. Zapisujete jen, co se stalo – nic se neodesílá ani nefakturuje.</p>
          {prijmy.length > 0 && (
            <div className="ek-hist">
              {prijmy.map((p) => (
                <div key={p.id} className="ek-hist-radek">
                  <span>{datum(p.prijato)}</span>
                  <b style={p.zruseno ? { textDecoration: "line-through", color: "var(--ow-faint)" } : undefined}>{kc(p.castka)}</b>
                  <span>{ZDROJ[p.zdroj]}{p.zruseno ? " · zrušeno" : ""}{p.poznamka ? ` · ${p.poznamka}` : ""}</span>
                  {!p.zruseno && !hotovoOk && rusim?.id !== p.id && <button type="button" className="ow-btn" data-tichy data-maly onClick={() => setRusim({ id: p.id, duvod: "" })}>Zrušit…</button>}
                </div>
              ))}
            </div>
          )}
          {rusim && (
            <div className="ow-hlaska" data-ton="pozor">
              <label className="ek-pole"><span>Důvod zrušení zápisu (zůstane v historii)</span><input className="ow-input" value={rusim.duvod} onChange={(e) => setRusim({ ...rusim, duvod: e.target.value })} maxLength={500} autoFocus placeholder="např. chybná částka, platba patřila jinému vyúčtování" /></label>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" className="ow-btn" data-maly onClick={() => setRusim(null)} disabled={odesilam}>Ponechat</button>
                <button type="button" className="ow-btn" data-maly onClick={() => void zrusit()} disabled={odesilam || rusim.duvod.trim().length < 3}>Zrušit zápis</button>
              </div>
            </div>
          )}
          {s.zbyva > 0 && !hotovoOk && !rusim && (
            <div className="ek-form-mriz">
              <label className="ek-pole s2"><span>Přijatá částka (Kč)</span><input className="ow-input" inputMode="decimal" value={castka} onChange={(e) => setCastka(e.target.value)} autoFocus /></label>
              <label className="ek-pole s2"><span>Přijato dne</span><input className="ow-input" type="date" value={prijato} max={dnesIso(dnes)} onChange={(e) => setPrijato(e.target.value)} /></label>
              <label className="ek-pole s2"><span>Způsob</span>
                <select className="ow-input" value={zdroj} onChange={(e) => setZdroj(e.target.value as ProvizePrijem["zdroj"])}>
                  <option value="hotove">Hotově</option><option value="faktura">Fakturou Jobi</option>
                </select>
              </label>
              {zdroj === "faktura" && (
                <label className="ek-pole s6"><span>Faktura, kterou provize přišla</span>
                  <select className="ow-input" value={fakturaId} onChange={(e) => setFakturaId(e.target.value)}>
                    <option value="">Vyberte fakturu…</option>
                    {faktury.map((f) => <option key={f.id} value={f.id}>{f.cislo} · {kc(f.castka)} · {f.stav}</option>)}
                  </select>
                  <small>Částka je už v platbách faktury – v příjmech Ekonomiky se ukáže jen jednou, jako provize.</small>
                </label>
              )}
              <label className="ek-pole s6"><span>Poznámka (nepovinné)</span><input className="ow-input" value={poznamka} onChange={(e) => setPoznamka(e.target.value)} maxLength={1000} placeholder="např. VS, číslo výpisu" /></label>
            </div>
          )}
          {preplatek && <p className="ow-hlaska" data-ton="pozor">Částka je vyšší než zbývá ({kc(s.zbyva)}). Zkontrolujte, zda platba nepatří i jinému vyúčtování.</p>}
          {chyba && castka !== "" && s.zbyva > 0 && !hotovoOk && !rusim && <p className="ow-hlaska" data-ton="problem" role="alert">{chyba}</p>}
          {vysledek && <p className="ow-hlaska" data-ton={vysledek.ok ? "ok" : "problem"} role="status">{vysledek.zprava}</p>}
          <div className="ow-dialog-pata">
            {hotovoOk || s.zbyva <= 0 || rusim ? <button type="button" className="ow-btn" data-hlavni onClick={zavri} disabled={odesilam}>Hotovo</button> : (
              <>
                <button type="button" className="ow-btn" onClick={zavri} disabled={odesilam}>Zrušit</button>
                <button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam}>{odesilam ? "Ukládám…" : `Zapsat přijetí${!chyba ? ` ${kc(c)}` : ""}`}</button>
              </>
            )}
          </div>
        </form>
      </div>
    </dialog>
  );
}
