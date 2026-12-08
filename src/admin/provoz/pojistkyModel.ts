/** Provoz → Pojistky: čistá logika (texty, převod formuláře stropů na změny). */
export type Kanal = "sms" | "email";
export type KlicStropu = "strop_den_platforma" | "strop_den_servis" | "strop_minuta_platforma" | "strop_minuta_servis" | "poplach_hodina";
export type KanalPojistky = {
  kanal: Kanal; vypnuto: boolean; duvod: string | null; zmeneno_at: string;
  den: number; hodina: number; zablokovano_den: number;
} & Record<KlicStropu, number | null>;

export const NAZEV_KANALU: Record<Kanal, string> = { sms: "SMS", email: "e-maily" };

export const NAZEV_DUVODU: Record<string, string> = {
  vypnuto: "Vypínač",
  strop_den_platforma: "Denní strop platformy",
  strop_den_servis: "Denní strop servisu",
  strop_minuta_platforma: "Minutový strop platformy",
  strop_minuta_servis: "Minutový strop servisu",
};

export const POLE_STROPU: { klic: KlicStropu; nazev: string }[] = [
  { klic: "strop_den_platforma", nazev: "Platforma za 24 h" },
  { klic: "strop_den_servis", nazev: "Jeden servis za 24 h" },
  { klic: "strop_minuta_platforma", nazev: "Platforma za minutu" },
  { klic: "strop_minuta_servis", nazev: "Jeden servis za minutu" },
  { klic: "poplach_hodina", nazev: "Poplach nad (za hodinu)" },
];

export const popisStropu = (v: number | null | undefined): string => (v == null ? "bez stropu" : v.toLocaleString("cs-CZ"));

/**
 * Formulář → změny pro owner_pojistka_nastav. Posílá jen změněná pole;
 * prázdné pole = null (bez stropu). `null` = neplatný formulář.
 */
export function zmenyStropu(puvodni: Record<KlicStropu, number | null>, hodnoty: Record<string, string>): Record<string, number | null> | null {
  const zmeny: Record<string, number | null> = {};
  for (const { klic } of POLE_STROPU) {
    const t = (hodnoty[klic] ?? "").trim();
    const nova = t === "" ? null : Number(t);
    if (nova !== null && (!Number.isInteger(nova) || nova < 0)) return null;
    if (klic === "poplach_hodina" && nova !== null && nova < 1) return null;
    if (nova !== (puvodni[klic] ?? null)) zmeny[klic] = nova;
  }
  return zmeny;
}

// ── Limity příjemců (migrace 20261229140000) ───────────────────────────────

export type KlicLimitu = "faktura_den" | "faktura_den_zkusebni" | "faktura_jina_adresa_den" | "rezervace_potvrzeni_den" | "rezervace_na_adresu_den";
export type LimityPrijemcu = Record<KlicLimitu, number> & { sms_predvolby: string[]; zmeneno_at: string };

export const POLE_LIMITU: { klic: KlicLimitu; nazev: string }[] = [
  { klic: "faktura_den", nazev: "Faktury e-mailem, servis za 24 h" },
  { klic: "faktura_den_zkusebni", nazev: "Totéž ve zkušebním období" },
  { klic: "faktura_jina_adresa_den", nazev: "Z toho na jinou adresu než zákazníkovi" },
  { klic: "rezervace_potvrzeni_den", nazev: "Potvrzení rezervací, servis za 24 h" },
  { klic: "rezervace_na_adresu_den", nazev: "Potvrzení na jednu adresu za 24 h" },
];

/** „+420, +421 +49“ → ["+420", "+421", "+49"]; neplatný zápis → null. */
export function rozeberPredvolby(text: string): string[] | null {
  const kusy = text.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean);
  if (kusy.length < 1 || kusy.length > 30) return null;
  if (!kusy.every((k) => /^\+[1-9][0-9]{0,3}$/.test(k))) return null;
  if (new Set(kusy).size !== kusy.length) return null;
  return kusy;
}

/** Formulář limitů → změny pro owner_limity_prijemcu_nastav. `null` = neplatný formulář. */
export function zmenyLimitu(puvodni: LimityPrijemcu, hodnoty: Record<string, string>, predvolby: string): Record<string, number | string[]> | null {
  const zmeny: Record<string, number | string[]> = {};
  for (const { klic } of POLE_LIMITU) {
    const t = (hodnoty[klic] ?? "").trim();
    if (t === "") return null;
    const n = Number(t);
    if (!Number.isInteger(n) || n < 0 || n > 10000) return null;
    if (n !== puvodni[klic]) zmeny[klic] = n;
  }
  const p = rozeberPredvolby(predvolby);
  if (!p) return null;
  if (p.join(",") !== puvodni.sms_predvolby.join(",")) zmeny.sms_predvolby = p;
  return zmeny;
}
