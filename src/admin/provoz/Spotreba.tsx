/**
 * Provoz → Spotřeba a kapacita (bod 17). Jen tam, kde existuje zdroj dat:
 * SMS segmenty a zakázky (owner_spotreba_servisu po měsících), úložiště (denní měření),
 * členové, pobočky a API požadavky (owner_spotreba_doplnek). Limity z nároků (quota),
 * trend za 6 měsíců, upozornění (nárůst, překročení, nevýhodný tarif) a odkaz na Ekonomiku.
 * Bez zdroje se nic neodhaduje – buňka zůstane „–“.
 * Nahoře spotřeba celé platformy Supabase vůči kvótám tarifu Pro (KvotySupabase).
 */
import { useMemo, useState } from "react";
import { cislo, kc } from "../format";
import type { AdminData } from "../data";
import { Kpi, Prazdno, Skelet, Stav } from "../ui";
import { nastavParametry, sestavHash, type Cesta } from "../smerovani";
import { velikost } from "../../pages/Settings/SpotrebaPanel";
import { klient, volej, useNacteni, type Vysledek } from "./data";
import { posledniMesice, upozorneniSpotreby, type RadekSpotreby, type Upozorneni } from "./model";
import { Hlava, Nenasazeno, OdkazServisu, Prubeh } from "./prvky";
import { KvotySupabase } from "./KvotySupabase";

type MesicServisu = { service_id: string; sms_odchozi_segmenty: number; sms_prichozi_segmenty: number; telefonnich_cisel: number; uloziste_bajtu: number | null; zakazek: number };
type Doplnek = { ted: string; apiOd: string | null; servisy: { serviceId: string; clenu: number; pobocek: number; api7d: number; apiPred7d: number; ulozisteMesice: Record<string, number> }[] };
type Prehled = { mereno: string | null; servisy: { serviceId: string; nazev: string; bajtu: number | null; souboru: number | null; bajtuPred30: number | null; buckety: Record<string, number> | null; smsLimit: number | null; smsZapnuto: boolean }[]; bezServisu: number | null };
type Sazby = { smsOdchozi: number | null; smsPrichozi: number | null; ulozisteGb: number | null };
type Data = { mesice: string[]; poMesicich: (MesicServisu[] | null)[]; doplnek: Doplnek | null; prehled: Prehled | null; sazby: Sazby | null; nenasazeno: string[] };

async function nacti(): Promise<Vysledek<Data>> {
  const mesice = posledniMesice(new Date(), 6);
  const hranice = (m: string) => new Date(`${m}-01T00:00:00`);
  const dalsi = (m: string) => { const [r, mm] = m.split("-").map(Number); return new Date(r, mm, 1); };
  const sb = klient();
  const [poMesicich, doplnek, prehled, sazby] = await Promise.all([
    Promise.all(mesice.map((m, i) => volej<MesicServisu[]>("owner_spotreba_servisu", { p_od: hranice(m).toISOString(), p_do: (i === mesice.length - 1 ? new Date() : dalsi(m)).toISOString() }))),
    volej<Doplnek>("owner_spotreba_doplnek"),
    volej<Prehled>("jobi_spotreba_prehled"),
    sb ? sb.from("naklady_sazby").select("klic, platnost_od, cena, kurz_czk").lte("platnost_od", new Date().toISOString().slice(0, 10)).order("platnost_od", { ascending: false }) : Promise.resolve({ data: null, error: null }),
  ]);
  const prvniChyba = [...poMesicich, doplnek, prehled].find((r) => "chyba" in r);
  if (prvniChyba && "chyba" in prvniChyba && poMesicich.every((r) => !("data" in r))) return { chyba: prvniChyba.chyba };
  const nenasazeno: string[] = [];
  if (poMesicich.some((r) => "nenasazeno" in r)) nenasazeno.push("owner_spotreba_servisu");
  if ("nenasazeno" in doplnek) nenasazeno.push("owner_spotreba_doplnek");
  if ("nenasazeno" in prehled) nenasazeno.push("jobi_spotreba_prehled");
  const s = (sazby as { data: { klic: string; cena: number; kurz_czk: number }[] | null }).data;
  const sazba = (k: string) => { const r = s?.find((x) => x.klic === k); return r ? Number(r.cena) * Number(r.kurz_czk) : null; };
  return {
    data: {
      mesice,
      poMesicich: poMesicich.map((r) => ("data" in r ? r.data : null)),
      doplnek: "data" in doplnek ? doplnek.data : null,
      prehled: "data" in prehled ? prehled.data : null,
      sazby: s ? { smsOdchozi: sazba("sms_odchozi_segment"), smsPrichozi: sazba("sms_prichozi_segment"), ulozisteGb: sazba("uloziste_gb_mesic") } : null,
      nenasazeno,
    },
  };
}

