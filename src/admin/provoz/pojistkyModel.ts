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
