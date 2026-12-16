/**
 * Typy scénářů a záznamů. Záznam (zaznam.json) vzniká v e2e/videa/zaznam.ts,
 * scénář (video/scenare/*.ts) říká, co z něj a jak se má ukázat.
 */

export type Obdelnik = { x: number; y: number; w: number; h: number };

export type Udalost =
  | { typ: "znacka"; id: string; t: number; cil?: Obdelnik }
  | { typ: "klik"; id?: string; t: number; x: number; y: number; cil?: Obdelnik }
  | { typ: "psani"; id?: string; od: number; do: number; cil?: Obdelnik };

export type ZaznamJson = {
  nazev: string;
  viewport: { width: number; height: number };
  dsf: number;
  fps: number;
  delka: number;
  udalosti: Udalost[];
  /** Záznam telefonu se stejnými hodinami (doplní ho načtení, pokud ho scénář chce). */
  telefon?: ZaznamJson;
};

export type Rezim = "tutorial" | "showcase";
/** Kompozice scény: titulek nahoře, velký text vlevo, detail prvku, počítač s telefonem. */
export type Rozvrzeni = "nahore" | "vlevo" | "detail" | "telefon";
export type FormatId = "16x9" | "4x5" | "9x16";

/** Hodnota, která se může lišit podle režimu. */
export type PodleRezimu<T> = T | Partial<Record<Rezim, T>>;

/** Okamžik v záznamu: id značky/kliknutí/psaní (+ posun v sekundách). */
export type Kotva = { id: string; posun?: number; /** u psaní: "od" | "do" (výchozí "od") */ kraj?: "od" | "do" };

/** Kam se dívá kamera: id události s obdélníkem, nebo obdélník v CSS px aplikace. */
export type Cil = string | Obdelnik | "cele";

export type KlicKamery = {
  /** Kdy má být kamera na cíli (výchozí: začátek scény). */
  v?: Kotva;
  cil: Cil;
  /** Největší přiblížení (násobek „celé aplikace v okně“); výchozí podle formátu. */
  zoom?: number;
  /** Okraj kolem cíle v CSS px. */
  okraj?: number;
  /** Jiný cíl pro konkrétní formát (na výšku se často hodí užší výřez). */
  podleFormatu?: Partial<Record<FormatId, Omit<KlicKamery, "v" | "podleFormatu">>>;
};

export type Titulek = { nadpis: string; text?: string };

/** Jemné zvýraznění prvku (rámeček se září, volitelně štítek s výsledkem). */
export type Zvyrazneni = {
  /** Od kdy (výchozí začátek scény) a do kdy (výchozí konec scény). */
  v?: Kotva;
  do?: Kotva;
  cil: Cil;
  /** Krátký štítek u prvku, např. „Z ceníku“. */
  stitek?: string;
  /** Odsazení rámečku od prvku v CSS px. */
  okraj?: number;
};

export type Scena = {
  id: string;
  od: Kotva;
  do: Kotva;
  /** Rychlost přehrávání (2 = dvakrát rychleji). */
  rychlost?: PodleRezimu<number>;
  /** Psaní do polí se zrychlí ještě tímto násobkem. */
  rychlostPsani?: PodleRezimu<number>;
  /** Kolik sekund zůstane na konci stát poslední snímek (důležitý výsledek). */
  drzet?: PodleRezimu<number>;
  kamera?: KlicKamery | KlicKamery[];
  titulek?: PodleRezimu<Titulek | null>;
  /** Přechod z předchozí scény. */
  prechod?: "strih" | "prolnuti" | "posun";
  /** Kompozice scény (výchozí „nahore“). */
  rozvrzeni?: PodleRezimu<Rozvrzeni>;
  zvyrazneni?: Zvyrazneni[];
  /** Ve kterých režimech scéna je (výchozí oba). */
  rezimy?: Rezim[];
};

export type Scenar = {
  id: string;
  /** Název složky záznamu (video/public/zaznamy/<zaznam>/). */
  zaznam: string;
  /** Záznam telefonu ve stejné složce (telefon.mp4 + telefon.json, stejné hodiny). */
  telefon?: boolean;
  uvod?: PodleRezimu<{ nadpis: string; text?: string; delka?: number } | null>;
  zaver?: PodleRezimu<{ nadpis?: string; delka?: number } | null>;
  sceny: Scena[];
};

export function podleRezimu<T>(v: PodleRezimu<T> | undefined, r: Rezim): T | undefined {
  if (v && typeof v === "object" && !Array.isArray(v) && ("tutorial" in v || "showcase" in v)) {
    return (v as Partial<Record<Rezim, T>>)[r];
  }
  return v as T | undefined;
}
