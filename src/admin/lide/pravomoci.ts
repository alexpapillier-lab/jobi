/**
 * Pravomoci lidí v Jobi adminu – katalog, šablony a co která pravomoc v rozhraní odemyká.
 *
 * Tohle je jen POHODLÍ: rozhraní podle toho skrývá, co člověk stejně neotevře.
 * Rozhoduje server – databáze (funkce admin_smi v migraci admin_lide_pravomoci)
 * a edge funkce. Seznam i pravidla tady musí odpovídat databázi; názvy odpovídají
 * e-mailu s pozvánkou (supabase/functions/_shared/adminMail.ts, hlídá test).
 */
import { CASTI, SEKCE, type Sekce } from "../smerovani";

export const PRAVOMOCI = ["servisy", "kontakty", "obchod", "trzby", "tarify", "oznameni"] as const;
export type Pravomoc = (typeof PRAVOMOCI)[number];

export const POPIS_PRAVOMOCI: Record<Pravomoc, { nazev: string; popis: string; citliva?: boolean; vzdy?: boolean }> = {
  servisy: { nazev: "Vidět servisy a jejich stav", popis: "Seznam servisů, aktivita, počet lidí a zakázek, pobočky a stav napojení (bez názvů API tokenů, adres webhooků a textů chyb).", vzdy: true },
  kontakty: { nazev: "Vidět kontakty servisů a zájemců", popis: "E-mail zakladatele, fakturační údaje a kontaktní osoby v obchodu. Každé nahlédnutí se zapisuje do záznamu.", citliva: true },
  obchod: { nazev: "Pracovat s obchodem (zájemci, úkoly, příležitosti)", popis: "Zakládat a upravovat zájemce, úkoly, příležitosti a poznámky. Kontaktní osoby uvidí jen spolu s „Vidět kontakty“, částky (odhad hodnoty, sjednané podmínky) jen spolu s „Vidět tarify a tržby“." },
  trzby: { nazev: "Vidět tarify a tržby", popis: "Kdo má jaký tarif a moduly, kolik platí a jestli má zaplaceno. Vaše interní poznámky k platbám nevidí.", citliva: true },
  tarify: { nazev: "Měnit moduly a zkušební dobu", popis: "Zapnout nebo vypnout modul a prodloužit zkušební dobu nejvýš o 30 dní. Počty (členové, pobočky, SMS) nesnižuje ani neruší. Přístup servisu do aplikace a servis, jehož je sám členem, měnit nesmí. Vyžaduje „Vidět tarify a tržby“.", citliva: true },
  oznameni: { nazev: "Spravovat oznámení a novinky", popis: "Psát, zveřejňovat a stahovat oznámení, která uvidí servisy v aplikaci. Každá změna se zapisuje do záznamu." },
};

export type Sablona = "obchodnik" | "podpora" | "vlastni";
export const SABLONY: Record<Exclude<Sablona, "vlastni">, { nazev: string; popis: string; pravomoci: readonly Pravomoc[] }> = {
  obchodnik: { nazev: "Obchodník", popis: "Servisy, kontakty a obchod. Peníze ani částky nevidí.", pravomoci: ["servisy", "kontakty", "obchod"] },
  podpora: { nazev: "Podpora", popis: "Servisy a kontakty. Nic nemění.", pravomoci: ["servisy", "kontakty"] },
};
export const NAZEV_SABLONY: Record<Sablona, string> = { obchodnik: "Obchodník", podpora: "Podpora", vlastni: "Vlastní výběr" };

/** Stejná pravidla jako _admin_pravomoci_norm v databázi: „servisy“ má každý, „tarify“ potřebují „trzby“. */
export function normalizujPravomoci(vyber: readonly string[]): Pravomoc[] {
  const s = new Set<string>(vyber);
  s.add("servisy");
  if (s.has("tarify")) s.add("trzby");
  return PRAVOMOCI.filter((p) => s.has(p));
}

/** Zaškrtnutí / odškrtnutí jedné pravomoci se závislostmi (odškrtnuté „trzby“ zruší i „tarify“). */
export function prepniPravomoc(vyber: readonly Pravomoc[], p: Pravomoc): Pravomoc[] {
  if (p === "servisy") return normalizujPravomoci(vyber);
  const s = new Set<Pravomoc>(vyber);
  if (s.has(p)) { s.delete(p); if (p === "trzby") s.delete("tarify"); } else s.add(p);
  return normalizujPravomoci([...s]);
}

