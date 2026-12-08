/**
 * Sestavení Ekonomiky za období z načtených podkladů (čisté funkce + hook).
 *
 * Manažerský pohled se omezuje na měsíce do aktuálního (budoucí předpis ani rozpočítaná
 * část roční licence za budoucí měsíce se nepočítají – srovnávají se jen uplynulé měsíce).
 */
import { useMemo } from "react";
import type { AdminData } from "../data";
import { useFinance } from "../finance/data";
import { jeMimoFinance, posunMesic, prijatoVObdobi, sestavPovinnosti, type Faktura, type Povinnost, type Vstup } from "../finance/model";
import { servisyEkonomiky, useEkonomika, useSpotreba, type EkonomikaData } from "./data";
import {
  mesiceObdobi, nakladyPoMesicich, pohybyMrr, predpisAJednorazove, sestavPrehled, sestavZiskovost, souhrnNakladu, souhrnProvizi, vyhledPravidelnych,
  type Mesic, type Obdobi, type Pravidelny, type Prehled, type SouhrnNakladu,
} from "./model";
import { mesiceGrafu, type BodToku } from "./formatEk";

export type Pohled = "penezni" | "manazersky";
const mesicDnes = (d: Date): Mesic => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export const M = (m: Mesic): Obdobi => ({ druh: "mesic", od: m, do: m, nazev: m });

export function interniServisy(fin: Vstup | null, d: AdminData): Set<string> {
  const s = new Set((d.fakturace ?? []).filter((f) => f.rezim === "interni" || f.rezim === "testovaci").map((f) => f.serviceId));
  for (const n of fin?.nastaveni ?? []) if (jeMimoFinance(n)) s.add(n.serviceId);
  return s;
}

/** Peníze přijaté v období bez interních a testovacích servisů (zrcadlové řádky faktur se nepočítají – řeší prijatoVObdobi). */
export function prijatoExterni(fin: Vstup, interni: ReadonlySet<string>, o: Obdobi): number {
  const od = new Date(`${o.od}-01T00:00:00`), doD = new Date(`${posunMesic(o.do, 1)}-01T00:00:00`);
  return prijatoVObdobi({ platby: fin.platby.filter((p) => !interni.has(p.serviceId)), prijate: fin.prijate.filter((p) => !p.serviceId || !interni.has(p.serviceId)) }, od, doD).celkem;
}

/**
 * Manažerský předpis z vícměsíčních faktur (roční předplatné): částka i úhrada se rozpočítají
 * rovným dílem do měsíců, které faktura kryje – stejně jako roční licence na straně nákladů.
 * Platby (peněžní pohled, povinnosti na obrazovce Platby) se nemění: tam je roční faktura dál
 * jedna povinnost v prvním měsíci. Měsíce mimo `mesice` se nepočítají; součet dílů přes celé
 * krytí = částka faktury (poslední díl dorovná zaokrouhlení na haléře).
 */
export function rozpocitejViceMesicni(povinnosti: readonly Povinnost[], faktury: readonly Faktura[], mesice: readonly Mesic[]): Povinnost[] {
  const vice = faktury.filter((f) => f.serviceId && (f.druh === "predplatne" || f.druh === "doplatek") && f.mesicu > 1 && f.stav !== "stornovana" && f.stav !== "storno");
  if (!vice.length) return [...povinnosti];
  const dil = (x: number, f: Faktura, m: Mesic) => {
    const i = Math.round((Number(m.slice(0, 4)) - Number(f.obdobi.slice(0, 4))) * 12 + Number(m.slice(5)) - Number(f.obdobi.slice(5)));
    const zaklad = Math.floor((x / f.mesicu) * 100) / 100;
    return i === f.mesicu - 1 ? Math.round((x - zaklad * (f.mesicu - 1)) * 100) / 100 : zaklad;
  };
  const kryje = (f: Faktura, m: Mesic) => f.obdobi <= m && m < posunMesic(f.obdobi, f.mesicu);
  const out: Povinnost[] = [];
  for (const p of povinnosti) {
    const f = vice.find((x) => x.serviceId === p.serviceId && kryje(x, p.obdobi));
    if (!f || !mesice.includes(p.obdobi)) { out.push(p); continue; }
    const uhrazenoCelkem = Math.min(f.castka, f.uhrazeno);
    const ocekavano = dil(f.castka, f, p.obdobi), uhrazeno = dil(uhrazenoCelkem, f, p.obdobi);
    out.push({
      ...p, ocekavano, uhrazeno, zbyva: Math.max(0, Math.round((ocekavano - uhrazeno) * 100) / 100),
      stav: p.stav === "bez_povinnosti" ? (uhrazeno >= ocekavano ? "zaplaceno" : "castecne") : p.stav,
      zdroj: "faktura", faktura: p.faktura ?? { id: f.id, cislo: f.cislo, stav: f.stav },
      duvod: `1/${f.mesicu} faktury ${f.cislo} (${f.mesicu} měs. od ${f.obdobi}) – manažerské rozpočítání.`,
    });
  }
  return out;
}

