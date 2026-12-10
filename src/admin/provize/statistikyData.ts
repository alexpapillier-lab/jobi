/**
 * Statistiky provizí – načtení. Jen čtení: RPC provize_statistiky (jen majitel
 * aplikace) a odhad rozpracovaných provize_cekajici. Žádná synchronizace ani zápis.
 *
 * Ukázkový režim: smyšlená data, žádný požadavek na backend.
 */
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { jeDemo } from "../demoRezim";
import { mesicZData, posunMesic } from "../finance/model";
import { zRpc, type StatData, type StatRadek } from "./statistiky";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (): any => supabase;
const chyba = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e));

export type StavStatistik = { data: StatData | null; cekajici: number | null; chyba: string | null; nacitam: boolean; obnov: () => void };

export function useStatistikyProvizi(od: string, dnes: Date): StavStatistik {
  const [verze, setVerze] = useState(0);
  const klic = `${od}|${verze}`;
  const [s, setS] = useState<{ klic: string | null; data: StatData | null; cekajici: number | null; chyba: string | null }>({ klic: null, data: null, cekajici: null, chyba: null });
  useEffect(() => {
    let zruseno = false;
    nactiStatistiky(od, dnes).then(
      (r) => { if (!zruseno) setS({ klic, ...r, chyba: null }); },
      (e: unknown) => { if (!zruseno) setS((x) => ({ ...x, klic, chyba: chyba(e) })); },
    );
    return () => { zruseno = true; };
  }, [klic]); // eslint-disable-line react-hooks/exhaustive-deps
  const aktualni = s.klic === klic;
  // Starší data nechá vidět, dokud se nenačtou nová (přepnutí období neblikne).
  return { data: s.data, cekajici: s.cekajici, chyba: aktualni ? s.chyba : null, nacitam: !aktualni, obnov: () => setVerze((v) => v + 1) };
}

async function nactiStatistiky(od: string, dnes: Date): Promise<{ data: StatData; cekajici: number | null }> {
  if (jeDemo()) { await new Promise((r) => setTimeout(r, 150)); return { data: demoStatistiky(dnes), cekajici: 1380 }; }
  if (!db()) throw new Error("Supabase není nastavený.");
  const { data, error } = await db().rpc("provize_statistiky", { p_od: od });
  if (error) throw new Error(/provize_statistiky/.test(error.message) && /not find|does not exist/i.test(error.message) ? "Na serveru ještě není funkce provize_statistiky (migrace 20270113100000)." : error.message);
  const d = zRpc(data);
  // Odhad rozpracovaných je doplněk – chyba nevadí (jako na obrazovce Provize).
  let cekajici: number | null = 0;
  for (const s of d.servisy) {
    const { data: c, error: e } = await db().rpc("provize_cekajici", { p_service_id: s.id });
    if (e || !c || typeof c !== "object") { cekajici = null; break; }
    cekajici += Number((c as { provize?: unknown }).provize) || 0;
  }
  return { data: d, cekajici };
}

// ── Ukázková data ──────────────────────────────────────────────────────────

/** Deterministická „náhoda“ (stejná ukázka při každém otevření). */
function nahoda(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }

export function demoStatistiky(dnes: Date): StatData {
  const rnd = nahoda(42);
  const servisy = [{ id: "demo-servis-a", nazev: "Ukázkový servis A", sazba: 0.075 }, { id: "demo-servis-b", nazev: "Ukázkový servis B", sazba: 0.05 }];
  const znacky = ["Apple", "Samsung", "Xiaomi", "Dyson", "Lenovo"];
  const opravy = [["Výměna displeje", 2490], ["Výměna baterie", 1290], ["Výměna konektoru", 990], ["Výměna zadního skla", 1790], ["Čištění a údržba", 690], ["Výměna těla", 2190]] as const;
  const radky: StatRadek[] = [];
  const vyuctovani: StatData["vyuctovani"] = [];
  const prijmy: StatData["prijmy"] = [];
  const tento = mesicZData(dnes);
  let id = 1;
  for (let o = -26; o <= 0; o++) {
    const m = posunMesic(tento, o);
    const [r, mm] = m.split("-").map(Number);
    const sezona = mm === 12 ? 1.3 : mm === 9 ? 1.2 : mm === 8 ? 0.7 : 1;
    const dniMesice = o === 0 ? dnes.getDate() : new Date(r, mm, 0).getDate();
    for (const [si, s] of servisy.entries()) {
      const pocet = Math.round((si === 0 ? 70 + (o + 26) * 2.5 : 30) * sezona * (dniMesice / 30) * (0.85 + rnd() * 0.3));
      const vyuId = 10_000 + id;
      let soucet = 0;
      for (let k = 0; k < pocet; k++) {
        const den = 1 + Math.floor(rnd() * dniMesice);
        const [nazev, cena] = opravy[Math.floor(rnd() * opravy.length)];
        const vylouceno = si === 0 && (nazev === "Výměna těla" || nazev === "Výměna baterie");
        const zaklad = vylouceno ? 0 : cena;
        const provize = Math.round(zaklad * s.sazba * 100) / 100;
        const zapsanoAt = `${m}-${String(den).padStart(2, "0")}T12:00:00+00:00`;
        radky.push({ id: id++, servis: s.id, kod: `DEMO${si}${m.replace("-", "")}${k}`, poradi: 0, zaklad, zakladPlny: cena, sazba: s.sazba, provize, zapsanoAt,
          vyuctovaniId: o < 0 && !vylouceno ? vyuId : null, vyrazeno: vylouceno, jenVyloucene: vylouceno, keKontrole: o === 0 && k === 0, zakazka: true,
          pobocka: si === 0 && k % 3 === 0 ? "Pobočka Sever" : "Hlavní pobočka", znacka: znacky[Math.floor(rnd() * znacky.length)], opravy: [{ nazev, cena, pocita: !vylouceno }] });
        if (o < 0 && !vylouceno) soucet += provize;
      }
      if (si === 1 && o < 0) { radky.push({ id: id++, servis: s.id, kod: `MESICNI-${m}`, poradi: 0, zaklad: 0, zakladPlny: null, sazba: null, provize: 344, zapsanoAt: `${m}-03T09:00:00+00:00`, vyuctovaniId: vyuId, vyrazeno: false, jenVyloucene: false, keKontrole: false, zakazka: false, pobocka: null, znacka: null, opravy: null }); soucet += 344; }
      if (o < 0) {
        const created = `${posunMesic(m, 1)}-03T09:00:00+00:00`;
        vyuctovani.push({ id: vyuId, serviceId: s.id, oznaceni: m, soucetProvize: Math.round(soucet * 100) / 100, createdAt: created, vyplacenoAt: null });
        if (o < -2) prijmy.push({ id: `demo-p-${vyuId}`, vyuctovaniId: vyuId, prijato: `${posunMesic(m, 1)}-13`, castka: Math.round(soucet * 100) / 100, zdroj: "hotove", fakturaId: null, zruseno: false, poznamka: null });
        else if (o === -2) prijmy.push({ id: `demo-p-${vyuId}`, vyuctovaniId: vyuId, prijato: `${posunMesic(m, 1)}-13`, castka: Math.round(soucet * 50) / 100, zdroj: "hotove", fakturaId: null, zruseno: false, poznamka: null });
      }
    }
  }
  radky.push({ id: id++, servis: servisy[0].id, kod: "RUCNI-1", poradi: 0, zaklad: 0, zakladPlny: null, sazba: null, provize: -350, zapsanoAt: `${posunMesic(tento, -1)}-20T10:00:00+00:00`, vyuctovaniId: null, vyrazeno: false, jenVyloucene: false, keKontrole: false, zakazka: false, pobocka: null, znacka: null, opravy: null });
  return { servisy, radky, vyuctovani, prijmy };
}