export function sablonaPodle(vyber: readonly string[]): Sablona {
  const v = normalizujPravomoci(vyber).join(",");
  for (const id of ["obchodnik", "podpora"] as const) if (normalizujPravomoci(SABLONY[id].pravomoci).join(",") === v) return id;
  return "vlastni";
}

/** Kdo se dívá. `vlastnik` smí všechno; ostatní jen vyjmenované pravomoci. */
export type Ja = { vlastnik: boolean; pravomoci: readonly Pravomoc[]; jmeno: string | null };
export const VLASTNIK: Ja = { vlastnik: true, pravomoci: PRAVOMOCI, jmeno: null };

export function smi(ja: Ja | null, p: Pravomoc): boolean {
  return !!ja && (ja.vlastnik || ja.pravomoci.includes(p));
}

/** Odpověď admin_ja() → Ja; cokoli neznámého zahodí (neznámá pravomoc nic neodemkne). */
export function jaZOdpovedi(raw: unknown): Ja | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as { vlastnik?: unknown; pravomoci?: unknown; jmeno?: unknown };
  if (o.vlastnik === true) return VLASTNIK;
  const p = Array.isArray(o.pravomoci) ? PRAVOMOCI.filter((x) => (o.pravomoci as unknown[]).includes(x)) : [];
  if (!p.includes("servisy")) return null;
  return { vlastnik: false, pravomoci: p, jmeno: typeof o.jmeno === "string" && o.jmeno.trim() ? o.jmeno.trim() : null };
}

/** Pozvaný, kterému chybí relace po dvoufázovém ověření: server mu nedá nic, dokud si 2FA nezapne a nepřihlásí se s ním. */
export function potreba2fa(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && (raw as { vlastnik?: unknown }).vlastnik !== true && (raw as { potreba2fa?: unknown }).potreba2fa === true;
}

/** Nejzazší den, na který smí pozvaný prodloužit zkušební dobu (server: nejvýš 30 dní dopředu). */
export function stropZkusebni(ted: Date): string {
  return new Date(ted.getTime() + 29 * 86_400_000).toISOString().slice(0, 10);
}

/** Sekce, které pozvaný vidí (kromě Přehledu a Servisů podle pravomoci). Vše ostatní je jen vlastníkovi. */
const SEKCE_PODLE_PRAVOMOCI: Partial<Record<Sekce, Pravomoc>> = { prehled: "servisy", servisy: "servisy", obchod: "obchod", oznameni: "oznameni" };
/** Podstránky jen pro vlastníka i v sekci, kterou pozvaný vidí. */
const CASTI_JEN_VLASTNIK: Partial<Record<Sekce, readonly string[]>> = { obchod: ["audit"] };

export function sekceProJa(ja: Ja | null): Sekce[] {
  if (!ja) return [];
  if (ja.vlastnik) return [...SEKCE];
  return SEKCE.filter((s) => { const p = SEKCE_PODLE_PRAVOMOCI[s]; return !!p && smi(ja, p); });
}

export function castiProJa(sekce: Sekce, ja: Ja | null): readonly { id: string; nazev: string }[] {
  if (!ja || !sekceProJa(ja).includes(sekce)) return [];
  if (ja.vlastnik) return CASTI[sekce];
  const zakazane = CASTI_JEN_VLASTNIK[sekce] ?? [];
  return CASTI[sekce].filter((c) => !zakazane.includes(c.id));
}

export function smiNaAdresu(ja: Ja | null, sekce: Sekce, cast?: string): boolean {
  if (!sekceProJa(ja).includes(sekce)) return false;
  return !cast || CASTI[sekce].length === 0 || castiProJa(sekce, ja).some((c) => c.id === cast);
}

/** Moduly počítané na kusy – stejný výčet jako QUOTA_MODULES v entitlements-manage. */
export const MODULY_NA_KUSY: readonly string[] = ["branches", "sms", "members"];

/**
 * Smí pozvaný s „tarify“ modul přepnout? Přístup do aplikace nikdy; zapnutý modul
 * počítaný na kusy nevypne (snížení by servis mohlo zamknout – to dělá jen vlastník).
 */
export function pozvanySmiPrepnout(modul: string, plati: boolean): boolean {
  if (modul === "access") return false;
  return !(plati && MODULY_NA_KUSY.includes(modul));
}