/** Období omezené na uplynulé a aktuální měsíce (manažerský pohled). */
export function doDneska(o: Obdobi, dnes: Date): Obdobi {
  const t = mesicDnes(dnes);
  return o.do <= t ? o : { ...o, do: t < o.od ? o.od : t };
}

export type VysledekObdobi = {
  o: Obdobi; oMan: Obdobi;
  povinnosti: Povinnost[];
  naklady: SouhrnNakladu; nakladyMan: SouhrnNakladu;
  prehled: Prehled; prehledPred: Prehled;
  provize: ReturnType<typeof souhrnProvizi>;
  interni: Set<string>;
};

export function spocitejObdobi(fin: Vstup, e: EkonomikaData, d: AdminData, o: Obdobi, pred: Obdobi, dnes: Date, vcetneInternich: boolean): VysledekObdobi {
  const interni = interniServisy(fin, d);
  const pravidelne = new Map<string, Pravidelny>(e.pravidelne.map((p) => [p.id, p]));
  const jeden = (obd: Obdobi) => {
    const oMan = doDneska(obd, dnes);
    const mesiceMan = mesiceObdobi(oMan);
    const povinnosti = rozpocitejViceMesicni(sestavPovinnosti(fin, mesiceMan, dnes), fin.faktury, mesiceMan);
    const naklady = souhrnNakladu(e.naklady, pravidelne, obd, dnes);
    const nakladyMan = souhrnNakladu(e.naklady, pravidelne, oMan, dnes);
    const provize = souhrnProvizi(e.vyuctovani, e.prijmyProvizi, e.polozkyProvizi, interni, obd);
    const base = sestavPrehled({ prijatoPredplatne: prijatoExterni(fin, interni, obd), povinnosti, jednorazove: e.jednorazove.filter((j) => vcetneInternich || !interni.has(j.serviceId)), provize, vcetneInternich, naklady: nakladyMan, o: oMan, dnes });
    // Peněžní část bere zaplacené náklady za celé období (budoucí úhrady prostě ještě nejsou).
    const pen = { ...base.penezni, naklady: naklady.zaplaceno };
    const bez = base.penezni.vysledek === null;
    pen.vysledek = bez ? null : pen.prijmy - pen.naklady;
    pen.marze = bez || pen.prijmy <= 0 ? null : (pen.prijmy - pen.naklady) / pen.prijmy;
    return { oMan, povinnosti, naklady, nakladyMan, provize, prehled: { ...base, penezni: pen } };
  };
  const t = jeden(o), p = jeden(pred);
  return { o, oMan: t.oMan, povinnosti: t.povinnosti, naklady: t.naklady, nakladyMan: t.nakladyMan, prehled: t.prehled, prehledPred: p.prehled, provize: t.provize, interni };
}

