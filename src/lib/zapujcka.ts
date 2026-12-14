/**
 * Náhradní zařízení půjčené zákazníkovi na dobu opravy (tickets.loaner).
 */
export type ZapujckaData = {
  /** Co se půjčilo („iPhone SE 2020, černý“). */
  nazev: string;
  seriove?: string;
  prislusenstvi?: string;
  /** Vratná kauce v Kč; 0 nebo prázdné = bez kauce. */
  kauce?: number;
  /** Datum půjčení (YYYY-MM-DD). */
  pujceno: string;
  /** Datum vrácení (YYYY-MM-DD); prázdné = zákazník ho ještě má. */
  vraceno?: string | null;
  poznamka?: string;
  /** Odkaz na položku seznamu náhradních zařízení servisu, když se vybíralo z něj. */
  katalogId?: string;
  /** user_id toho, kdo zařízení půjčil (starší zápůjčky ho nemají). */
  pujcil?: string;
  /** Přezdívka toho, kdo půjčil, v okamžiku půjčení. */
  pujcilJmeno?: string;
  /** user_id toho, kdo zařízení převzal zpět (ručně nebo trigger při vydání). */
  prevzal?: string;
  /** Přezdívka toho, kdo převzal zpět, v okamžiku vrácení. */
  prevzalJmeno?: string;
};

/** Kdo v aplikaci právě něco dělá – do zápůjčky se uloží jako pujcil/prevzal. */
export type Aktor = { id: string | null | undefined; jmeno?: string | null };

/**
 * Doplní do zápůjčky, kdo ji půjčil a kdo převzal zpět, podle toho, co se
 * změnilo oproti předchozímu stavu:
 *   * nová zápůjčka (dřív žádná nebo jiné zařízení) → pujcil = aktor,
 *   * nově vyplněné datum vrácení → prevzal = aktor,
 *   * zrušené datum vrácení → prevzal pryč (zařízení je zas u zákazníka).
 * Jinak se údaje převezmou z předchozího stavu – úprava poznámky je nepřepíše.
 * Bez přihlášeného uživatele nic nedoplní.
 */
export function doplnKdo(
  predtim: ZapujckaData | null | undefined,
  nove: ZapujckaData,
  aktor: Aktor | null | undefined,
): ZapujckaData {
  const out: ZapujckaData = { ...nove };
  const id = aktor?.id || undefined;
  const jmeno = aktor?.jmeno?.trim() || undefined;
  const stejnaZapujcka = !!predtim && (predtim.katalogId ?? null) === (nove.katalogId ?? null) && predtim.nazev === nove.nazev;
  if (stejnaZapujcka) {
    if (!out.pujcil && predtim!.pujcil) { out.pujcil = predtim!.pujcil; out.pujcilJmeno = predtim!.pujcilJmeno; }
  } else {
    delete out.pujcil; delete out.pujcilJmeno; delete out.prevzal; delete out.prevzalJmeno;
    if (id) { out.pujcil = id; if (jmeno) out.pujcilJmeno = jmeno; }
  }
  const bylVracen = stejnaZapujcka && !!predtim!.vraceno;
  if (!out.vraceno) {
    delete out.prevzal; delete out.prevzalJmeno;
  } else if (bylVracen) {
    if (!out.prevzal && predtim!.prevzal) { out.prevzal = predtim!.prevzal; out.prevzalJmeno = predtim!.prevzalJmeno; }
  } else if (id) {
    out.prevzal = id;
    if (jmeno) out.prevzalJmeno = jmeno; else delete out.prevzalJmeno;
  }
  return out;
}

/** Jedna zápůjčka zařízení ze seznamu servisu (řádek historie v detailu zařízení). */
export type ZapujckaZarizeni = {
  ticketId: string;
  code: string | null;
  zakaznik: string | null;
  zapujcka: ZapujckaData;
};

/**
 * Seřadí zápůjčky jednoho zařízení (nejnovější první) a vrátí tu, která
 * právě běží (bez data vrácení), pokud nějaká je.
 */
