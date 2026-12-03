/**
 * Pravidla přiřazení firmy (IČO) podle zařízení – krok 2 více firem.
 *
 * V Nastavení → Firmy se nastaví: pro pobočku (nebo všechny) a pro značku,
 * kategorii nebo konkrétní model z katalogu Zařízení → firma. Při příjmu
 * se firma zakázky předvyplní podle nejpřesnějšího pravidla, které sedí:
 * model > kategorie > značka > „vše ostatní“; pravidlo pro konkrétní pobočku
 * má přednost před pravidlem pro všechny pobočky. Ručně jde firmu změnit.
 *
 * Pravidla leží v configu servisu pod `firmyPravidla`. Aplikace nevybírá
 * firmu podle toho, kolik jí zbývá do limitu – jen podle těchto pravidel.
 */
import { useEffect, useState } from "react";
import { loadServiceConfig, subscribeServiceConfig, UDALOST_ZMENY_CONFIGU, type ServiceConfig } from "./serviceSettingsSync";

export type TypPravidla = "model" | "kategorie" | "znacka" | "vse";

export type PravidloFirmy = {
  id: string;
  /** Pobočka, pro kterou pravidlo platí; null = všechny pobočky. */
  pobockaId: string | null;
  typ: TypPravidla;
  /** Id modelu / kategorie / značky z katalogu; u „vse“ null. */
  cilId: string | null;
  /** Firma, na kterou zakázka připadne; null = hlavní firma. */
  firmaId: string | null;
};

export const KLIC_PRAVIDEL = "firmyPravidla";

const VAHA: Record<TypPravidla, number> = { model: 3, kategorie: 2, znacka: 1, vse: 0 };

export const POPIS_TYPU: Record<TypPravidla, string> = {
  model: "Model",
  kategorie: "Kategorie",
  znacka: "Značka",
  vse: "Vše ostatní",
};

export function normalizujPravidla(raw: unknown): PravidloFirmy[] {
  if (!Array.isArray(raw)) return [];
  const out: PravidloFirmy[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const typ = o.typ === "model" || o.typ === "kategorie" || o.typ === "znacka" || o.typ === "vse" ? o.typ : null;
    if (!typ || typeof o.id !== "string") continue;
    const cilId = typeof o.cilId === "string" && o.cilId ? o.cilId : null;
    if (typ !== "vse" && !cilId) continue;
    out.push({
      id: o.id,
      pobockaId: typeof o.pobockaId === "string" && o.pobockaId ? o.pobockaId : null,
      typ,
      cilId: typ === "vse" ? null : cilId,
      firmaId: typeof o.firmaId === "string" && o.firmaId ? o.firmaId : null,
    });
  }
  return out;
}

/** Model z katalogu s cestou nahoru (kategorie, značka) a celým názvem, jak ho píše příjem. */
export type ModelKatalogu = { id: string; categoryId: string; brandId: string | null; brandName: string; fullName: string; name: string };

const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Zařízení z příjmu (text „Dyson V15“) → model katalogu. Přesná shoda
 * celého názvu nebo názvu modelu; jinak aspoň značka, kterou název začíná
 * (ručně napsané zařízení mimo katalog).
 */
export function zarazZarizeni(label: string, modely: readonly ModelKatalogu[]): { modelId: string | null; kategorieId: string | null; znackaId: string | null } {
  let n = norm(label);
  if (!n) return { modelId: null, kategorieId: null, znackaId: null };
  // Starší zakázky mají značku dvakrát („Dyson Dyson V12“, opraveno 23. 11. 2026).
  for (const z of new Set(modely.map((m) => norm(m.brandName)).filter(Boolean))) {
    if (n.startsWith(`${z} ${z} `)) n = n.slice(z.length + 1);
  }
  const model = modely.find((m) => norm(m.fullName) === n) ?? modely.find((m) => norm(m.name) === n)
    // Název s dovětkem („Dyson V8 kartáč“, „Dyson Gen5detect + kartáč“): nejdelší model, kterým začíná.
    ?? [...modely]
      .filter((m) => [norm(m.fullName), norm(m.name)].some((x) => x.length >= 3 && n.startsWith(x) && /^[\s+\-–(,/]/.test(n.slice(x.length))))
      .sort((a, b) => norm(b.fullName).length - norm(a.fullName).length)[0];
  if (model) return { modelId: model.id, kategorieId: model.categoryId, znackaId: model.brandId };
  const znacka = modely.find((m) => m.brandName && (n === norm(m.brandName) || n.startsWith(`${norm(m.brandName)} `)));
  return { modelId: null, kategorieId: null, znackaId: znacka?.brandId ?? null };
}

/**
 * Pravidlo, které pro zařízení na pobočce platí; null = žádné (hlavní firma).
 * Nejpřesnější typ vyhrává, při shodě typu pravidlo pobočky, při shodě
 * i v tom to, které je v seznamu výš.
 */
export function pravidloProZarizeni(
  label: string,
  pobockaId: string | null,
  pravidla: readonly PravidloFirmy[],
  modely: readonly ModelKatalogu[],
): PravidloFirmy | null {
  if (pravidla.length === 0) return null;
  const z = zarazZarizeni(label, modely);
  let nejlepsi: { p: PravidloFirmy; skore: number } | null = null;
  for (const p of pravidla) {
    if (p.pobockaId && p.pobockaId !== pobockaId) continue;
    const sedi =
      p.typ === "vse" ||
      (p.typ === "model" && p.cilId === z.modelId) ||
      (p.typ === "kategorie" && p.cilId === z.kategorieId) ||
      (p.typ === "znacka" && p.cilId === z.znackaId);
    if (!sedi) continue;
    const skore = VAHA[p.typ] * 2 + (p.pobockaId ? 1 : 0);
    if (!nejlepsi || skore > nejlepsi.skore) nejlepsi = { p, skore };
  }
  return nejlepsi?.p ?? null;
}

/** Firma pro zařízení podle pravidel; null = hlavní firma. */
export function firmaProZarizeni(label: string, pobockaId: string | null, pravidla: readonly PravidloFirmy[], modely: readonly ModelKatalogu[]): string | null {
  return pravidloProZarizeni(label, pobockaId, pravidla, modely)?.firmaId ?? null;
}

/** Pravidla servisu s živou aktualizací (config servisu). */
export function usePravidlaFirem(serviceId: string | null): PravidloFirmy[] {
  const [pravidla, setPravidla] = useState<PravidloFirmy[]>([]);
  useEffect(() => {
    if (!serviceId) { setPravidla([]); return; }
    let zruseno = false;
    const z = (c: ServiceConfig | null) => { if (!zruseno) setPravidla(normalizujPravidla(c?.[KLIC_PRAVIDEL])); };
    void loadServiceConfig(serviceId).then(z);
    const odhlasit = subscribeServiceConfig(serviceId, z, "firmy-pravidla");
    const lokalne = (e: Event) => {
      const d = (e as CustomEvent<{ serviceId?: string; patch?: Record<string, unknown> }>).detail;
      if (d?.serviceId === serviceId && d.patch && KLIC_PRAVIDEL in d.patch) setPravidla(normalizujPravidla(d.patch[KLIC_PRAVIDEL]));
    };
    window.addEventListener(UDALOST_ZMENY_CONFIGU, lokalne);
    return () => { zruseno = true; odhlasit(); window.removeEventListener(UDALOST_ZMENY_CONFIGU, lokalne); };
  }, [serviceId]);
  return pravidla;
}
