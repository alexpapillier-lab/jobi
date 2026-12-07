/**
 * Obchod → Zájemci: firmy bez servisu v Jobi a obchodní pipeline (Kanban i tabulka).
 * Změna fáze je jen obchodní evidence – nemění tarif, nároky, platby ani oprávnění.
 * Propojení se servisem je výslovná akce s kontrolou duplicit; nic se neslučuje samo.
 */
import { useEffect, useMemo, useState } from "react";
import type { SouhrnServisu } from "../prehled";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { kc } from "../format";
import { Ikona, Prazdno, Skelet, Stav } from "../ui";
import {
  FAZE, NAZEV_FAZE, NAZEV_ZDROJE, RAZENI_ZAJEMCU, TON_FAZE, ZDROJE, denPraha, filtrujZajemce, jeOtevrenaFaze, mozneDuplicity, seradZajemce, souhrnPipeline,
  type Faze, type RazeniZajemcu, type Zajemce, type Zdroj,
} from "./model";
import { archivujZajemce, duplicityZajemce, odpojZajemce, propojZajemce, ulozZajemce, useCrm, type DataZajemce, type Vysledek } from "./data";
import { Dialog, Pole, StavCrm, VysledekZapisu } from "./prvky";
import { datumCz, nebo, useKlic } from "./pomocne";
import { Kontakty } from "./Kontakty";
import { PoznamkyUkoly } from "./PoznamkyUkoly";
import { UlozenePohledy } from "./UlozenePohledy";