/** Body grafu toku po měsících (posledních 12, nebo měsíce delšího období). */
export function bodyToku(fin: Vstup, e: EkonomikaData, d: AdminData, o: Obdobi, dnes: Date, pohled: Pohled, vcetneInternich: boolean): BodToku[] {
  const tento = mesicDnes(dnes);
  const mesice = mesiceGrafu(o).filter((m) => m <= tento);
  const interni = interniServisy(fin, d);
  const pravidelne = new Map<string, Pravidelny>(e.pravidelne.map((p) => [p.id, p]));
  const rada = nakladyPoMesicich(e.naklady, mesice);
  const prazdne = !e.naklady.some((n) => n.stav !== "storno");
  const vObdobi = new Set(mesiceObdobi(o));
  const povPlatby = sestavPovinnosti(fin, mesice, dnes);
  // Graf: peněžní pohled nepotřebuje povinnosti, manažerský bere roční faktury po 1/12.
  const povVse = pohled === "manazersky" ? rozpocitejViceMesicni(povPlatby, fin.faktury, mesice) : povPlatby;
  const jedEx = e.jednorazove.filter((j) => vcetneInternich || !interni.has(j.serviceId));
  return mesice.map((m, i) => {
    const om = M(m);
    const pr = souhrnProvizi(e.vyuctovani, e.prijmyProvizi, e.polozkyProvizi, interni, om);
    const prov = (k: "prijato" | "vyuctovano") => pr.externi[k] + (vcetneInternich ? pr.interni[k] : 0);
    let prijmy: number, naklady: number, ocekavane: number;
    if (pohled === "penezni") {
      prijmy = prijatoExterni(fin, interni, om) + prov("prijato");
      naklady = souhrnNakladu(e.naklady, pravidelne, om, dnes).zaplaceno;
      ocekavane = rada[i].ocekavano;
    } else {
      const pj = predpisAJednorazove(povVse.filter((p) => p.obdobi === m), jedEx, om);
      prijmy = pj.predepsano + pj.jednorazove + prov("vyuctovano");
      naklady = rada[i].evidovano;
      ocekavane = rada[i].ocekavano;
    }
    return { mesic: m, prijmy, naklady, ocekavane, vysledek: prazdne ? null : prijmy - naklady, mimo: !vObdobi.has(m), neuplny: m === tento };
  });
}

/** Hook: všechna data Ekonomiky pro období (finance, náklady, spotřeba). */
export function useEkonomikaObdobi(d: AdminData, o: Obdobi, pred: Obdobi) {
  const dnes = useMemo(() => d.nacteno ?? new Date(), [d.nacteno]);
  const tento = mesicDnes(dnes);
  const odGrafu = mesiceGrafu(o)[0];
  const nejdriv = [pred.od, odGrafu, posunMesic(tento, -12)].sort()[0];
  // Faktury se čtou o rok dřív, aby se do období promítla i roční faktura vystavená před ním (rozpočítání 1/12).
  const fin = useFinance(d, posunMesic(nejdriv, -12));
  const ek = useEkonomika(d, `${posunMesic(nejdriv, -1)}-01`);
  const spot = useSpotreba(d, doDneska(o, dnes));
  return { dnes, fin, ek, spot };
}

export { servisyEkonomiky, sestavZiskovost, pohybyMrr, vyhledPravidelnych };

/** Ziskovost servisů za období (manažersky, do dneška). */
export function useZiskovost(data: AdminData, o: Obdobi, stav: ReturnType<typeof useEkonomikaObdobi>) {
  const { fin, ek, spot, dnes } = stav;
  return useMemo(() => {
    if (!fin.data || !ek.data || !spot.data) return null;
    const oMan = doDneska(o, dnes);
    const mesiceMan = mesiceObdobi(oMan);
    const povinnosti = rozpocitejViceMesicni(sestavPovinnosti(fin.data, mesiceMan, dnes), fin.data.faktury, mesiceMan);
    return sestavZiskovost({ servisy: servisyEkonomiky(data, ek.data, oMan), povinnosti, jednorazove: ek.data.jednorazove, vyuctovani: ek.data.vyuctovani, naklady: ek.data.naklady, spotreba: spot.data, sazby: ek.data.sazby, o: oMan });
  }, [fin.data, ek.data, spot.data, data, o, dnes]);
}
