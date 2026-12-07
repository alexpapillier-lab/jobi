/**
 * Ukázkový zdroj analytiky – stejné servisy jako `../demo.ts`, deterministická
 * data (stejný servis = stejná čísla), žádná síť. Načítá se dynamicky jen ve
 * vývoji s `?demo=`, takže v produkčním buildu není.
 */
import { demoData } from "../demo";
import { FUNKCE, vyhodnot, type Fakta, type Pouziti } from "./funkce";
import type { AdopceVsech, AnalytikaServisu, LiveVysledek, TypUdalosti, Udalost, ZdrojAnalytiky } from "./zdroj";
import { denPraha, naDny, type Obdobi } from "./rady";

const DEN = 86_400_000;

function nahoda(seed: number) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
function seedZId(id: string) { let h = 2166136261; for (const c of id) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

type Profil = { id: string; tempo: number; pokles: boolean; novy: boolean; vypnuty: boolean; clenu: number; index: number };

function profily(): Profil[] {
  const d = demoData();
  if (!d) return [];
  // Zakázky po servisech jedním průchodem (dřív filtr přes všechny řádky pro
  // každý servis: při ?demo=1000 ~1 s na každé otevření analytiky).
  const poServisech = new Map<string, { created_at: string }[]>();
  for (const r of d.zakazky?.radky ?? []) {
    const a = poServisech.get(r.service_id);
    if (a) a.push(r); else poServisech.set(r.service_id, [r]);
  }
  return d.servisy.map((s, index) => {
    const zak = poServisech.get(s.service_id) ?? [];
    const ted = Date.now();
    const z30 = zak.filter((r) => ted - new Date(r.created_at).getTime() <= 30 * DEN).length;
    const z60 = zak.length - z30;
    return { id: s.service_id, tempo: Math.max(z30, z60) / 30, pokles: z60 >= 4 && z30 < z60 / 2, novy: zak.length === 0 && s.active !== false, vypnuty: s.active === false, clenu: s.member_count ?? 1, index };
  });
}

/** Časy událostí za `dni` dní s týdenním rytmem (víkend slabší) a případným poklesem. */
function casy(p: Profil, dni: number, sul: number, podil = 1): string[] {
  const r = nahoda(seedZId(p.id) + sul);
  const out: string[] = [];
  const ted = Date.now();
  if (p.novy || p.vypnuty) return out;
  for (let den = 0; den < dni; den++) {
    const t = ted - den * DEN;
    const vikend = [0, 6].includes(new Date(t).getDay());
    // Klesající servis: posledních 30 dní třetinové tempo.
    const tempo = p.tempo * podil * (vikend ? 0.25 : 1.2) * (p.pokles && den < 30 ? 0.33 : 1) * (den > 300 ? 0.7 : 1);
    let n = Math.floor(tempo); if (r() < tempo - n) n++;
    for (let i = 0; i < n; i++) out.push(new Date(t - r() * 9 * 3_600_000).toISOString());
  }
  return out;
}

function fakta(p: Profil, naroky: Set<string>): Fakta {
  const r = nahoda(seedZId(p.id) + 7);
  return {
    naroky, rezervaceZapnuto: r() > 0.6, pokladnaZapnuto: r() > 0.5, reportNastaven: naroky.has("pdf_reporty") ? r() > 0.3 : false, icoVyplneno: p.index % 6 !== 5,
    produktu: r() > 0.35 ? Math.floor(r() * 400) : 0, pobocek: naroky.has("branches") ? 1 + Math.floor(r() * 3) : 1, smsCislo: naroky.has("sms"),
    smsAutomaci: Math.floor(r() * 4), apiTokenu: (naroky.has("api_catalog") || naroky.has("api_inventory")) && r() > 0.3 ? 1 : 0, pravidelAutomatizaci: r() > 0.7 ? 2 : 0,
    dpd: { zapnuto: r() > 0.75, maKlic: r() > 0.4 }, ucetni: naroky.has("accounting") ? { aktivni: true, chyba: r() > 0.7 ? "Neplatný API klíč" : null } : { aktivni: false, chyba: null },
  };
}

/** Kolik použití funkce za den (vůči tempu zakázek). */
const PODIL: Record<string, number> = { zakazky: 1, portal: 0.6, sms: 1.8, recenze: 0.2, sklad: 0.5, pobocky: 0.15, reklamace: 0.05, tym: 0.7, automatizace: 0.9, dokumenty: 0.8, pdf_reporty: 0.035, dpd: 0.1, rezervace: 0.25, web_formular: 0.2, api: 3, faktury: 0.4, ucetnictvi: 0.38, pokladna: 1.1 };

function pouziti(p: Profil, f: Fakta, fnId: string, obdobi: number): Pouziti {
  const fn = FUNKCE.find((x) => x.id === fnId)!;
  const narok = fn.narok ? fn.narok.some((m) => f.naroky?.has(m)) : true;
  const akt = fn.aktivace ? fn.aktivace.test(f) : narok;
  const r = nahoda(seedZId(p.id + fnId));
  // Někdo má zapnuto a nepoužívá – realistický stav, který má pohled ukázat.
  const pouziva = narok && akt !== false && (fnId === "zakazky" || fnId === "sms" ? true : r() > 0.3);
  if (!pouziva) return { pocet: 0, posledni: r() > 0.5 && narok ? new Date(Date.now() - (120 + r() * 200) * DEN).toISOString() : null };
  const c = casy(p, obdobi, fnId.length * 31, PODIL[fnId] ?? 0.3);
  return { pocet: c.length, posledni: c[0] ?? new Date(Date.now() - (obdobi + r() * 60) * DEN).toISOString() };
}

function narokyMapa(): Map<string, Set<string>> {
  const m = new Map<string, Set<string>>();
  for (const n of demoData()?.naroky ?? []) if (n.active) { const s = m.get(n.service_id) ?? new Set<string>(); s.add(n.module); m.set(n.service_id, s); }
  return m;
}

const pockej = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const demoZdroj: ZdrojAnalytiky = {
  async servis(id, obdobi: Obdobi) {
    await pockej(250);
    const p = profily().find((x) => x.id === id);
    const naroky = narokyMapa().get(id) ?? new Set<string>();
    const ted = new Date();
    const dniRady = Math.max(60, obdobi * 2);
    if (!p) throw new Error("Servis v ukázkových datech není");
    const f = fakta(p, naroky);
    // Posledních 60 dní z týchž ukázkových zakázek jako seznam a Přehled (jeden zdroj),
    // starší historie se dopočítá stejným tempem.
    const hranice = ted.getTime() - 60 * DEN;
    const zakazkySeznamu = (demoData()?.zakazky?.radky ?? []).filter((z) => z.service_id === id).map((z) => z.created_at);
    const zal = [...zakazkySeznamu, ...casy(p, dniRady, 1).filter((c) => new Date(c).getTime() < hranice)].sort((a, b) => (a < b ? 1 : -1));
    const dok = casy(p, dniRady, 2, 0.9);
    const r = nahoda(seedZId(id) + 3);
    const lide = Array.from({ length: p.clenu }, (_, i) => `u${i}`);
    const cinnost = casy(p, obdobi, 4, 3.2).map((c) => ({ created_at: c, changed_by: lide[Math.floor(r() * Math.max(1, Math.ceil(p.clenu * 0.8)))] ?? null }));
    const chybovy = p.index % 9 === 5;
    const vytvoren = new Date(ted.getTime() - (p.novy ? 9 : 120 + (p.index % 500)) * DEN).toISOString();
    return {
      nacteno: ted, obdobi, dniRady, zdroj: "ukazka",
      zalozene: { dny: naDny(zal), posledni: zal[0] ?? null, uplne: true },
      dokoncene: { dny: naDny(dok), posledni: [...dok].sort().at(-1) ?? null, uplne: true },
      cinnost: { dny: naDny(cinnost.map((c) => c.created_at)), lide: new Set(cinnost.map((c) => c.changed_by).filter(Boolean)).size, posledni: cinnost.map((c) => c.created_at).sort().at(-1) ?? null, uplne: true },
      // Telemetrie: každý člen má poslední den, většina v posledním týdnu.
      clenove: lide.map((_, i) => ({ den: denPraha(new Date(ted.getTime() - Math.floor(r() * (i === 0 ? 2 : 12)) * DEN)), platforma: ["macos", "web", "windows"][(p.index + i) % 3], verze: (p.index + i) % 5 === 0 ? "2.13.2" : "2.14.0" })),
      platformy: chybovy ? [{ platforma: "web", pocet: 14 }, { platforma: "macos", pocet: 3 }] : [],
      verze: chybovy ? [{ verze: "2.13.2", pocet: 12 }, { verze: "2.14.0", pocet: 5 }] : [],
      fakta: f,
      funkce: FUNKCE.map((fn) => vyhodnot(fn, f, pouziti(p, f, fn.id, obdobi))),
      cyklus: {
        zalozen: vytvoren,
        config: { companyData: p.index % 6 === 5 ? { name: "Servis" } : { name: "Servis", ico: "12345678", addressStreet: "Hlavní 1", addressCity: "Praha", phone: "+420 000 000 000" }, abbreviation: p.index % 7 === 3 ? "" : "SRV1" },
        prvniZakazka: zal.length ? zal[zal.length - 1] : null,
        prvniDokoncena: dok.length ? dok[dok.length - 1] : null,
        zakazekCelkem: zal.length ? zal.length * 3 : 0,
        sablonyUlozene: p.index % 3 === 0,
        moduly: [...naroky].filter((m) => m !== "access").map((m, i) => ({ module: m, od: new Date(new Date(vytvoren).getTime() + (10 + i * 20) * DEN).toISOString() })),
        prvniPlatba: p.novy ? null : new Date(new Date(vytvoren).getTime() + 30 * DEN).toISOString().slice(0, 10),
      },
      dotazu: 0,
    } satisfies AnalytikaServisu;
  },

  async onboarding() {
    await pockej(200);
    const config = new Map<string, Record<string, unknown>>();
    for (const p of profily()) {
      config.set(p.id, {
        companyData: p.index % 6 === 5 ? { name: "Servis" } : p.novy && p.index % 2 ? { name: "Servis", ico: "12345678" } : { name: "Servis", ico: "12345678", addressStreet: "Hlavní 1", addressCity: "Praha", phone: "+420 000 000 000" },
        abbreviation: p.index % 7 === 3 ? "" : "SRV1",
      });
    }
    return { nacteno: new Date(), config, uplne: true, dotazu: 0 };
  },

  async adopce(obdobi, servisIds) {
    await pockej(400);
    const naroky = narokyMapa();
    const prof = new Map(profily().map((p) => [p.id, p]));
    const servisy = new Map(servisIds.filter((id) => prof.has(id)).map((id) => {
      const p = prof.get(id)!;
      const f = fakta(p, naroky.get(id) ?? new Set());
      return [id, FUNKCE.map((fn) => vyhodnot(fn, f, pouziti(p, f, fn.id, obdobi)))];
    }));
    return { nacteno: new Date(), obdobi, servisy, neuplne: [], dotazu: 0 } satisfies AdopceVsech;
  },

  async live(hodin) {
    await pockej(200);
    const ted = Date.now();
    const r = nahoda(Math.floor(ted / 60_000));
    const prof = profily().filter((p) => !p.vypnuty && !p.novy);
    const typy: TypUdalosti[] = ["zakazka", "zakazka", "zakazka", "dokoncena", "dokoncena", "sms", "sms", "faktura", "portal", "web", "clen", "modul", "chyba"];
    const udalosti: Udalost[] = [];
    const pocet = Math.min(400, Math.round(hodin * Math.max(1, prof.length) * 0.4));
    for (let i = 0; i < pocet && prof.length; i++) {
      const p = prof[Math.floor(r() * prof.length)];
      const typ = typy[Math.floor(r() * typy.length)];
      udalosti.push({ id: `demo:${i}`, typ, servisId: p.id, cas: new Date(ted - r() * hodin * 3_600_000).toISOString(), detail: typ === "modul" ? "sms" : typ === "chyba" ? "edge.sms_send_failed · 4×" : undefined });
    }
    udalosti.sort((a, b) => (a.cas < b.cas ? 1 : -1));
    return { udalosti, nacteno: new Date(), neuplne: [], dotazu: 0 } satisfies LiveVysledek;
  },
};
