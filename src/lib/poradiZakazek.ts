/**
 * Ruční pořadí zakázek v zobrazení „Podle statusu“.
 *
 * Každý si řadí sám pro sebe (2. 12. 2026, majitel: „každý sám“). Pořadí se
 * drží v localStorage pod jedním klíčem a sdílí se mezi zařízeními člověka
 * stejně jako ostatní osobní volby (personalPreferencesSync).
 *
 * Uloženo je jen to, co člověk ručně seřadil: pro servis a stav seznam id.
 * Zakázka, která v seznamu není (nová, nebo právě přepnutá do stavu), jde
 * na konec – jako fronta, nejstarší první. Dokud stav nikdo neseřadil,
 * zůstává výchozí pořadí (nejnovější nahoře).
 */
import { useCallback, useEffect, useState } from "react";

export const KLIC_PORADI_ZAKAZEK = "jobi_poradi_zakazek_v1";
export const UDALOST_PORADI_ZAKAZEK = "jobi:poradi-zakazek";
/** Víc id na stav se nedrží – co přeteče, spadne na konec jako neseřazené. */
export const MAX_NA_STAV = 500;

/** status → id v ručním pořadí */
export type PoradiServisu = Record<string, string[]>;
type Mapa = Record<string, PoradiServisu>;

export type Polozka = { id: string; createdMs: number };

/** Uložené v uloženém pořadí, pak zbytek od nejstaršího. Bez uloženého seznamu se nic nemění. */
export function seradit<T extends Polozka>(polozky: readonly T[], ulozene: readonly string[] | undefined): T[] {
  if (!ulozene || ulozene.length === 0) return [...polozky];
  const index = new Map(ulozene.map((id, i) => [id, i]));
  const serazene = polozky.filter((p) => index.has(p.id)).sort((a, b) => index.get(a.id)! - index.get(b.id)!);
  const zbytek = polozky.filter((p) => !index.has(p.id)).sort((a, b) => a.createdMs - b.createdMs);
  return [...serazene, ...zbytek];
}

/**
 * Nový uložený seznam po přesunu `id` před / za `cilId`. `zobrazene` je
 * pořadí, které člověk právě vidí – jeho neuložené položky se do seznamu
 * dopíšou, ať se po přesunu nic nepřehází. Id skrytá filtrem zůstávají.
 */
export function presunout(ulozene: readonly string[] | undefined, zobrazene: readonly string[], id: string, cilId: string, za: boolean): string[] {
  if (id === cilId) return [...(ulozene ?? [])];
  const seznam = [...(ulozene ?? [])];
  const v = new Set(seznam);
  for (const z of zobrazene) if (!v.has(z)) { seznam.push(z); v.add(z); }
  const bez = seznam.filter((x) => x !== id);
  const i = bez.indexOf(cilId);
  if (i < 0) return seznam.slice(0, MAX_NA_STAV);
  bez.splice(za ? i + 1 : i, 0, id);
  return bez.slice(0, MAX_NA_STAV);
}

/**
 * Zakázka, která je vidět v jiném stavu, než ve kterém je uložená, se ze
 * seznamu vyhodí – po návratu do stavu tak půjde na konec, ne na staré místo.
 * Vrací null, když se nic nezměnilo.
 */
export function vycistit(poradi: PoradiServisu, viditelne: readonly { id: string; stav: string | null }[]): PoradiServisu | null {
  const stavPodleId = new Map(viditelne.map((v) => [v.id, v.stav]));
  let zmena = false;
  const dalsi: PoradiServisu = {};
  for (const [stav, ids] of Object.entries(poradi)) {
    const zustava = ids.filter((id) => !stavPodleId.has(id) || stavPodleId.get(id) === stav);
    if (zustava.length !== ids.length) zmena = true;
    if (zustava.length > 0) dalsi[stav] = zustava;
    else if (ids.length > 0) zmena = true;
  }
  return zmena ? dalsi : null;
}

function nactiMapu(): Mapa {
  try {
    const raw = localStorage.getItem(KLIC_PORADI_ZAKAZEK);
    const d = raw ? JSON.parse(raw) : {};
    return d && typeof d === "object" && !Array.isArray(d) ? (d as Mapa) : {};
  } catch {
    return {};
  }
}

function ulozMapu(mapa: Mapa): void {
  try {
    localStorage.setItem(KLIC_PORADI_ZAKAZEK, JSON.stringify(mapa));
  } catch {
    /* plné nebo zakázané úložiště – pořadí se jen nezapamatuje */
  }
  // Ostatní místa na stránce a sync osobních voleb.
  window.dispatchEvent(new CustomEvent(UDALOST_PORADI_ZAKAZEK));
}

export function nactiPoradi(serviceId: string | null): PoradiServisu {
  if (!serviceId) return {};
  const p = nactiMapu()[serviceId];
  if (!p || typeof p !== "object") return {};
  const out: PoradiServisu = {};
  for (const [stav, ids] of Object.entries(p)) if (Array.isArray(ids)) out[stav] = ids.filter((x): x is string => typeof x === "string");
  return out;
}

export function ulozPoradi(serviceId: string, poradi: PoradiServisu): void {
  const mapa = nactiMapu();
  if (Object.keys(poradi).length === 0) delete mapa[serviceId];
  else mapa[serviceId] = poradi;
  ulozMapu(mapa);
}

/** Zapomene ruční pořadí všech servisů (tlačítko v Nastavení). */
export function zrusitVsechnoPoradi(): void {
  ulozMapu({});
}

export function usePoradiZakazek(serviceId: string | null) {
  const [poradi, setPoradi] = useState<PoradiServisu>(() => nactiPoradi(serviceId));
  useEffect(() => {
    const obnov = () => setPoradi(nactiPoradi(serviceId));
    obnov();
    window.addEventListener(UDALOST_PORADI_ZAKAZEK, obnov);
    return () => window.removeEventListener(UDALOST_PORADI_ZAKAZEK, obnov);
  }, [serviceId]);

  const presun = useCallback((stav: string, zobrazene: string[], id: string, cilId: string, za: boolean) => {
    if (!serviceId) return;
    const aktualni = nactiPoradi(serviceId);
    ulozPoradi(serviceId, { ...aktualni, [stav]: presunout(aktualni[stav], zobrazene, id, cilId, za) });
  }, [serviceId]);

  const vycisti = useCallback((viditelne: { id: string; stav: string | null }[]) => {
    if (!serviceId) return;
    const dalsi = vycistit(nactiPoradi(serviceId), viditelne);
    if (dalsi) ulozPoradi(serviceId, dalsi);
  }, [serviceId]);

  return { poradi, presun, vycisti };
}