const RAZENI = [{ id: "upozorneni", nazev: "Upozornění" }, { id: "sms", nazev: "SMS" }, { id: "uloziste", nazev: "Úložiště" }, { id: "zakazky", nazev: "Zakázky" }, { id: "naklady", nazev: "Náklady" }] as const;

export function Spotreba({ cesta, data }: { cesta: Cesta; data: AdminData }) {
  const par = cesta.parametry ?? {};
  const razeni = RAZENI.find((r) => r.id === par.r)?.id ?? "upozorneni";
  const jenUpozorneni = par.u === "1";
  const vsechny = par.v === "1";
  const [hledat, setHledat] = useState("");
  const d = useNacteni(nacti, "spotreba");
  const nazvy = useMemo(() => new Map(data.servisy.map((s) => [s.service_id, s.service_name])), [data.servisy]);

  const radky = useMemo(() => {
    if (!d.data) return [] as (RadekSpotreby & { upozorneni: Upozorneni[] })[];
    const x = d.data;
    const platnyNarok = (sid: string, modul: string) => data.naroky.find((n) => n.service_id === sid && n.module === modul && n.active && (!n.valid_until || new Date(n.valid_until) > new Date()));
    const rezim = new Map((data.fakturace ?? []).map((f) => [f.serviceId, f.rezim ?? null]));
    const cena = new Map(data.platby.map((p) => [p.serviceId, p.aktivni && p.aktivniServis ? p.cenaMesicne : 0]));
    const doplnek = new Map((x.doplnek?.servisy ?? []).map((s) => [s.serviceId, s]));
    const prehled = new Map((x.prehled?.servisy ?? []).map((s) => [s.serviceId, s]));
    const mesicne = x.poMesicich.map((m) => (m ? new Map(m.map((r) => [r.service_id, r])) : null));
    const posl = mesicne[mesicne.length - 1];
    return data.servisy.map((s) => {
      const id = s.service_id;
      const dp = doplnek.get(id);
      const pr = prehled.get(id);
      const sms = mesicne.map((m) => (m ? (m.get(id)?.sms_odchozi_segmenty ?? 0) : null));
      const zak = mesicne.map((m) => (m ? (m.get(id)?.zakazek ?? 0) : null));
      const ulo = x.mesice.map((m) => (dp ? (dp.ulozisteMesice[m] ?? null) : null));
      const segTed = sms[sms.length - 1];
      const prichTed = posl?.get(id)?.sms_prichozi_segmenty ?? null;
      const bajtu = pr?.bajtu ?? ulo[ulo.length - 1];
      const smsLimit = pr?.smsLimit ?? null;
      const clenNarok = platnyNarok(id, "members");
      const pobNarok = platnyNarok(id, "branches");
      const sz = x.sazby;
      const castky = [
        segTed !== null && sz?.smsOdchozi != null ? segTed * sz.smsOdchozi : null,
        prichTed !== null && sz?.smsPrichozi != null ? prichTed * sz.smsPrichozi : null,
        bajtu != null && sz?.ulozisteGb != null ? (bajtu / 1024 ** 3) * sz.ulozisteGb : null,
      ].filter((c): c is number => c !== null);
      const r: RadekSpotreby = {
        serviceId: id, nazev: s.service_name,
        smsMesice: sms, smsLimit,
        ulozisteMesice: ulo, zakazkyMesice: zak,
        clenu: dp?.clenu ?? s.member_count ?? null,
        limitClenu: clenNarok && typeof clenNarok.quota === "number" ? clenNarok.quota : null,
        pobocek: dp?.pobocek ?? data.pobocek?.[id] ?? null,
        // Bez nároku na pobočky smí servis mít jednu (branches_enforce_quota).
        limitPobocek: pobNarok ? (typeof pobNarok.quota === "number" ? pobNarok.quota : null) : 1,
        api7d: dp?.api7d ?? null, apiPred7d: dp?.apiPred7d ?? null,
        cenaMesicne: data.platby.length ? (cena.get(id) ?? 0) : null,
        odhadNakladuMesic: castky.length ? castky.reduce((a, b) => a + b, 0) : null,
        interni: ["interni", "testovaci"].includes(rezim.get(id) ?? ""),
      };
      return { ...r, upozorneni: upozorneniSpotreby(r) };
    });
  }, [d.data, data]);

  const posl = <T,>(a: T[]) => a[a.length - 1];
  const ulozeni = useMemo(() => new Map((d.data?.prehled?.servisy ?? []).map((s) => [s.serviceId, s])), [d.data]);
  const vybrane = useMemo(() => {
    const h = hledat.trim().toLowerCase();
    const r = radky.filter((x) => (!jenUpozorneni || x.upozorneni.length > 0) && (!h || x.nazev.toLowerCase().includes(h)))
      .filter((x) => vsechny || jenUpozorneni || x.upozorneni.length > 0 || (posl(x.smsMesice) ?? 0) > 0 || (posl(x.zakazkyMesice) ?? 0) > 0 || (posl(x.ulozisteMesice) ?? 0) > 0 || (x.api7d ?? 0) > 0);
    const klic = (x: (typeof r)[number]): number => razeni === "sms" ? posl(x.smsMesice) ?? -1 : razeni === "uloziste" ? posl(x.ulozisteMesice) ?? -1 : razeni === "zakazky" ? posl(x.zakazkyMesice) ?? -1 : razeni === "naklady" ? x.odhadNakladuMesic ?? -1 : x.upozorneni.length * 1e6 + (x.upozorneni.some((u) => u.ton === "problem") ? 1e5 : 0) + (posl(x.smsMesice) ?? 0);
    return r.sort((a, b) => klic(b) - klic(a));
  }, [radky, jenUpozorneni, vsechny, hledat, razeni]);

  const vsechnaUpozorneni = radky.flatMap((r) => r.upozorneni);
  const soucet = (f: (r: RadekSpotreby) => number | null) => { const h = radky.map(f).filter((x): x is number => x !== null); return h.length ? h.reduce((a, b) => a + b, 0) : null; };
  const smsTed = soucet((r) => posl(r.smsMesice));
  const smsMinule = soucet((r) => r.smsMesice[r.smsMesice.length - 2] ?? null);
  const ulozTed = d.data?.prehled ? d.data.prehled.servisy.reduce((s, x) => s + (x.bajtu ?? 0), 0) + (d.data.prehled.bezServisu ?? 0) : null;
  const zakTed = soucet((r) => posl(r.zakazkyMesice));
  const nakladyTed = soucet((r) => r.odhadNakladuMesic);
  const ted = d.kdy ?? new Date();

  return (
    <>
      <Hlava nazev="Spotřeba a kapacita" cesta={cesta} puvodni
        popis="SMS, úložiště, zakázky, členové, pobočky a API po servisech – jen kde existuje zdroj. Limity z nároků, trend 6 měsíců a upozornění na nárůst, překročení a nevýhodný tarif."
        akce={<><a className="ow-btn" href={sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { z: "ziskovost", f: "spotreba" } })}>Ekonomika</a><button type="button" className="ow-btn" onClick={d.obnov} disabled={d.nacitam}>Obnovit</button></>} />
      {d.chyba && <p className="ow-hlaska" data-ton="problem">{d.chyba}</p>}
      {d.data?.nenasazeno.map((n) => <Nenasazeno key={n} co={n} />)}

      <div className="ow-kpis ow-kpis-5">
        <Kpi napoveda="Odchozí SMS segmenty v aktuálním (neukončeném) měsíci napříč servisy." nazev="SMS segmenty tento měsíc" hodnota={smsTed !== null ? cislo(smsTed) : "–"} poznamka={smsMinule !== null ? `minulý měsíc ${cislo(smsMinule)}` : undefined} nacitam={d.nacitam && !d.data} />
        <Kpi napoveda="Poslední denní měření úložiště všech servisů včetně souborů mimo servisy." nazev="Úložiště" hodnota={velikost(ulozTed)} poznamka={d.data?.prehled?.mereno ? `měřeno ${new Date(`${d.data.prehled.mereno}T12:00:00`).toLocaleDateString("cs-CZ")}` : "zatím neměřeno"} nacitam={d.nacitam && !d.data} />
        <Kpi napoveda="Skutečné zakázky založené v aktuálním měsíci (bez ukázkových a smazaných)." nazev="Zakázky tento měsíc" hodnota={zakTed !== null ? cislo(zakTed) : "–"} nacitam={d.nacitam && !d.data} />
        <Kpi napoveda="SMS a úložiště × sazby z naklady_sazby. Odhad, ne doložený náklad; bez sazeb se nepočítá." nazev="Odhad přímých nákladů" hodnota={nakladyTed !== null ? kc(nakladyTed) : "–"} neni={d.data && (!d.data.sazby || Object.values(d.data.sazby).every((x) => x === null)) ? "Sazby nezadané" : null} poznamka="tento měsíc" nacitam={d.nacitam && !d.data} />
        <Kpi napoveda="Neobvyklý nárůst, překročení limitu tarifu nebo náklady vysoko vůči ceně." nazev="Upozornění" hodnota={cislo(vsechnaUpozorneni.length)} poznamka={`${vsechnaUpozorneni.filter((u) => u.druh === "limit").length} překročení limitu`} nacitam={d.nacitam && !d.data} />
      </div>

      <KvotySupabase />

      {vsechnaUpozorneni.length > 0 && (
        <>
          <div className="ow-sec"><h2>Upozornění</h2><span>nárůst · překročení · tarif</span></div>
          <div className="ow-box">
            <ul className="pv-seznam">{vsechnaUpozorneni.slice(0, 30).map((u, i) => (
              <li key={i} style={{ flexWrap: "wrap" }}><Stav ton={u.ton}>{u.druh === "narust" ? "Nárůst" : u.druh === "limit" ? "Limit" : "Tarif"}</Stav><OdkazServisu id={u.serviceId} nazvy={nazvy} /><span className="ow-dim" style={{ minWidth: 0, flex: "1 1 240px" }}>{u.text}</span></li>
            ))}</ul>
          </div>
        </>
      )}

      <div className="ow-sec"><h2>Po servisech</h2><span>sloupce: posledních 6 měsíců, poslední je rozpracovaný</span></div>
      <div className="pv-filtry">
        <input className="ow-input" value={hledat} onChange={(e) => setHledat(e.target.value)} placeholder="Hledat servis" aria-label="Hledat servis" />
        <div className="ow-segment" role="group" aria-label="Řazení">{RAZENI.map((r) => <button key={r.id} type="button" aria-pressed={razeni === r.id} onClick={() => nastavParametry(cesta, { r: r.id === "upozorneni" ? null : r.id })}>{r.nazev}</button>)}</div>
        <label className="ow-check"><input type="checkbox" checked={jenUpozorneni} onChange={(e) => nastavParametry(cesta, { u: e.target.checked ? "1" : null })} /> Jen s upozorněním</label>
        <label className="ow-check"><input type="checkbox" checked={vsechny} onChange={(e) => nastavParametry(cesta, { v: e.target.checked ? "1" : null })} /> I servisy bez spotřeby</label>
      </div>
      <div className="ow-tabulka-obal">
        <table className="ow-tabulka" data-husta>
          <thead><tr><th>Servis</th><th className="ow-r">SMS segmenty</th><th className="ow-r" data-desktop>Úložiště</th><th className="ow-r" data-desktop>Zakázky</th><th className="ow-r" data-desktop>Členové</th><th className="ow-r" data-desktop>Pobočky</th><th className="ow-r" data-desktop>API 7 dní</th><th className="ow-r">Odhad nákladů</th></tr></thead>
          <tbody>
            {d.nacitam && !d.data ? <tr><td colSpan={8}><Skelet sirka={260} /></td></tr>
              : vybrane.length === 0 ? <tr><td colSpan={8}><Prazdno nadpis={jenUpozorneni ? "Žádný servis s upozorněním" : "Žádná spotřeba"} /></td></tr>
              : vybrane.map((r) => {
                const sms = posl(r.smsMesice);
                return (
                  <tr key={r.serviceId}>
                    <td style={{ whiteSpace: "normal" }}><OdkazServisu id={r.serviceId} nazvy={nazvy} />{r.interni && <span className="ow-dim"> · interní</span>}{r.upozorneni.length > 0 && <> <Stav ton={r.upozorneni.some((u) => u.ton === "problem") ? "problem" : "pozor"}>{r.upozorneni.length}</Stav></>}</td>
                    <td className="ow-r ow-num"><Prubeh hodnoty={r.smsMesice} popis="SMS segmenty po měsících" /> {sms === null ? "–" : cislo(sms)}{r.smsLimit !== null && <span className="ow-dim"> / {cislo(r.smsLimit)}</span>}</td>
                    <td className="ow-r ow-num" data-desktop title={popisUloziste(ulozeni.get(r.serviceId))}><Prubeh hodnoty={r.ulozisteMesice} popis="Úložiště po měsících (bajty)" /> {velikost(ulozeni.get(r.serviceId)?.bajtu ?? posl(r.ulozisteMesice))}{narust30(ulozeni.get(r.serviceId))}</td>
                    <td className="ow-r ow-num" data-desktop><Prubeh hodnoty={r.zakazkyMesice} popis="Zakázky po měsících" /> {posl(r.zakazkyMesice) === null ? "–" : cislo(posl(r.zakazkyMesice)!)}</td>
                    <td className="ow-r ow-num" data-desktop>{r.clenu ?? "–"}{r.limitClenu !== null && <span className="ow-dim"> / {r.limitClenu}</span>}</td>
                    <td className="ow-r ow-num" data-desktop>{r.pobocek ?? "–"}{r.limitPobocek !== null && <span className="ow-dim"> / {r.limitPobocek}</span>}</td>
                    <td className="ow-r ow-num" data-desktop title={r.apiPred7d !== null ? `předchozích 7 dní: ${r.apiPred7d}` : undefined}>{r.api7d === null ? "–" : cislo(r.api7d)}</td>
                    <td className="ow-r ow-num">{r.odhadNakladuMesic === null ? <span className="ow-dim">–</span> : kc(r.odhadNakladuMesic)}{r.cenaMesicne ? <div className="ow-dim" style={{ fontSize: 11 }}>platí {kc(r.cenaMesicne)}</div> : null}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <p className="ow-dim" style={{ fontSize: 12, margin: "6px 2px" }}>
        {(d.data?.prehled?.bezServisu ?? 0) > 0 && <>Mimo servisy (podpisy z portálu apod.): {velikost(d.data!.prehled!.bezServisu)}. </>}
        Zdroje: SMS a zakázky owner_spotreba_servisu, úložiště denní měření (uloziste_spotreba), členové/pobočky/API owner_spotreba_doplnek
        {d.data?.doplnek?.apiOd ? ` (API počítáno od ${new Date(d.data.doplnek.apiOd).toLocaleDateString("cs-CZ")})` : ""}. Limity z nároků members/branches (quota) a SMS limitu.
        E-maily a výpočetní výkon se po servisech neevidují – proto se neodhadují (přenosy celé platformy viz kvóty Supabase výše). Načteno {ted.toLocaleTimeString("cs-CZ")}.
      </p>
    </>
  );
}

type Ulozeni = Prehled["servisy"][number];
/** Rozpad úložiště (počet souborů, buckety) do title – jako v původním panelu. */
function popisUloziste(u: Ulozeni | undefined): string | undefined {
  if (!u || u.bajtu == null) return undefined;
  const radky = [`Souborů: ${u.souboru ?? "–"}`];
  if (u.buckety) for (const [k, v] of Object.entries(u.buckety)) radky.push(`${k}: ${velikost(v)}`);
  return radky.join("\n");
}
function narust30(u: Ulozeni | undefined) {
  if (!u || u.bajtu == null || u.bajtuPred30 == null) return null;
  const n = u.bajtu - u.bajtuPred30;
  return <div className="ow-dim" style={{ fontSize: 11 }}>{n >= 0 ? "+" : "−"}{velikost(Math.abs(n))} za 30 dní</div>;
}