export function Zajemci({ cesta, souhrny }: { cesta: Cesta; souhrny: SouhrnServisu[] }) {
  const crm = useCrm();
  const p = cesta.parametry ?? {};
  const dnes = denPraha(new Date());
  const zobrazeni = p.zobrazeni === "tabulka" ? "tabulka" : "kanban";
  const faze = (p.faze === "vse" || FAZE.some((f) => f.id === p.faze) ? p.faze : "otevrene") as Faze | "otevrene" | "vse";
  const zdroj = ZDROJE.some((z) => z.id === p.zdroj) ? (p.zdroj as Zdroj) : null;
  const razeni = (RAZENI_ZAJEMCU as readonly string[]).includes(p.razeni) ? (p.razeni as RazeniZajemcu) : "termin";
  const sestupne = p.smer === "dolu";
  // ⌘K akce „Nový zájemce“ otevře formulář přes ?novy=1.
  const [novyStav, setNovy] = useState(false);
  const novy = novyStav || !!p.novy;

  const souhrn = useMemo(() => souhrnPipeline(crm.zajemci, dnes), [crm.zajemci, dnes]);
  const videt = useMemo(() => seradZajemce(filtrujZajemce(crm.zajemci, { q: p.q, faze, zdroj, poTerminu: p.termin === "po" }, dnes), razeni, sestupne), [crm.zajemci, p.q, faze, zdroj, p.termin, dnes, razeni, sestupne]);
  const hlavniKontakt = useMemo(() => new Map(crm.kontakty.filter((k) => k.zajemceId && k.hlavni).map((k) => [k.zajemceId!, k])), [crm.kontakty]);
  const otevreny = p.z ? crm.zajemci.find((z) => z.id === p.z) : undefined;
  const nazevServisu = useMemo(() => new Map(souhrny.map((s) => [s.id, s.nazev])), [souhrny]);
  const sloupce = faze === "vse" ? FAZE.map((f) => f.id) : faze === "otevrene" ? FAZE.filter((f) => f.otevrena).map((f) => f.id) : [faze];

  const [presun, setPresun] = useState<{ z: Zajemce; faze: Faze } | null>(null);
  const [chybaPresunu, setChybaPresunu] = useState<string | null>(null);
  const [klicPresunu, novyKlicPresunu] = useKlic();
  const zmenFazi = async (z: Zajemce, f: Faze) => {
    if (z.faze === f) return;
    if (f === "neuspesna") { setPresun({ z, faze: f }); return; }
    const v = await ulozZajemce(z.id, { faze: f }, z.verze, false, klicPresunu);
    novyKlicPresunu();
    setChybaPresunu(v.ok ? null : v.zprava);
  };

  return (
    <>
      <div className="ow-head">
        <div>
          <h1>Zájemci</h1>
          <p className="ow-dim" style={{ margin: "2px 0 0" }}>Firmy, které zatím nemají servis v Jobi. Fáze je jen obchodní evidence – tarif, nároky ani platby nemění.</p>
        </div>
        <div className="ow-head-akce"><button type="button" className="ow-btn" data-hlavni onClick={() => setNovy(true)}>Nový zájemce</button></div>
      </div>
      <StavCrm nenasazeno={crm.nenasazeno} chyba={crm.chyba} obnov={() => void crm.obnov()} />

      <div className="crm-souhrn" aria-label="Souhrn pipeline">
        <div><span>Otevřené příležitosti</span><b className="ow-num">{crm.nacteno ? souhrn.otevrenych : <Skelet sirka={30} />}</b></div>
        <div title="Součet očekávané měsíční hodnoty otevřených zájemců. Je to odhad – nikdy se nezapočítává do MRR."><span>Očekávaná hodnota</span><b className="ow-num">{crm.nacteno ? `${kc(souhrn.potencial)}/měs.` : <Skelet sirka={80} />}</b><small>odhad, není MRR</small></div>
        <div><span>Po termínu dalšího kroku</span><b className="ow-num" data-ton={souhrn.poTerminu ? "pozor" : undefined}>{crm.nacteno ? souhrn.poTerminu : <Skelet sirka={30} />}</b>{souhrn.poTerminu > 0 && <button type="button" className="ow-odkaz crm-odkaz" onClick={() => nastavParametry(cesta, { termin: p.termin === "po" ? null : "po" })}>{p.termin === "po" ? "zobrazit vše" : "zobrazit"}</button>}</div>
      </div>

      <div className="ow-lista">
        <div className="ow-segment" role="group" aria-label="Zobrazení">
          <button type="button" aria-pressed={zobrazeni === "kanban"} onClick={() => nastavParametry(cesta, { zobrazeni: null })}>Kanban</button>
          <button type="button" aria-pressed={zobrazeni === "tabulka"} onClick={() => nastavParametry(cesta, { zobrazeni: "tabulka" })}>Tabulka</button>
        </div>
        <select className="ow-input" aria-label="Fáze" value={faze} onChange={(e) => nastavParametry(cesta, { faze: e.target.value === "otevrene" ? null : e.target.value })}>
          <option value="otevrene">Otevřené fáze</option>
          <option value="vse">Všechny fáze</option>
          {FAZE.map((f) => <option key={f.id} value={f.id}>{f.nazev}</option>)}
        </select>
        <select className="ow-input" aria-label="Zdroj" value={zdroj ?? ""} onChange={(e) => nastavParametry(cesta, { zdroj: e.target.value || null })}>
          <option value="">Všechny zdroje</option>
          {ZDROJE.map((z) => <option key={z.id} value={z.id}>{z.nazev}</option>)}
        </select>
        <input className="ow-input" type="search" value={p.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} placeholder="Hledat název, IČO, město…" aria-label="Hledat zájemce" />
        <UlozenePohledy oblast="zajemci" cesta={cesta} />
        <span className="ow-lista-pocet">{crm.nacteno ? `${videt.length} zájemců` : ""}</span>
      </div>
      {chybaPresunu && <p className="ow-hlaska" data-ton="problem" role="alert">{chybaPresunu}</p>}

      {!crm.nacteno ? <div className="ow-box"><div className="ow-row"><Skelet sirka={240} /></div></div>
        : crm.zajemci.length === 0 && !crm.nenasazeno ? <div className="ow-box"><Prazdno nadpis="Zatím žádný zájemce">Založte prvního tlačítkem Nový zájemce. Zájemce je firma, která ještě nemá servis v Jobi.</Prazdno></div>
        : zobrazeni === "kanban" ? (
          <div className="crm-kanban" data-sloupcu={sloupce.length}>
            {sloupce.map((f) => {
              const karty = videt.filter((z) => z.faze === f);
              const suma = karty.reduce((a, z) => a + (z.hodnotaMesicne ?? 0), 0);
              return (
                <section key={f} className="crm-sloupec" aria-label={NAZEV_FAZE[f]}
                  onDragOver={(e) => { e.preventDefault(); e.currentTarget.setAttribute("data-nad", ""); }}
                  onDragLeave={(e) => e.currentTarget.removeAttribute("data-nad")}
                  onDrop={(e) => { e.preventDefault(); e.currentTarget.removeAttribute("data-nad"); const z = crm.zajemci.find((x) => x.id === e.dataTransfer.getData("text/plain")); if (z) void zmenFazi(z, f); }}>
                  <header><Stav ton={TON_FAZE[f]}>{NAZEV_FAZE[f]}</Stav><small className="ow-num">{karty.length}{suma ? ` · ${kc(suma)}` : ""}</small></header>
                  {karty.map((z) => {
                    const k = hlavniKontakt.get(z.id);
                    const pozde = !!z.termin && z.termin < dnes && jeOtevrenaFaze(z.faze);
                    return (
                      <a key={z.id} className="crm-karta" draggable href={sestavHash({ ...cesta, parametry: { ...p, z: z.id } })}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", z.id); e.dataTransfer.effectAllowed = "move"; }}>
                        <b>{z.nazev}</b>
                        {(k || z.mesto) && <small>{[k?.jmeno, z.mesto].filter(Boolean).join(" · ")}</small>}
                        {z.dalsiKrok && <span className="crm-krok">{z.dalsiKrok}</span>}
                        <span className="crm-karta-pata">
                          {z.termin ? <span data-ton={pozde ? "problem" : undefined}>{pozde ? "po termínu " : ""}{datumCz(z.termin)}</span> : <span className="ow-dim">bez termínu</span>}
                          {z.hodnotaMesicne !== null && <span className="ow-num">{kc(z.hodnotaMesicne)}</span>}
                        </span>
                        {z.serviceId && <span className="ow-stitek">má servis</span>}
                      </a>
                    );
                  })}
                  {karty.length === 0 && <div className="crm-sloupec-prazdno">Nic</div>}
                </section>
              );
            })}
          </div>
        ) : (
          <TabulkaZajemcu videt={videt} cesta={cesta} razeni={razeni} sestupne={sestupne} kontakty={hlavniKontakt} dnes={dnes} />
        )}

      {novy && <NovyZajemce zajemci={crm.zajemci} souhrny={souhrny} onZavrit={(id) => { setNovy(false); nastavParametry(cesta, { novy: null, ...(id ? { z: id } : {}) }); }} />}
      {otevreny && <DetailZajemce z={otevreny} souhrny={souhrny} nazevServisu={nazevServisu} onZavrit={() => nastavParametry(cesta, { z: null })} onFaze={(f) => void zmenFazi(otevreny, f)} />}
      {p.z && crm.nacteno && !otevreny && <Dialog nadpis="Zájemce nenalezen" onZavrit={() => nastavParametry(cesta, { z: null })}><p className="ow-dim" style={{ margin: 0 }}>Mohl být archivován, nebo adresa neodpovídá žádnému zájemci.</p></Dialog>}
      {presun && <DuvodNeuspechu z={presun.z} onZavrit={() => setPresun(null)} />}
    </>
  );
}