export function rozdelZapujcky(radky: ZapujckaZarizeni[]): { aktualni: ZapujckaZarizeni | null; historie: ZapujckaZarizeni[] } {
  const historie = [...radky].sort((a, b) => (b.zapujcka.pujceno ?? "").localeCompare(a.zapujcka.pujceno ?? ""));
  return { aktualni: historie.find((r) => !r.zapujcka.vraceno) ?? null, historie };
}

/** Náhradní zařízení, která servis půjčuje (Nastavení → Doplňkové služby → Náhradní zařízení). */
export type NahradniZarizeni = {
  id: string;
  nazev: string;
  seriove?: string;
  prislusenstvi?: string;
  kauce?: number;
  /** Pobočka, kde zařízení fyzicky je. Bez ní je společné a nabízí se všude. */
  branchId?: string;
  /** Kdo zařízení přidal a kdo ho přesouval mezi pobočkami (nejstarší první). */
  historie?: ZaznamNahradniho[];
};

/** Jeden zápis historie zařízení: přidání nebo přesun na jinou pobočku. */
export type ZaznamNahradniho = {
  akce: "pridano" | "presun";
  /** ISO čas změny. */
  kdy: string;
  /** user_id toho, kdo změnu udělal. */
  kdo?: string;
  /** Přezdívka v okamžiku změny – zůstane, i když člověk ze servisu odejde. */
  jmeno?: string;
  /** Pobočka po změně; prázdná = společné. */
  branchId?: string;
};

/** Nejvýš tolik zápisů na zařízení, ať config neroste donekonečna. */
export const MAX_HISTORIE_NAHRADNIHO = 20;

function normalizujHistorii(raw: unknown): ZaznamNahradniho[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ZaznamNahradniho[] = [];
  for (const h of raw as Array<Partial<ZaznamNahradniho>>) {
    if (!h || typeof h !== "object" || (h.akce !== "pridano" && h.akce !== "presun") || typeof h.kdy !== "string" || !h.kdy) continue;
    out.push({
      akce: h.akce,
      kdy: h.kdy,
      kdo: typeof h.kdo === "string" && h.kdo ? h.kdo : undefined,
      jmeno: typeof h.jmeno === "string" && h.jmeno.trim() ? h.jmeno.trim() : undefined,
      branchId: typeof h.branchId === "string" && h.branchId ? h.branchId : undefined,
    });
  }
  return out.length ? out.slice(-MAX_HISTORIE_NAHRADNIHO) : undefined;
}

/** Přidá zápis do historie zařízení (vrací novou kopii, staré zápisy nad limit odřízne). */
export function pridejDoHistorie(z: NahradniZarizeni, zaznam: ZaznamNahradniho): NahradniZarizeni {
  return { ...z, historie: [...(z.historie ?? []), zaznam].slice(-MAX_HISTORIE_NAHRADNIHO) };
}

/**
 * Kdy bylo zařízení přidané: ze zápisu historie, u starších zařízení
 * bez historie z id (`n_` + Date.now() v base36).
 */
export function kdyPridano(z: NahradniZarizeni): Date | null {
  const h = z.historie?.find((x) => x.akce === "pridano");
  if (h) { const d = new Date(h.kdy); return Number.isNaN(d.getTime()) ? null : d; }
  const m = /^n_([0-9a-z]{6,})$/.exec(z.id);
  if (!m) return null;
  const ms = parseInt(m[1], 36);
  // Rozumné rozmezí (2020–2100), ať se nezobrazí nesmysl z ručně psaného id.
  return ms > 1577836800000 && ms < 4102444800000 ? new Date(ms) : null;
}

