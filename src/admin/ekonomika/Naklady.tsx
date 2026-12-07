/** Ekonomika → Náklady: evidence, potvrzování očekávaných plateb, pravidelné náklady, kategorie s limity, dodavatelé, sazby. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { AdminData } from "../data";
import { datum, kc } from "../format";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { Skelet, Stav } from "../ui";
import { posunMesic } from "../finance/model";
import {
  POPIS_KURZU, POPIS_PERIODY, POPIS_SAZBY, POPIS_STAVU_NAKLADU, csvNakladu, czk, mesicZIso, mesiceMezi, nakladyPoMesicich, nazevMesice, vObdobiManazersky,
  type Naklad, type Obdobi, type Perioda, type Pravidelny, type Sazba, type SazbaKlic, type DphRezim,
} from "./model";
import { kurzCnb, nastavRozpocet, novaKategorie, novyDodavatel, pripravitOcekavane, ulozPravidelny, ulozSazbu, type EkonomikaData } from "./data";
import { FormularNakladu, type RezimFormulare } from "./FormularNakladu";
import { Info, Pruh, kcPresne, vMene } from "./prvky";
import type { useEkonomikaObdobi } from "./vypocet";

type Stav_ = ReturnType<typeof useEkonomikaObdobi>;
const CASTI = [{ id: "polozky", nazev: "Položky" }, { id: "pravidelne", nazev: "Pravidelné" }, { id: "kategorie", nazev: "Kategorie a limity" }, { id: "dodavatele", nazev: "Dodavatelé" }, { id: "sazby", nazev: "Sazby spotřeby" }] as const;
const FILTRY = [{ id: "vse", nazev: "V období" }, { id: "potvrdit", nazev: "K potvrzení" }, { id: "k_uhrade", nazev: "K úhradě" }, { id: "uhrazeny", nazev: "Uhrazené" }, { id: "storno", nazev: "Stornované" }] as const;
const TON = { uhrazeny: "ok", k_uhrade: "pozor", ocekavany: "klid", storno: "klid" } as const;
const mesicDnes = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export function Naklady({ data, cesta, o, stav }: { data: AdminData; cesta: Cesta; o: Obdobi; stav: Stav_ }) {
  const par = cesta.parametry ?? {};
  const cast = CASTI.some((c) => c.id === par.n) ? par.n! : "polozky";
  const ek = stav.ek.data;
  const servisy = useMemo(() => data.platby.map((p) => ({ id: p.serviceId, nazev: p.nazev })).sort((a, b) => a.nazev.localeCompare(b.nazev, "cs")), [data.platby]);
  const [form, setForm] = useState<{ naklad: Naklad | null; rezim: RezimFormulare } | null>(par.novy === "1" ? { naklad: null, rezim: "novy" } : null);
  useEffect(() => { if (par.novy === "1") nastavParametry(cesta, { novy: null }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="ek-lista">
        <div className="ow-segment" role="group" aria-label="Část nákladů">
          {CASTI.map((c) => <button key={c.id} type="button" aria-pressed={cast === c.id} onClick={() => nastavParametry(cesta, { n: c.id === "polozky" ? null : c.id, f: null })}>{c.nazev}</button>)}
        </div>
        <span className="ek-vpravo">
          <button type="button" className="ow-btn" data-hlavni onClick={() => setForm({ naklad: null, rezim: "novy" })} disabled={!ek || ek.nenasazeno.includes("Náklady")}>+ Přidat náklad</button>
        </span>
      </div>
      {!ek ? <div className="ek-karta"><div style={{ padding: 16 }}><Skelet sirka={320} /></div></div>
        : ek.nenasazeno.includes("Náklady") ? <div className="ek-karta"><div className="ek-prazdno"><b>Evidence nákladů na tomto serveru ještě není</b>Migrace 20261219100000_owner_naklady.sql čeká na schválené nasazení. Lokálně a v ukázce funguje.</div></div>
        : cast === "pravidelne" ? <Pravidelne ek={ek} servisy={servisy} dnes={stav.dnes} obnov={stav.ek.obnov} o={o} />
        : cast === "kategorie" ? <Kategorie ek={ek} dnes={stav.dnes} obnov={stav.ek.obnov} cesta={cesta} o={o} />
        : cast === "dodavatele" ? <Dodavatele ek={ek} dnes={stav.dnes} obnov={stav.ek.obnov} cesta={cesta} o={o} />
        : cast === "sazby" ? <Sazby ek={ek} dnes={stav.dnes} obnov={stav.ek.obnov} />
        : <Polozky ek={ek} cesta={cesta} o={o} dnes={stav.dnes} servisy={servisy} otevri={(naklad, rezim) => setForm({ naklad, rezim })} obnov={stav.ek.obnov} />}
      {form && ek && <FormularNakladu ek={ek} servisy={servisy} naklad={form.naklad} rezim={form.rezim} dnes={stav.dnes} zavri={() => setForm(null)} hotovo={() => stav.ek.obnov()} />}
    </>
  );
}

function Polozky({ ek, cesta, o, dnes, servisy, otevri, obnov }: { ek: EkonomikaData; cesta: Cesta; o: Obdobi; dnes: Date; servisy: { id: string; nazev: string }[]; otevri: (n: Naklad | null, r: RezimFormulare) => void; obnov: () => void }) {
  const par = cesta.parametry ?? {};
  const filtr = FILTRY.some((f) => f.id === par.f) ? par.f! : "vse";
  const dotaz = (par.q ?? "").trim().toLowerCase();
  const tento = mesicDnes(dnes);
  const kat = new Map(ek.kategorie.map((k) => [k.id, k.nazev]));
  const dod = new Map(ek.dodavatele.map((k) => [k.id, k.nazev]));
  const srv = new Map(servisy.map((s) => [s.id, s.nazev]));
  const kPotvrzeni = ek.naklady.filter((n) => n.stav === "ocekavany" && mesicZIso(n.obdobiOd) <= tento).sort((a, b) => (a.obdobiOd < b.obdobiOd ? -1 : 1));
  const vObd = (n: Naklad) => (vObdobiManazersky(n, o) ?? 0) !== 0 || (!!n.uhrazeno && mesicZIso(n.uhrazeno) >= o.od && mesicZIso(n.uhrazeno) <= o.do) || (mesicZIso(n.obdobiOd) >= o.od && mesicZIso(n.obdobiOd) <= o.do);
  const radky = useMemo(() => ek.naklady.filter((n) => {
    if (filtr === "potvrdit") { if (n.stav !== "ocekavany") return false; }
    else if (filtr === "k_uhrade") { if (n.stav !== "k_uhrade") return false; }
    else if (filtr === "storno") { if (n.stav !== "storno" || !vObd(n)) return false; }
    else if (filtr === "uhrazeny") { if (n.stav !== "uhrazeny" || !vObd(n)) return false; }
    else if (n.stav === "storno" || !vObd(n)) return false;
    if (par.kat && n.kategorieId !== par.kat) return false;
    if (par.dod && n.dodavatelId !== par.dod) return false;
    if (par.sv && (par.sv === "-" ? n.serviceId !== null : n.serviceId !== par.sv)) return false;
    if (dotaz && !`${n.nazev} ${n.popis ?? ""} ${n.poznamka ?? ""} ${dod.get(n.dodavatelId ?? "") ?? ""}`.toLowerCase().includes(dotaz)) return false;
    return true;
  }).sort((a, b) => ((b.uhrazeno ?? b.obdobiOd) < (a.uhrazeno ?? a.obdobiOd) ? -1 : 1)), [ek.naklady, filtr, par.kat, par.dod, par.sv, dotaz, o]); // eslint-disable-line react-hooks/exhaustive-deps
  const soucet = radky.reduce((s, n) => s + (czk(n) ?? 0), 0);
  const nepr = radky.filter((n) => czk(n) === null).length;
  const pocty = { potvrdit: ek.naklady.filter((n) => n.stav === "ocekavany").length, k_uhrade: ek.naklady.filter((n) => n.stav === "k_uhrade").length };
  const [priprava, setPriprava] = useState<string | null>(null);
  const pripravit = async () => {
    setPriprava("…");
    const r = await pripravitOcekavane(`${posunMesic(tento, 1)}-${String(new Date(dnes.getFullYear(), dnes.getMonth() + 2, 0).getDate()).padStart(2, "0")}`);
    setPriprava(r.zprava);
    if (r.ok) obnov();
  };
  const exportovat = () => {
    const blob = new Blob([csvNakladu(radky, kat, dod, srv)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `jobi-naklady-${o.od}${o.do !== o.od ? `_${o.do}` : ""}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <>
      {kPotvrzeni.length > 0 && filtr !== "potvrdit" && (
        <section className="ek-fronta" aria-label="Očekávané platby k potvrzení">
          <div className="ek-fronta-hlava"><h2>Čeká na potvrzení</h2><span>{kPotvrzeni.length} očekávaných {kPotvrzeni.length === 1 ? "platba" : "plateb"} z pravidelných nákladů · nic se neplatí automaticky</span>
            <span className="ek-vpravo">{kPotvrzeni.length > 4 && <button type="button" className="ow-btn" data-maly onClick={() => nastavParametry(cesta, { f: "potvrdit" })}>Zobrazit vše</button>}</span>
          </div>
          {kPotvrzeni.slice(0, 4).map((n) => (
            <div key={n.id} className="ek-fronta-radek">
              <div><b>{n.nazev}</b><small>{dod.get(n.dodavatelId ?? "") ?? "bez dodavatele"} · {nazevMesice(mesicZIso(n.obdobiOd))}{n.castka === null ? " · variabilní – doplňte skutečnost" : ""}</small></div>
              <span className="ek-castka">{n.castka === null ? <span className="ow-dim">částka?</span> : vMene(n.castka, n.mena)}</span>
              <button type="button" className="ow-btn" data-maly onClick={() => otevri(n, "potvrdit")}>Potvrdit</button>
            </div>
          ))}
        </section>
      )}
      <div className="ek-lista">
        {FILTRY.map((f) => <button key={f.id} type="button" className="ek-chip" aria-pressed={filtr === f.id} onClick={() => nastavParametry(cesta, { f: f.id === "vse" ? null : f.id })}>{f.nazev}{f.id === "potvrdit" && pocty.potvrdit ? <b>{pocty.potvrdit}</b> : f.id === "k_uhrade" && pocty.k_uhrade ? <b>{pocty.k_uhrade}</b> : null}</button>)}
      </div>
      <div className="ek-lista">
        <input className="ow-input" type="search" placeholder="Hledat název, dodavatele, poznámku…" defaultValue={par.q ?? ""} onChange={(e) => nastavParametry(cesta, { q: e.target.value })} aria-label="Hledat náklady" />
        <select className="ow-input" value={par.kat ?? ""} onChange={(e) => nastavParametry(cesta, { kat: e.target.value })} aria-label="Kategorie"><option value="">Všechny kategorie</option>{ek.kategorie.map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}</select>
        <select className="ow-input" value={par.dod ?? ""} onChange={(e) => nastavParametry(cesta, { dod: e.target.value })} aria-label="Dodavatel"><option value="">Všichni dodavatelé</option>{ek.dodavatele.map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}</select>
        <select className="ow-input" value={par.sv ?? ""} onChange={(e) => nastavParametry(cesta, { sv: e.target.value })} aria-label="Servis"><option value="">Sdílené i přímé</option><option value="-">Jen přímé (se servisem)</option>{servisy.filter((s) => ek.naklady.some((n) => n.serviceId === s.id)).map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}</select>
        <span className="ek-vpravo">
          <button type="button" className="ow-btn" onClick={() => void pripravit()} title="Z aktivních pravidelných nákladů vytvoří očekávané platby do konce příštího měsíce (opakované spuštění nic nezdvojí)">Připravit očekávané</button>
          <button type="button" className="ow-btn" onClick={exportovat} disabled={!radky.length}>Export CSV</button>
        </span>
      </div>
      {priprava && <p className="ow-hlaska" role="status" style={{ marginTop: 0 }}>{priprava}</p>}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ek-tab">
          <thead><tr><th>Náklad</th><th data-desktop>Kategorie</th><th data-desktop>Období</th><th>Stav</th><th data-desktop>Úhrada</th><th className="r" data-desktop>Částka</th><th className="r">Kč</th><th data-desktop>Servis</th></tr></thead>
          <tbody>
            {radky.length === 0 ? <tr><td colSpan={8}><div className="ek-prazdno"><b>{ek.naklady.length ? "Nic neodpovídá filtru" : "Zatím žádný náklad"}</b>{ek.naklady.length ? "Změňte období nebo filtr." : "Přidejte první náklad, nebo založte pravidelný náklad v části Pravidelné."}</div></td></tr>
              : radky.map((n) => {
                const c = czk(n);
                return (
                  <tr key={n.id} onClick={() => otevri(n, n.stav === "ocekavany" ? "potvrdit" : "upravit")} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") otevri(n, n.stav === "ocekavany" ? "potvrdit" : "upravit"); }}>
                    <td className="ow-nazev">{n.nazev}<span className="ek-pod">{dod.get(n.dodavatelId ?? "") ?? "bez dodavatele"}{n.druh === "pravidelny" ? " · pravidelný" : ""}{n.opravaDuvod ? " · opraveno" : ""}</span></td>
                    <td data-desktop>{kat.get(n.kategorieId) ?? "?"}</td>
                    <td data-desktop>{mesicZIso(n.obdobiOd) === mesicZIso(n.obdobiDo) ? nazevMesice(mesicZIso(n.obdobiOd)) : `${nazevMesice(mesicZIso(n.obdobiOd), true)} – ${nazevMesice(mesicZIso(n.obdobiDo), true)}`}{n.rozpocitat && <span className="ek-pod">rozpočítáno po {mesiceMezi(mesicZIso(n.obdobiOd), mesicZIso(n.obdobiDo)).length} měs.</span>}</td>
                    <td><Stav ton={TON[n.stav]}>{POPIS_STAVU_NAKLADU[n.stav]}</Stav></td>
                    <td data-desktop>{n.uhrazeno ? datum(n.uhrazeno) : <span className="ow-dim">–</span>}</td>
                    <td className="r" data-desktop>{n.mena === "CZK" ? <span className="ow-dim">–</span> : <span className="ek-mena">{vMene(n.castka, n.mena)}</span>}</td>
                    <td className="r">{c === null ? <span className="ow-dim" title={n.castka === null ? "Bez částky" : "Bez přepočtu na Kč"}>{n.castka === null ? "?" : "nepřepočteno"}</span> : <b>{kc(c)}</b>}{n.mena !== "CZK" && n.kurzZdroj && <span className="ek-pod">{n.kurzZdroj === "banka" ? "z výpisu" : POPIS_KURZU[n.kurzZdroj]}{n.kurz ? `${n.kurzZdroj === "banka" ? " · kurz" : ""} ${n.kurz.toLocaleString("cs-CZ", { maximumFractionDigits: 3 })}` : ""}</span>}</td>
                    <td data-desktop>{n.serviceId ? <a href={sestavHash({ sekce: "servisy", servis: n.serviceId })} onClick={(e) => e.stopPropagation()}>{srv.get(n.serviceId) ?? "servis"}</a> : <span className="ow-dim">sdílený</span>}</td>
                  </tr>
                );
              })}
          </tbody>
          {radky.length > 0 && <tfoot><tr><td colSpan={6} data-desktop>{radky.length} {radky.length === 1 ? "položka" : radky.length < 5 ? "položky" : "položek"}{nepr ? ` · ${nepr} bez Kč` : ""}</td><td className="r">{kc(soucet)}</td><td data-desktop /></tr></tfoot>}
        </table>
      </div>
      <p className="ow-dim" style={{ fontSize: 12, marginTop: 8 }}>Součet je prostý součet částek v Kč vybraných položek (celé částky, bez rozpočítání). Řazeno od nejnovější úhrady. Kliknutím otevřete úpravu s historií změn.</p>
    </>
  );
}

// ── Pravidelné náklady ─────────────────────────────────────────────────────

function Pravidelne({ ek, servisy, dnes, obnov, o }: { ek: EkonomikaData; servisy: { id: string; nazev: string }[]; dnes: Date; obnov: () => void; o: Obdobi }) {
  const [form, setForm] = useState<Pravidelny | "novy" | null>(null);
  const [priprava, setPriprava] = useState<string | null>(null);
  const kat = new Map(ek.kategorie.map((k) => [k.id, k.nazev]));
  const dod = new Map(ek.dodavatele.map((k) => [k.id, k.nazev]));
  const mesicne = (p: Pravidelny) => (p.castka === null || p.mena !== "CZK" ? null : p.castka / ({ mesic: 1, ctvrtleti: 3, rok: 12 } as const)[p.perioda]);
  const aktivni = ek.pravidelne.filter((p) => p.aktivni);
  const cz = aktivni.reduce((s, p) => s + (mesicne(p) ?? 0), 0);
  const tento = mesicDnes(dnes);
  const pripravit = async () => {
    setPriprava("…");
    const r = await pripravitOcekavane(`${posunMesic(tento, 1)}-${String(new Date(dnes.getFullYear(), dnes.getMonth() + 2, 0).getDate()).padStart(2, "0")}`);
    setPriprava(r.zprava);
    if (r.ok) obnov();
  };
  void o;
  return (
    <>
      <div className="ek-lista">
        <span className="ow-dim">{aktivni.length} aktivních · v Kč měsíčně ≈ {kc(cz)}{aktivni.some((p) => mesicne(p) === null) ? " + cizí měny a variabilní" : ""}</span>
        <Info nadpis="Jak fungují pravidelné náklady"><p>Šablona nic neplatí. Tlačítko „Připravit očekávané“ (nebo měsíční kontrola) z ní vytvoří očekávanou platbu za příslušný měsíc. Tu potvrdíte skutečnou částkou a datem úhrady – teprve pak je to náklad.</p><p>Roční licence: peněžně celá v měsíci platby, manažersky volitelně rozpočítaná po 1/12. Oba pohledy se nemíchají.</p></Info>
        <span className="ek-vpravo">
          <button type="button" className="ow-btn" onClick={() => void pripravit()}>Připravit očekávané do konce {nazevMesice(posunMesic(tento, 1)).split(" ")[0]}u</button>
          <button type="button" className="ow-btn" data-hlavni onClick={() => setForm("novy")}>+ Nový pravidelný</button>
        </span>
      </div>
      {priprava && <p className="ow-hlaska" role="status" style={{ marginTop: 0 }}>{priprava}</p>}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ek-tab">
          <thead><tr><th>Náklad</th><th data-desktop>Kategorie</th><th>Perioda</th><th className="r">Částka</th><th className="r" data-desktop>≈ měsíčně</th><th>Další platba</th><th data-desktop>Manažersky</th><th data-desktop>Stav</th></tr></thead>
          <tbody>
            {ek.pravidelne.length === 0 ? <tr><td colSpan={8}><div className="ek-prazdno"><b>Žádné pravidelné náklady</b>Hosting, databáze, SMS, licence, účetní… Založte je jednou a Ekonomika je bude každý měsíc připravovat k potvrzení.<div><button type="button" className="ow-btn" data-hlavni onClick={() => setForm("novy")}>Založit první</button></div></div></td></tr>
              : ek.pravidelne.map((p) => (
                <tr key={p.id} onClick={() => setForm(p)} style={{ opacity: p.aktivni ? 1 : 0.55 }}>
                  <td className="ow-nazev">{p.nazev}<span className="ek-pod">{dod.get(p.dodavatelId ?? "") ?? "bez dodavatele"}{p.serviceId ? ` · přímý: ${servisy.find((s) => s.id === p.serviceId)?.nazev ?? "servis"}` : ""}</span></td>
                  <td data-desktop>{kat.get(p.kategorieId)}</td>
                  <td>{POPIS_PERIODY[p.perioda]}</td>
                  <td className="r">{p.druhCastky === "variabilni" ? <span className="ow-dim">variabilní{p.castka ? ` (≈ ${vMene(p.castka, p.mena)})` : ""}</span> : vMene(p.castka, p.mena)}</td>
                  <td className="r" data-desktop>{mesicne(p) !== null ? kc(mesicne(p)!) : <span className="ow-dim">–</span>}</td>
                  <td>{datum(p.dalsiPlatba)}</td>
                  <td data-desktop>{p.perioda === "mesic" ? <span className="ow-dim">–</span> : p.rozpocitat ? "rozpočítat" : "celé v měsíci"}</td>
                  <td data-desktop><Stav ton={p.aktivni ? "ok" : "klid"}>{p.aktivni ? "Aktivní" : "Ukončený"}</Stav></td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {form && <FormularPravidelneho ek={ek} servisy={servisy} p={form === "novy" ? null : form} dnes={dnes} zavri={() => setForm(null)} hotovo={obnov} />}
    </>
  );
}

function FormularPravidelneho({ ek, servisy, p, dnes, zavri, hotovo }: { ek: EkonomikaData; servisy: { id: string; nazev: string }[]; p: Pravidelny | null; dnes: Date; zavri: () => void; hotovo: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  const [z, setZ] = useState({
    nazev: p?.nazev ?? "", dodavatelId: p?.dodavatelId ?? "", kategorieId: p?.kategorieId ?? ek.kategorie[0]?.id ?? "", perioda: p?.perioda ?? "mesic" as Perioda,
    druhCastky: p?.druhCastky ?? "pevna" as "pevna" | "variabilni", castka: p?.castka !== null && p?.castka !== undefined ? String(p.castka).replace(".", ",") : "", mena: p?.mena ?? "CZK",
    dalsiPlatba: p?.dalsiPlatba ?? `${posunMesic(mesicDnes(dnes), 1)}-01`, rozpocitat: p?.rozpocitat ?? false, serviceId: p?.serviceId ?? "", aktivni: p?.aktivni ?? true,
    dphRezim: p?.dphRezim ?? "bez_dph" as DphRezim, poznamka: p?.poznamka ?? "",
  });
  const [stavOdeslani, setStavOdeslani] = useState<{ ok: boolean; zprava: string } | null>(null);
  const [odesilam, setOdesilam] = useState(false);
  const castka = z.castka ? Number(z.castka.replace(/\s/g, "").replace(",", ".")) : null;
  const chyba = !z.nazev.trim() ? "Vyplňte název." : z.druhCastky === "pevna" && (castka === null || !(castka > 0)) ? "Pevná částka musí být kladná." : castka !== null && Number.isNaN(castka) ? "Částka není číslo." : !/^[A-Z]{3}$/.test(z.mena) ? "Neplatná měna." : !z.dalsiPlatba ? "Vyplňte datum další platby." : null;
  const ulozit = async () => {
    if (chyba || odesilam) return;
    setOdesilam(true);
    const r = await ulozPravidelny({ nazev: z.nazev, dodavatelId: z.dodavatelId || null, kategorieId: z.kategorieId, perioda: z.perioda, druhCastky: z.druhCastky, castka: castka && castka > 0 ? castka : null, mena: z.mena, dalsiPlatba: z.dalsiPlatba, rozpocitat: z.perioda !== "mesic" && z.rozpocitat, serviceId: z.serviceId || null, aktivni: z.aktivni, dphRezim: z.dphRezim, dphSazba: null, poznamka: z.poznamka.trim() || null }, p?.id);
    setOdesilam(false); setStavOdeslani(r);
    if (r.ok) hotovo();
  };
  const set = <K extends keyof typeof z>(k: K, v: (typeof z)[K]) => setZ((x) => ({ ...x, [k]: v }));
  return (
    <dialog ref={dialog} className="ow-dialog" data-siroky aria-labelledby="prav-nadpis" onClose={zavri}>
      <div className="ow-dialog-obsah">
        <div className="ow-dialog-hlava"><h2 id="prav-nadpis">{p ? "Upravit pravidelný náklad" : "Nový pravidelný náklad"}</h2><button type="button" className="ow-btn" data-tichy data-maly onClick={zavri} aria-label="Zavřít">✕</button></div>
        <form className="ow-dialog-telo" onSubmit={(e) => { e.preventDefault(); void ulozit(); }}>
          <div className="ek-form-mriz">
            <label className="ek-pole s4"><span>Název</span><input className="ow-input" value={z.nazev} onChange={(e) => set("nazev", e.target.value)} maxLength={200} autoFocus={!p} placeholder="např. Twilio – SMS a čísla" /></label>
            <label className="ek-pole s2"><span>Perioda</span><select className="ow-input" value={z.perioda} onChange={(e) => set("perioda", e.target.value as Perioda)}><option value="mesic">Měsíčně</option><option value="ctvrtleti">Čtvrtletně</option><option value="rok">Ročně</option></select></label>
            <label className="ek-pole s3"><span>Dodavatel</span><select className="ow-input" value={z.dodavatelId} onChange={(e) => set("dodavatelId", e.target.value)}><option value="">— bez dodavatele —</option>{ek.dodavatele.map((d) => <option key={d.id} value={d.id}>{d.nazev}</option>)}</select></label>
            <label className="ek-pole s3"><span>Kategorie</span><select className="ow-input" value={z.kategorieId} onChange={(e) => set("kategorieId", e.target.value)}>{ek.kategorie.map((k) => <option key={k.id} value={k.id}>{k.nazev}</option>)}</select></label>
            <div className="ek-pole s6"><span>Částka</span>
              <div className="ek-volba"><label><input type="radio" checked={z.druhCastky === "pevna"} onChange={() => set("druhCastky", "pevna")} />Pevná</label><label><input type="radio" checked={z.druhCastky === "variabilni"} onChange={() => set("druhCastky", "variabilni")} />Variabilní (doplní se při potvrzení)</label></div>
            </div>
            <label className="ek-pole s2"><span>{z.druhCastky === "pevna" ? "Částka" : "Odhad (nepovinné)"}</span><input className="ow-input ow-num" inputMode="decimal" value={z.castka} onChange={(e) => set("castka", e.target.value)} /></label>
            <label className="ek-pole" style={{ gridColumn: "span 1" }}><span>Měna</span><input className="ow-input" value={z.mena} maxLength={3} onChange={(e) => set("mena", e.target.value.toUpperCase())} list="ek-meny" /></label>
            <datalist id="ek-meny"><option>CZK</option><option>EUR</option><option>USD</option></datalist>
            <label className="ek-pole s3"><span>Další platba</span><input className="ow-input" type="date" value={z.dalsiPlatba} onChange={(e) => set("dalsiPlatba", e.target.value)} /></label>
            {z.perioda !== "mesic" && <label className="ek-zaskrt s6" style={{ gridColumn: "span 6" }}><input type="checkbox" checked={z.rozpocitat} onChange={(e) => set("rozpocitat", e.target.checked)} /><span>Manažersky rozpočítat do {z.perioda === "rok" ? "12" : "3"} měsíců<small>Peněžně zůstává celá platba v měsíci úhrady.</small></span></label>}
            <label className="ek-pole s3"><span>Přímý náklad servisu</span><select className="ow-input" value={z.serviceId} onChange={(e) => set("serviceId", e.target.value)}><option value="">— sdílený —</option>{servisy.map((s) => <option key={s.id} value={s.id}>{s.nazev}</option>)}</select></label>
            <label className="ek-pole s3"><span>DPH</span><select className="ow-input" value={z.dphRezim} onChange={(e) => set("dphRezim", e.target.value as DphRezim)}><option value="bez_dph">Neplátce / bez DPH</option><option value="vcetne_dph">Včetně DPH</option><option value="reverse_charge">Přenesená daňová povinnost</option><option value="osvobozeno">Osvobozeno</option></select></label>
            <label className="ek-pole s6"><span>Poznámka</span><input className="ow-input" value={z.poznamka} onChange={(e) => set("poznamka", e.target.value)} maxLength={2000} /></label>
            {p && <label className="ek-zaskrt" style={{ gridColumn: "span 6" }}><input type="checkbox" checked={!z.aktivni} onChange={(e) => set("aktivni", !e.target.checked)} /><span>Ukončit (další očekávané platby se nebudou připravovat; historie zůstává)</span></label>}
          </div>
          {chyba && z.nazev && <p className="ow-hlaska" data-ton="problem">{chyba}</p>}
          {stavOdeslani && <p className="ow-hlaska" data-ton={stavOdeslani.ok ? "ok" : "problem"} role="status">{stavOdeslani.zprava}</p>}
          <div className="ow-dialog-pata">
            {stavOdeslani?.ok ? <button type="button" className="ow-btn" data-hlavni onClick={zavri}>Hotovo</button>
              : <><button type="button" className="ow-btn" onClick={zavri}>Zrušit</button><button type="submit" className="ow-btn" data-hlavni disabled={!!chyba || odesilam}>{odesilam ? "Ukládám…" : "Uložit"}</button></>}
          </div>
        </form>
      </div>
    </dialog>
  );
}

// ── Kategorie a limity ─────────────────────────────────────────────────────

function Kategorie({ ek, dnes, obnov, cesta, o }: { ek: EkonomikaData; dnes: Date; obnov: () => void; cesta: Cesta; o: Obdobi }) {
  const tento = mesicDnes(dnes);
  const mesice = mesiceMezi(posunMesic(tento, -3), tento);
  const rada = useMemo(() => nakladyPoMesicich(ek.naklady, mesice), [ek.naklady]); // eslint-disable-line react-hooks/exhaustive-deps
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [zprava, setZprava] = useState<string | null>(null);
  const [nova, setNova] = useState("");
  const ulozLimit = async (id: string) => {
    const t = (edit[id] ?? "").replace(/\s/g, "").replace(",", ".");
    const r = await nastavRozpocet(id, t === "" ? null : Number(t));
    setZprava(r.zprava); if (r.ok) { setEdit((e) => { const x = { ...e }; delete x[id]; return x; }); obnov(); }
  };
  const zaloz = async () => { if (!nova.trim()) return; const r = await novaKategorie(nova); setZprava(r.zprava); if (r.ok) { setNova(""); obnov(); } };
  void cesta;
  return (
    <>
      <div className="ek-lista">
        <span className="ow-dim">Měsíční limity se hlídají manažersky (doložené + očekávané). Překročení se objeví v K vyřízení – nic se neblokuje ani neplatí.</span>
        <span className="ek-vpravo"><input className="ow-input" style={{ width: 200 }} placeholder="Nová kategorie" value={nova} onChange={(e) => setNova(e.target.value)} maxLength={80} /><button type="button" className="ow-btn" onClick={() => void zaloz()} disabled={!nova.trim()}>Přidat</button></span>
      </div>
      {zprava && <p className="ow-hlaska" role="status" style={{ marginTop: 0 }}>{zprava}</p>}
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka ek-tab" data-husta>
          <thead><tr><th>Kategorie</th><th className="r">{nazevMesice(tento).split(" ")[0]}</th><th className="r" data-desktop>Průměr 3 měs.</th><th>Měsíční limit</th><th data-desktop>Čerpání</th></tr></thead>
          <tbody>
            {ek.kategorie.map((k) => {
              const ted = rada[rada.length - 1].poKategoriich.get(k.id) ?? 0;
              const ocek = ek.naklady.filter((n) => n.kategorieId === k.id && n.stav === "ocekavany" && mesicZIso(n.obdobiOd) === tento).reduce((s, n) => s + (czk(n) ?? 0), 0);
              const prum = rada.slice(0, 3).reduce((s, r) => s + (r.poKategoriich.get(k.id) ?? 0), 0) / 3;
              const cerpani = k.rozpocet ? (ted + ocek) / k.rozpocet : null;
              return (
                <tr key={k.id} style={{ cursor: "default" }}>
                  <td className="ow-nazev"><a href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady", kat: k.id, ...(o.druh === "mesic" ? { k: o.od } : {}) } })}>{k.nazev}</a>{!k.kod && <span className="ek-pod">vlastní</span>}</td>
                  <td className="r">{kc(ted)}{ocek > 0 && <span className="ek-pod">+ {kc(ocek)} očekáváno</span>}</td>
                  <td className="r" data-desktop>{kc(prum)}</td>
                  <td>
                    <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                      <input className="ow-input ow-num" style={{ width: 110, height: 28 }} inputMode="decimal" placeholder="bez limitu" value={edit[k.id] ?? (k.rozpocet !== null ? String(k.rozpocet) : "")} onChange={(e) => setEdit((x) => ({ ...x, [k.id]: e.target.value }))} aria-label={`Limit ${k.nazev}`} />
                      {edit[k.id] !== undefined && <button type="button" className="ow-btn" data-maly onClick={() => void ulozLimit(k.id)}>Uložit</button>}
                    </span>
                  </td>
                  <td data-desktop>{cerpani === null ? <span className="ow-dim">–</span> : <span className="ek-meridlo" data-ton={cerpani > 1 ? "problem" : cerpani > 0.85 ? "pozor" : undefined}><span><i style={{ width: `${Math.min(100, cerpani * 100)}%` }} /></span>{Math.round(cerpani * 100)} %</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Dodavatele({ ek, dnes, obnov, cesta, o }: { ek: EkonomikaData; dnes: Date; obnov: () => void; cesta: Cesta; o: Obdobi }) {
  const tento = mesicDnes(dnes);
  const od = posunMesic(tento, -11);
  const [nova, setNova] = useState("");
  const [zprava, setZprava] = useState<string | null>(null);
  const zaloz = async () => { if (!nova.trim()) return; const r = await novyDodavatel(nova); setZprava(r.zprava); if (r.ok) { setNova(""); obnov(); } };
  const souhrn = ek.dodavatele.map((d) => {
    const pol = ek.naklady.filter((n) => n.dodavatelId === d.id && n.stav !== "storno");
    const rok = pol.filter((n) => n.stav === "uhrazeny" && n.uhrazeno && mesicZIso(n.uhrazeno) >= od).reduce((s, n) => s + (n.castkaCzk ?? 0), 0);
    const posledni = pol.map((n) => n.uhrazeno).filter(Boolean).sort().pop() ?? null;
    return { d, rok, pocet: pol.length, posledni, meny: [...new Set(pol.map((n) => n.mena))] };
  }).sort((a, b) => b.rok - a.rok);
  const max = Math.max(1, ...souhrn.map((x) => x.rok));
  void cesta;
  return (
    <>
      <div className="ek-lista">
        <span className="ow-dim">Zaplaceno za posledních 12 měsíců (peněžně).</span>
        <span className="ek-vpravo"><input className="ow-input" style={{ width: 200 }} placeholder="Nový dodavatel" value={nova} onChange={(e) => setNova(e.target.value)} maxLength={120} /><button type="button" className="ow-btn" onClick={() => void zaloz()} disabled={!nova.trim()}>Přidat</button></span>
      </div>
      {zprava && <p className="ow-hlaska" role="status" style={{ marginTop: 0 }}>{zprava}</p>}
      <div className="ek-karta"><div className="ek-pruhy">
        {souhrn.length === 0 ? <div className="ek-prazdno"><b>Žádní dodavatelé</b>Přidejte je tady nebo přímo ve formuláři nákladu.</div>
          : souhrn.map((x) => <Pruh key={x.d.id} nazev={x.d.nazev} pozn={`${x.pocet} ${x.pocet === 1 ? "položka" : x.pocet < 5 ? "položky" : "položek"} · ${x.meny.join(", ") || "–"}${x.posledni ? ` · naposledy ${datum(x.posledni)}` : ""}`} castka={kc(x.rok)} podil={x.rok / max} href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "naklady", dod: x.d.id, o: "rok", k: o.od } })} />)}
      </div></div>
    </>
  );
}

// ── Sazby spotřeby (pro odhad přímých nákladů) ──────────────────────────────

function Sazby({ ek, dnes, obnov }: { ek: EkonomikaData; dnes: Date; obnov: () => void }) {
  const [klic, setKlic] = useState<SazbaKlic>("sms_odchozi_segment");
  const [cena, setCena] = useState("");
  const [mena, setMena] = useState("USD");
  const [kurz, setKurz] = useState("");
  const [platnost, setPlatnost] = useState(`${mesicDnes(dnes)}-01`);
  const [zdroj, setZdroj] = useState("");
  const [zprava, setZprava] = useState<string | null>(null);
  const cenaN = Number(cena.replace(",", ".")), kurzN = mena === "CZK" ? 1 : Number(kurz.replace(",", "."));
  const ok = cena !== "" && cenaN >= 0 && kurzN > 0 && /^[A-Z]{3}$/.test(mena) && !!platnost;
  const nactiKurz = async () => { try { const k = await kurzCnb(mena, platnost <= new Date().toISOString().slice(0, 10) ? platnost : new Date().toISOString().slice(0, 10)); setKurz(String(Math.round(k.kurz * 1000) / 1000).replace(".", ",")); } catch (e) { setZprava(e instanceof Error ? e.message : String(e)); } };
  const ulozit = async () => { const s: Sazba = { klic, platnostOd: platnost, cena: cenaN, mena, kurzCzk: kurzN, zdroj: zdroj.trim() || null }; const r = await ulozSazbu(s); setZprava(r.zprava); if (r.ok) { setCena(""); obnov(); } };
  return (
    <>
      <p className="ow-dim" style={{ marginTop: 0 }}>Jednotkové ceny dodavatelů pro <b>odhad</b> přímých nákladů servisů (spotřeba × sazba). Odhad se v ziskovosti vždy značí „≈“ a nikdy se nevydává za doložený náklad. Nová sazba platí od zvoleného data; historie zůstává.
        <Info nadpis="Proč sazby"><p>Faktura Twilia je jedna za všechny servisy. Kolik z ní připadá na konkrétní servis, se dá jen odhadnout ze spotřeby: odchozí SMS se účtují po segmentech (GSM-7 160/153 znaků, s diakritikou 70/67), příchozí také, k tomu měsíční poplatek za číslo.</p><p>Odhady se odečtou od sdílených nákladů, aby se stejné peníze nepočítaly dvakrát.</p></Info>
      </p>
      <div className="ek-mriz" style={{ marginTop: 0 }}>
        <section className="ek-karta ek-s7">
          <div className="ek-karta-hlava"><h2>Platné sazby</h2></div>
          <table className="ow-tabulka ek-tab" data-husta><thead><tr><th>Položka</th><th>Platí od</th><th className="r">Cena</th><th className="r">Kč / jednotku</th><th data-desktop>Zdroj</th></tr></thead>
            <tbody>
              {ek.sazby.length === 0 ? <tr><td colSpan={5}><div className="ek-prazdno"><b>Bez sazeb</b>Bez nich se přímé náklady servisů neodhadují (ukáže se „sazba chybí“).</div></td></tr>
                : [...ek.sazby].sort((a, b) => (a.klic === b.klic ? (a.platnostOd < b.platnostOd ? 1 : -1) : a.klic < b.klic ? -1 : 1)).map((s) => (
                  <tr key={`${s.klic}|${s.platnostOd}`} style={{ cursor: "default" }}><td>{POPIS_SAZBY[s.klic]}</td><td>{datum(s.platnostOd)}</td><td className="r">{s.cena.toLocaleString("cs-CZ", { maximumFractionDigits: 6 })} {s.mena}</td><td className="r">{kcPresne(s.cena * s.kurzCzk)}</td><td data-desktop className="ow-dim">{s.zdroj ?? "–"}</td></tr>
                ))}
            </tbody></table>
        </section>
        <section className="ek-karta ek-s5">
          <div className="ek-karta-hlava"><h2>Nová sazba</h2></div>
          <div className="ek-karta-telo ek-form-mriz">
            <label className="ek-pole s6"><span>Položka</span><select className="ow-input" value={klic} onChange={(e) => setKlic(e.target.value as SazbaKlic)}>{Object.entries(POPIS_SAZBY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="ek-pole s2"><span>Cena</span><input className="ow-input ow-num" inputMode="decimal" value={cena} onChange={(e) => setCena(e.target.value)} placeholder="0,0712" /></label>
            <label className="ek-pole s2"><span>Měna</span><input className="ow-input" value={mena} maxLength={3} onChange={(e) => setMena(e.target.value.toUpperCase())} /></label>
            <label className="ek-pole s2"><span>Platí od</span><input className="ow-input" type="date" value={platnost} onChange={(e) => setPlatnost(e.target.value)} /></label>
            {mena !== "CZK" && <div className="ek-pole s6"><span>Kurz na Kč</span><div style={{ display: "flex", gap: 6 }}><input className="ow-input ow-num" style={{ flex: 1 }} inputMode="decimal" value={kurz} onChange={(e) => setKurz(e.target.value)} /><button type="button" className="ow-btn" onClick={() => void nactiKurz()}>Kurz ČNB</button></div></div>}
            <label className="ek-pole s6"><span>Zdroj (ceník, faktura)</span><input className="ow-input" value={zdroj} onChange={(e) => setZdroj(e.target.value)} maxLength={300} placeholder="např. Twilio ceník CZ 12/2026" /></label>
            <div className="s6" style={{ gridColumn: "span 6", display: "flex", justifyContent: "flex-end" }}><button type="button" className="ow-btn" data-hlavni disabled={!ok} onClick={() => void ulozit()}>Uložit sazbu</button></div>
            {zprava && <p className="ow-hlaska s6" style={{ gridColumn: "span 6" }} role="status">{zprava}</p>}
          </div>
        </section>
      </div>
    </>
  );
}