function Th({ id, nazev, vpravo, cesta, razeni, sestupne }: { id: RazeniZajemcu; nazev: string; vpravo?: boolean; cesta: Cesta; razeni: RazeniZajemcu; sestupne: boolean }) {
  return (
    <th className={vpravo ? "ow-vpravo" : undefined} data-sloupec={id} aria-sort={razeni === id ? (sestupne ? "descending" : "ascending") : undefined}>
      <button type="button" onClick={() => nastavParametry(cesta, { razeni: id === "termin" ? null : id, smer: razeni === id && !sestupne ? "dolu" : null })}>{nazev}{razeni === id && <span aria-hidden="true">{sestupne ? "↓" : "↑"}</span>}</button>
    </th>
  );
}

function TabulkaZajemcu({ videt, cesta, razeni, sestupne, kontakty, dnes }: { videt: Zajemce[]; cesta: Cesta; razeni: RazeniZajemcu; sestupne: boolean; kontakty: Map<string, { jmeno: string }>; dnes: string }) {
  const p = cesta.parametry ?? {};
  const r = { cesta, razeni, sestupne };
  if (videt.length === 0) return <div className="ow-box"><Prazdno nadpis="Nic neodpovídá filtru">Zkuste jinou fázi nebo hledání.</Prazdno></div>;
  return (
    <div className="ow-tabulka-obal">
      <table className="ow-tabulka crm-tabulka">
        <thead><tr><Th {...r} id="nazev" nazev="Zájemce" /><Th {...r} id="faze" nazev="Fáze" /><th data-sloupec="kontakt">Kontakt</th><th data-sloupec="zdroj">Zdroj</th><th data-sloupec="krok">Další krok</th><Th {...r} id="termin" nazev="Termín" /><Th {...r} id="hodnota" nazev="Hodnota/měs." vpravo /></tr></thead>
        <tbody>
          {videt.map((z) => {
            const pozde = !!z.termin && z.termin < dnes && jeOtevrenaFaze(z.faze);
            return (
              <tr key={z.id} onClick={() => nastavParametry(cesta, { z: z.id })}>
                <td className="ow-nazev" data-sloupec="nazev"><a href={sestavHash({ ...cesta, parametry: { ...p, z: z.id } })} onClick={(e) => e.stopPropagation()}>{z.nazev}</a><span className="crm-mobil-pod"><Stav ton={TON_FAZE[z.faze]}>{NAZEV_FAZE[z.faze]}</Stav>{z.termin ? ` · ${datumCz(z.termin)}` : ""}{z.hodnotaMesicne !== null ? ` · ${kc(z.hodnotaMesicne)}` : ""}</span></td>
                <td data-sloupec="faze"><Stav ton={TON_FAZE[z.faze]}>{NAZEV_FAZE[z.faze]}</Stav></td>
                <td data-sloupec="kontakt">{kontakty.get(z.id)?.jmeno ?? <span className="ow-neni">–</span>}</td>
                <td data-sloupec="zdroj">{z.zdroj ? NAZEV_ZDROJE[z.zdroj] : <span className="ow-neni">–</span>}</td>
                <td data-sloupec="krok" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}>{z.dalsiKrok ?? <span className="ow-neni">–</span>}</td>
                <td data-sloupec="termin" data-ton={pozde ? "problem" : undefined}>{z.termin ? datumCz(z.termin) : <span className="ow-neni">–</span>}</td>
                <td data-sloupec="hodnota" className="ow-vpravo">{z.hodnotaMesicne !== null ? kc(z.hodnotaMesicne) : <span className="ow-neni">–</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type Formular = { nazev: string; ico: string; mesto: string; web: string; zdroj: string; faze: Faze; dalsiKrok: string; termin: string; hodnota: string; poznamka: string; jmeno: string; telefon: string; email: string; duvod: string };
const prazdny = (z?: Zajemce): Formular => ({ nazev: z?.nazev ?? "", ico: z?.ico ?? "", mesto: z?.mesto ?? "", web: z?.web ?? "", zdroj: z?.zdroj ?? "", faze: z?.faze ?? "novy", dalsiKrok: z?.dalsiKrok ?? "", termin: z?.termin ?? "", hodnota: z?.hodnotaMesicne === null || z?.hodnotaMesicne === undefined ? "" : String(z.hodnotaMesicne), poznamka: z?.poznamka ?? "", jmeno: "", telefon: "", email: "", duvod: z?.duvodNeuspechu ?? "" });
const data = (f: Formular): DataZajemce => ({ nazev: f.nazev.trim(), ico: nebo(f.ico.replace(/\s/g, "")), mesto: nebo(f.mesto), web: nebo(f.web), zdroj: nebo(f.zdroj), faze: f.faze, dalsi_krok: nebo(f.dalsiKrok), termin: nebo(f.termin), hodnota_mesicne: f.hodnota.trim() ? Number(f.hodnota.replace(",", ".").replace(/\s/g, "")) : null, poznamka: nebo(f.poznamka), duvod_neuspechu: f.faze === "neuspesna" ? nebo(f.duvod) : null });

function PoleZajemce({ f, set, novy }: { f: Formular; set: (z: Partial<Formular>) => void; novy?: boolean }) {
  return (
    <div className="crm-form">
      <Pole nazev="Název firmy *" siroke><input className="ow-input" required maxLength={200} value={f.nazev} onChange={(e) => set({ nazev: e.target.value })} autoFocus={novy} /></Pole>
      <Pole nazev="IČO"><input className="ow-input" inputMode="numeric" maxLength={12} value={f.ico} onChange={(e) => set({ ico: e.target.value })} /></Pole>
      <Pole nazev="Město"><input className="ow-input" maxLength={120} value={f.mesto} onChange={(e) => set({ mesto: e.target.value })} /></Pole>
      <Pole nazev="Zdroj"><select className="ow-input" value={f.zdroj} onChange={(e) => set({ zdroj: e.target.value })}><option value="">Neuvedeno</option>{ZDROJE.map((z) => <option key={z.id} value={z.id}>{z.nazev}</option>)}</select></Pole>
      <Pole nazev="Fáze"><select className="ow-input" value={f.faze} onChange={(e) => set({ faze: e.target.value as Faze })}>{FAZE.map((x) => <option key={x.id} value={x.id}>{x.nazev}</option>)}</select></Pole>
      {f.faze === "neuspesna" && <Pole nazev="Důvod neúspěchu *" siroke><input className="ow-input" required maxLength={1000} value={f.duvod} onChange={(e) => set({ duvod: e.target.value })} /></Pole>}
      {novy && <>
        <Pole nazev="Kontaktní osoba"><input className="ow-input" maxLength={120} value={f.jmeno} onChange={(e) => set({ jmeno: e.target.value })} autoComplete="off" /></Pole>
        <Pole nazev="Telefon"><input className="ow-input" type="tel" maxLength={40} value={f.telefon} onChange={(e) => set({ telefon: e.target.value })} autoComplete="off" /></Pole>
        <Pole nazev="E-mail" siroke><input className="ow-input" type="email" maxLength={200} value={f.email} onChange={(e) => set({ email: e.target.value })} autoComplete="off" /></Pole>
      </>}
      <Pole nazev="Další krok" siroke><input className="ow-input" maxLength={300} value={f.dalsiKrok} onChange={(e) => set({ dalsiKrok: e.target.value })} placeholder="např. Zavolat a domluvit prezentaci" /></Pole>
      <Pole nazev="Termín"><input className="ow-input" type="date" value={f.termin} onChange={(e) => set({ termin: e.target.value })} /></Pole>
      <Pole nazev="Očekávaná hodnota (Kč/měs.)" napoveda="Odhad – do MRR se nezapočítává."><input className="ow-input" inputMode="decimal" value={f.hodnota} onChange={(e) => set({ hodnota: e.target.value })} /></Pole>
      <Pole nazev="Web"><input className="ow-input" maxLength={300} value={f.web} onChange={(e) => set({ web: e.target.value })} /></Pole>
      <Pole nazev="Poznámka" siroke><textarea className="ow-input crm-textarea" maxLength={4000} value={f.poznamka} onChange={(e) => set({ poznamka: e.target.value })} /></Pole>
    </div>
  );
}

function NovyZajemce({ zajemci, souhrny, onZavrit }: { zajemci: Zajemce[]; souhrny: SouhrnServisu[]; onZavrit: (id?: string) => void }) {
  const [f, setF] = useState<Formular>(prazdny());
  const [klic, novyKlic] = useKlic();
  const [vedome, setVedome] = useState(false);
  const [odesilam, setOdesilam] = useState(false);
  const [v, setV] = useState<Vysledek | null>(null);
  // Duplicity od serveru platí jen pro název a IČO, pro které přišly.
  const [serverDupStav, setServerDup] = useState<{ klic: string; seznam: Awaited<ReturnType<typeof duplicityZajemce>> }>({ klic: "", seznam: null });
  const serverDup = serverDupStav.klic === `${f.nazev}|${f.ico}` ? serverDupStav.seznam : null;
  const servisy = useMemo(() => souhrny.map((s) => ({ id: s.id, nazev: s.nazev })), [souhrny]);
  const dup = useMemo(() => serverDup ?? mozneDuplicity(f.nazev, f.ico || null, zajemci, servisy), [f.nazev, f.ico, zajemci, servisy, serverDup]);
  const tvrda = dup.some((d) => d.shoda === "ico");
  const chceVedome = dup.some((d) => d.shoda === "nazev");
  const odeslat = async () => {
    if (odesilam || !f.nazev.trim()) return;
    setOdesilam(true);
    const d = data(f);
    const r = await ulozZajemce(null, { ...d, ...(f.jmeno.trim() ? { kontakt: { jmeno: f.jmeno.trim(), telefon: nebo(f.telefon), email: nebo(f.email) } } : {}) }, null, vedome, klic);
    setOdesilam(false);
    setV(r);
    if (r.ok) { novyKlic(); onZavrit(r.id); }
    else if (r.duplicita) setServerDup({ klic: `${f.nazev}|${f.ico}`, seznam: await duplicityZajemce(f.nazev, nebo(f.ico.replace(/\s/g, ""))) });
  };
  return (
    <Dialog nadpis="Nový zájemce" popis="Firma bez servisu v Jobi. Nic se nikomu neposílá." onZavrit={() => onZavrit()} siroky
      pata={<><button type="button" className="ow-btn" onClick={() => onZavrit()}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={odesilam || !f.nazev.trim() || tvrda || (chceVedome && !vedome) || (f.faze === "neuspesna" && !f.duvod.trim())} onClick={() => void odeslat()}>{odesilam ? "Ukládám…" : "Založit zájemce"}</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void odeslat(); }}><PoleZajemce f={f} set={(z) => setF((x) => ({ ...x, ...z }))} novy /></form>
      {dup.length > 0 && (
        <div className="ow-hlaska" data-ton={tvrda ? "problem" : "pozor"} role="status">
          <b>{tvrda ? "Zájemce se stejným IČO už existuje." : "Možná duplicita – nic se automaticky neslučuje."}</b>
          <ul className="crm-dup">{dup.map((d) => <li key={`${d.druh}:${d.id}`}><a className="ow-odkaz crm-odkaz" href={d.druh === "servis" ? sestavHash({ sekce: "servisy", servis: d.id }) : sestavHash({ sekce: "obchod", cast: "zajemci", parametry: { z: d.id, faze: "vse" } })} target="_blank" rel="noreferrer">{d.nazev}</a> <span className="ow-dim">({d.druh === "servis" ? "servis" : "zájemce"}, {d.shoda === "ico" ? "stejné IČO" : d.shoda === "nazev" ? "stejný název" : "podobný název"})</span></li>)}</ul>
          {chceVedome && !tvrda && <label className="crm-check"><input type="checkbox" checked={vedome} onChange={(e) => setVedome(e.target.checked)} /> Jde o jinou firmu – přesto založit samostatně</label>}
        </div>
      )}
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}

function DuvodNeuspechu({ z, onZavrit }: { z: Zajemce; onZavrit: () => void }) {
  const [duvod, setDuvod] = useState("");
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  return (
    <Dialog nadpis={`${z.nazev}: neúspěšná příležitost`} onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!duvod.trim()} onClick={async () => { const r = await ulozZajemce(z.id, { faze: "neuspesna", duvod_neuspechu: duvod.trim() }, z.verze, false, klic); setV(r); if (r.ok) onZavrit(); }}>Uložit</button></>}>
      <Pole nazev="Důvod neúspěchu *"><input className="ow-input" autoFocus maxLength={1000} value={duvod} onChange={(e) => setDuvod(e.target.value)} placeholder="např. Zůstávají u stávajícího systému" /></Pole>
      <VysledekZapisu v={v} />
    </Dialog>
  );
}

export function DetailZajemce({ z, souhrny, nazevServisu, onZavrit, onFaze }: { z: Zajemce; souhrny: SouhrnServisu[]; nazevServisu: Map<string, string>; onZavrit: () => void; onFaze: (f: Faze) => void }) {
  const [uprava, setUprava] = useState(false);
  const [propojeni, setPropojeni] = useState(false);
  const [archiv, setArchiv] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) onZavrit(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onZavrit]);
  return (
    <aside className="ow-drawer crm-drawer" aria-label={`Zájemce: ${z.nazev}`}>
      <div className="ow-drawer-hlava">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2>{z.nazev}</h2>
          <div className="ow-dim" style={{ marginTop: 4 }}>{[z.ico ? `IČO ${z.ico}` : null, z.mesto, z.zdroj ? NAZEV_ZDROJE[z.zdroj] : null].filter(Boolean).join(" · ") || "bez dalších údajů"}</div>
        </div>
        <button type="button" className="ow-btn" data-tichy data-ikona onClick={onZavrit} aria-label="Zavřít (Esc)"><Ikona><path d="M6 6l12 12M18 6 6 18" /></Ikona></button>
      </div>
      <div className="ow-drawer-telo crm-drawer-telo">
        <div className="crm-faze-volba">
          <label className="ow-pole"><span>Fáze</span>
            <select className="ow-input" value={z.faze} onChange={(e) => onFaze(e.target.value as Faze)}>{FAZE.map((f) => <option key={f.id} value={f.id}>{f.nazev}</option>)}</select>
          </label>
          <small className="crm-napoveda">Změna fáze nemění tarif, nároky ani platby.</small>
        </div>
        <dl className="ow-fakta">
          <div><dt>Další krok</dt><dd>{z.dalsiKrok ?? "–"}</dd></div>
          <div><dt>Termín</dt><dd>{datumCz(z.termin)}</dd></div>
          <div><dt>Očekávaná hodnota</dt><dd>{z.hodnotaMesicne !== null ? `${kc(z.hodnotaMesicne)}/měs. (odhad)` : "–"}</dd></div>
          {z.duvodNeuspechu && <div><dt>Důvod neúspěchu</dt><dd>{z.duvodNeuspechu}</dd></div>}
          {z.web && <div><dt>Web</dt><dd>{z.web}</dd></div>}
          <div><dt>Servis v Jobi</dt><dd>{z.serviceId ? <a className="ow-odkaz crm-odkaz" href={sestavHash({ sekce: "servisy", servis: z.serviceId, zalozka: "crm" })}>{nazevServisu.get(z.serviceId) ?? "otevřít servis"}</a> : "nepropojeno"}</dd></div>
          <div><dt>Založeno</dt><dd>{datumCz(z.createdAt)}</dd></div>
        </dl>
        {z.poznamka && <p className="crm-text-blok">{z.poznamka}</p>}
        <div className="crm-akce-radek">
          <button type="button" className="ow-btn" onClick={() => setUprava(true)}>Upravit</button>
          {z.serviceId ? <button type="button" className="ow-btn" onClick={() => setPropojeni(true)}>Zrušit vazbu na servis</button> : <button type="button" className="ow-btn" onClick={() => setPropojeni(true)}>Propojit se servisem</button>}
          <button type="button" className="ow-btn" data-tichy onClick={() => setArchiv(true)}>Archivovat</button>
        </div>
        <Kontakty cil={{ zajemceId: z.id }} />
        <PoznamkyUkoly zajemceId={z.id} kompaktni />
      </div>
      {uprava && <UpravaZajemce z={z} souhrny={souhrny} onZavrit={() => setUprava(false)} />}
      {propojeni && (z.serviceId ? <Odpojeni z={z} onZavrit={() => setPropojeni(false)} /> : <Propojeni z={z} souhrny={souhrny} onZavrit={() => setPropojeni(false)} />)}
      {archiv && <Archivace z={z} onZavrit={(hotovo) => { setArchiv(false); if (hotovo) onZavrit(); }} />}
    </aside>
  );
}

function UpravaZajemce({ z, souhrny, onZavrit }: { z: Zajemce; souhrny: SouhrnServisu[]; onZavrit: () => void }) {
  const crm = useCrm();
  const [f, setF] = useState<Formular>(prazdny(z));
  const [klic, novyKlic] = useKlic();
  const [vedome, setVedome] = useState(false);
  const [v, setV] = useState<Vysledek | null>(null);
  const dup = useMemo(() => (f.nazev !== z.nazev || f.ico !== (z.ico ?? "") ? mozneDuplicity(f.nazev, f.ico || null, crm.zajemci, souhrny.map((s) => ({ id: s.id, nazev: s.nazev })), z.id) : []), [f.nazev, f.ico, z, crm.zajemci, souhrny]);
  return (
    <Dialog nadpis={`Upravit: ${z.nazev}`} onZavrit={onZavrit} siroky
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!f.nazev.trim() || (f.faze === "neuspesna" && !f.duvod.trim())} onClick={async () => { const r = await ulozZajemce(z.id, data(f), z.verze, vedome, klic); setV(r); if (r.ok) { novyKlic(); onZavrit(); } }}>Uložit</button></>}>
      <PoleZajemce f={f} set={(x) => setF((y) => ({ ...y, ...x }))} />
      {dup.length > 0 && <div className="ow-hlaska" data-ton="pozor"><b>Možná duplicita:</b> {dup.map((d) => d.nazev).join(", ")}<label className="crm-check"><input type="checkbox" checked={vedome} onChange={(e) => setVedome(e.target.checked)} /> Jde o jinou firmu</label></div>}
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}

/** Výslovné propojení se založeným servisem. Návrhy podle názvu jsou jen nabídka – vybírá majitel. */
function Propojeni({ z, souhrny, onZavrit }: { z: Zajemce; souhrny: SouhrnServisu[]; onZavrit: () => void }) {
  const crm = useCrm();
  const [q, setQ] = useState("");
  const [vybrany, setVybrany] = useState<string | null>(null);
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  const obsazene = useMemo(() => new Map(crm.zajemci.filter((x) => x.serviceId).map((x) => [x.serviceId!, x.nazev])), [crm.zajemci]);
  const navrhy = useMemo(() => new Set(mozneDuplicity(z.nazev, null, [], souhrny.map((s) => ({ id: s.id, nazev: s.nazev }))).map((d) => d.id)), [z.nazev, souhrny]);
  const seznam = useMemo(() => {
    const d = q.trim().toLowerCase();
    return souhrny.filter((s) => (d ? s.nazev.toLowerCase().includes(d) || s.id.startsWith(d) : navrhy.has(s.id))).slice(0, 30);
  }, [q, souhrny, navrhy]);
  const cil = souhrny.find((s) => s.id === vybrany);
  return (
    <Dialog nadpis={`Propojit „${z.nazev}“ se servisem`} popis="Jeden zájemce = jeden servis. Fáze, tarif, nároky ani platby se nezmění." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zrušit</button><button type="button" className="ow-btn" data-hlavni disabled={!vybrany} onClick={async () => { const r = await propojZajemce(z.id, vybrany!, klic); setV(r); if (r.ok) onZavrit(); }}>{cil ? `Propojit s „${cil.nazev}“` : "Vyberte servis"}</button></>}>
      <input className="ow-input" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Hledat servis podle názvu nebo ID…" aria-label="Hledat servis" />
      {!q.trim() && <p className="ow-dim" style={{ margin: 0, fontSize: 12.5 }}>{navrhy.size ? "Servisy s podobným názvem (jen návrh – nic se nepropojí samo):" : "Napište název servisu."}</p>}
      <div className="crm-volba-seznam" role="listbox" aria-label="Servisy">
        {seznam.map((s) => {
          const jiny = obsazene.get(s.id);
          return (
            <button key={s.id} type="button" role="option" aria-selected={vybrany === s.id} disabled={!!jiny} className="crm-volba" onClick={() => setVybrany(s.id)}>
              <span>{s.nazev}</span><small>{jiny ? `už propojen se zájemcem „${jiny}“` : s.id.slice(0, 8)}</small>
            </button>
          );
        })}
        {q.trim() && seznam.length === 0 && <div className="ow-dim" style={{ padding: 8 }}>Žádný servis neodpovídá.</div>}
      </div>
      <VysledekZapisu v={v && !v.ok ? v : null} />
    </Dialog>
  );
}