export function normalizujNahradni(raw: unknown): NahradniZarizeni[] {
  if (!Array.isArray(raw)) return [];
  const out: NahradniZarizeni[] = [];
  for (const z of raw as Array<Partial<NahradniZarizeni>>) {
    if (!z || typeof z !== "object" || typeof z.nazev !== "string" || !z.nazev.trim()) continue;
    out.push({
      id: typeof z.id === "string" && z.id ? z.id : `n_${out.length}`,
      nazev: z.nazev.trim(),
      seriove: typeof z.seriove === "string" && z.seriove.trim() ? z.seriove.trim() : undefined,
      prislusenstvi: typeof z.prislusenstvi === "string" && z.prislusenstvi.trim() ? z.prislusenstvi.trim() : undefined,
      kauce: typeof z.kauce === "number" && z.kauce > 0 ? z.kauce : undefined,
      branchId: typeof z.branchId === "string" && z.branchId ? z.branchId : undefined,
      historie: normalizujHistorii(z.historie),
    });
  }
  return out;
}

/**
 * Rozdělí seznam podle pobočky zakázky: napřed to, co je na její pobočce
 * nebo společné, zvlášť zařízení z jiných poboček (jdou vybrat taky – když
 * si je kolega přiveze – ale ať je vidět, že jsou jinde).
 * Bez pobočky zakázky (servis s jednou pobočkou) je všechno „vlastní“.
 */
export function rozdelPodlePobocky(
  katalog: NahradniZarizeni[],
  branchId: string | null | undefined,
): { vlastni: NahradniZarizeni[]; jine: NahradniZarizeni[] } {
  if (!branchId) return { vlastni: katalog, jine: [] };
  const vlastni: NahradniZarizeni[] = [];
  const jine: NahradniZarizeni[] = [];
  for (const z of katalog) (!z.branchId || z.branchId === branchId ? vlastni : jine).push(z);
  return { vlastni, jine };
}

export function dnesDatum(): string {
  // Místní datum, ne UTC – po půlnoci by „dnes“ bylo ještě včera.
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function jeVraceno(z: ZapujckaData | null | undefined): boolean {
  return !!z?.vraceno;
}

/** Zápůjčka, kterou zákazník ještě nevrátil (tickets.loaner bez data vrácení), jinak null. */
export function nevracenaZapujcka(z: unknown): ZapujckaData | null {
  if (!z || typeof z !== "object") return null;
  const zap = z as ZapujckaData;
  if (typeof zap.nazev !== "string" || !zap.nazev.trim()) return null;
  return zap.vraceno ? null : zap;
}

/** Klíč v service_settings.config: při vydání zakázky označit náhradní zařízení jako vrácené. */
export const KLIC_VRATIT_PRI_VYDANI = "nahradni_vratit_pri_vydani";

/** Je v configu servisu zapnuté automatické vrácení při vydání? Výchozí vypnuto. */
export function vratitPriVydani(config: Record<string, unknown> | null | undefined): boolean {
  return config?.[KLIC_VRATIT_PRI_VYDANI] === true;
}

/**
 * Náhradní zařízení po přepnutí zakázky do vydaného stavu. Zrcadlo triggeru
 * trg_tickets_zapujcka_vraceni (migrace 20261228093000): když je nastavení
 * zapnuté, zakázka se právě vydala a zařízení ještě není vrácené, doplní se
 * datum vydání a kdo zakázku vydal (prevzal). Jinak beze změny (vrací stejný objekt).
 */
export function zapujckaPoVydani(
  zapujcka: ZapujckaData | null | undefined,
  o: { zapnuto: boolean; vydano: boolean; datum: string; aktor?: Aktor | null },
): ZapujckaData | null | undefined {
  if (!o.zapnuto || !o.vydano || !zapujcka || typeof zapujcka !== "object") return zapujcka;
  if (typeof zapujcka.vraceno === "string" && zapujcka.vraceno.trim()) return zapujcka;
  const out: ZapujckaData = { ...zapujcka, vraceno: o.datum };
  // Kdo převzal zpět = kdo zakázku vydal (migrace 20261229130000).
  if (o.aktor?.id) {
    delete out.prevzalJmeno;
    out.prevzal = o.aktor.id;
    const jmeno = o.aktor.jmeno?.trim();
    if (jmeno) out.prevzalJmeno = jmeno;
  }
  return out;
}
