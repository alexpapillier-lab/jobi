/**
 * Životní cyklus servisu: kroky od založení po pravidelné používání.
 * „Základní nastavení“ je přesně to, co zákazník vidí v aplikaci na kartě
 * První kroky (`onboardingKroky`) – stejná pravidla, žádná druhá definice.
 * Volitelné kroky (další moduly, placený tarif u interních) se nikdy nehlásí
 * jako nesplněná povinnost.
 */
import { onboardingKroky } from "../../lib/onboardingKroky";
import type { CyklusData } from "./zdroj";
import { aktivnichDni, radaZeDnu, type Dny } from "./rady";

export type KrokCyklu = {
  id: string;
  nazev: string;
  stav: "hotovo" | "ceka" | "nevime";
  kdy?: string | null;
  volitelny?: boolean;
  popis: string;
  /** Podkroky (základní nastavení). */
  podkroky?: { nazev: string; hotovo: boolean; volitelny?: boolean; kdy?: string | null }[];
};

/** Pravidelné používání = aspoň 8 dní se založenou zakázkou za posledních 30 (≈ 2 dny týdně). */
export const PRAVIDELNE_DNI = 8;

export function krokyCyklu(c: CyklusData, o: { clenu: number | null; plati: boolean | null; dnyZakazek: Dny | null; ted: Date }): KrokCyklu[] {
  const onboard = c.config ? onboardingKroky({ config: c.config as never, zakazek: c.zakazekCelkem ?? 0, ukazkovych: 0, clenu: o.clenu ?? 0, jobiDocsBezi: false, desktop: false, odkazJobiDocs: "", sablonyUlozene: c.sablonyUlozene ?? false }) : null;
  const povinne = onboard?.filter((k) => !k.volitelny && ["firma", "zkratka", "kontakt"].includes(k.id)) ?? null;
  // Čas prvního splnění kroku (telemetrie onboarding_kroky); nastavení je hotové posledním z povinných.
  const kdyKroku = (id: string) => c.krokyHotovo?.[id] ?? null;
  const casyPovinnych = povinne?.every((k) => k.hotovo) ? povinne.map((k) => kdyKroku(k.id)) : null;
  const nastaveniKdy = casyPovinnych && casyPovinnych.every(Boolean) ? (casyPovinnych as string[]).sort().at(-1) ?? null : null;
  const pravidelne = o.dnyZakazek ? aktivnichDni(radaZeDnu(o.dnyZakazek, o.ted, 30).hodnoty) : null;
  return [
    { id: "zalozeni", nazev: "Založení servisu", stav: c.zalozen ? "hotovo" : "nevime", kdy: c.zalozen, popis: "Registrace majitele a založení servisu (v datech je jeden okamžik)." },
    {
      id: "nastaveni", nazev: "Základní nastavení", stav: povinne ? (povinne.every((k) => k.hotovo) ? "hotovo" : "ceka") : "nevime",
      kdy: nastaveniKdy,
      popis: "Údaje firmy, zkratka a kontakt – stejné kroky jako karta První kroky v aplikaci.",
      podkroky: onboard?.map((k) => ({ nazev: k.label, hotovo: k.hotovo, volitelny: k.volitelny || !["firma", "zkratka", "kontakt"].includes(k.id), kdy: k.hotovo ? kdyKroku(k.id) : null })),
    },
    { id: "prvni-zakazka", nazev: "První zakázka", stav: c.zakazekCelkem === null ? "nevime" : c.prvniZakazka ? "hotovo" : "ceka", kdy: c.prvniZakazka, popis: "První skutečná zakázka (bez ukázkových a smazaných)." },
    { id: "prvni-dokoncena", nazev: "První dokončená zakázka", stav: c.zakazekCelkem === null ? "nevime" : c.prvniDokoncena ? "hotovo" : "ceka", kdy: c.prvniDokoncena, popis: "První zakázka s vyplněným časem dokončení." },
    { id: "moduly", nazev: "Další moduly", stav: c.moduly === null ? "nevime" : c.moduly.length ? "hotovo" : "ceka", kdy: c.moduly?.[0]?.od ?? null, volitelny: true, popis: c.moduly?.length ? `Zapnuto: ${c.moduly.length}` : "Volitelné – žádný modul navíc." },
    { id: "placeny", nazev: "Placený tarif", stav: o.plati === null ? "nevime" : o.plati || c.prvniPlatba ? "hotovo" : "ceka", kdy: c.prvniPlatba, volitelny: true, popis: "První zapsaná měsíční platba." },
    { id: "pravidelne", nazev: "Pravidelné používání", stav: pravidelne === null ? "nevime" : pravidelne >= PRAVIDELNE_DNI ? "hotovo" : "ceka", popis: pravidelne === null ? "Nedostupné." : `${pravidelne} dní se založenou zakázkou za posledních 30 (pravidlo: aspoň ${PRAVIDELNE_DNI}).` },
  ];
}

/** Názvy nesplněných povinných kroků základního nastavení. */
export function chybiVNastaveni(kroky: KrokCyklu[]): string[] | null {
  const n = kroky.find((k) => k.id === "nastaveni");
  if (!n || n.stav === "nevime") return null;
  return (n.podkroky ?? []).filter((p) => !p.hotovo && !p.volitelny).map((p) => p.nazev.replace(/^(Vyplňte|Nastavte|Doplňte) /, ""));
}

/** Fáze pro hlavičku: poslední hotový povinný krok. */
export function fazeCyklu(kroky: KrokCyklu[]): string {
  const povinne = kroky.filter((k) => !k.volitelny);
  const prvniChybi = povinne.find((k) => k.stav !== "hotovo");
  if (!prvniChybi) return "Pravidelně používá";
  if (prvniChybi.stav === "nevime") return "Nedostupné";
  return `Čeká: ${prvniChybi.nazev.toLowerCase()}`;
}