function Odpojeni({ z, onZavrit }: { z: Zajemce; onZavrit: () => void }) {
  const [duvod, setDuvod] = useState("");
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  return (
    <Dialog nadpis="Zrušit vazbu na servis" popis="Servis ani jeho CRM profil se nemění, jen zájemce přestane ukazovat na servis." onZavrit={onZavrit}
      pata={<><button type="button" className="ow-btn" onClick={onZavrit}>Zpět</button><button type="button" className="ow-btn" data-hlavni disabled={!duvod.trim()} onClick={async () => { const r = await odpojZajemce(z.id, duvod.trim(), klic); setV(r); if (r.ok) onZavrit(); }}>Zrušit vazbu</button></>}>
      <Pole nazev="Důvod *"><input className="ow-input" autoFocus maxLength={1000} value={duvod} onChange={(e) => setDuvod(e.target.value)} placeholder="např. Propojeno omylem" /></Pole>
      <VysledekZapisu v={v} />
    </Dialog>
  );
}

function Archivace({ z, onZavrit }: { z: Zajemce; onZavrit: (hotovo: boolean) => void }) {
  const [duvod, setDuvod] = useState("");
  const [klic] = useKlic();
  const [v, setV] = useState<Vysledek | null>(null);
  return (
    <Dialog nadpis={`Archivovat „${z.nazev}“?`} popis="Zájemce zmizí z pipeline. Nic se nemaže – záznam zůstává v databázi i v auditu." onZavrit={() => onZavrit(false)}
      pata={<><button type="button" className="ow-btn" onClick={() => onZavrit(false)}>Zpět</button><button type="button" className="ow-btn" data-hlavni onClick={async () => { const r = await archivujZajemce(z.id, nebo(duvod), klic); setV(r); if (r.ok) onZavrit(true); }}>Archivovat</button></>}>
      <Pole nazev="Důvod (nepovinné)"><input className="ow-input" maxLength={1000} value={duvod} onChange={(e) => setDuvod(e.target.value)} /></Pole>
      <VysledekZapisu v={v} />
    </Dialog>
  );
}
