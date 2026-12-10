/**
 * Kategorie zařízení a výběr firmy podle pravidel (Více firem).
 *
 * O firmě zakázky rozhoduje server (migrace 20270115100000_firmy_pravidla.sql:
 * zarizeni_kategorie, druh_predani, firmy_vyber). Tady je totéž
 * v TypeScriptu pro náhled v aplikaci (příjem, Nastavení) – výrazy jsou
 * stejné řetězce ve stejném pořadí jako v SQL. Shodu hlídá
 * src/lib/kategorieZarizeni.test.ts (čte migraci) a společné případy
 * supabase/tests/firmy_pravidla_pripady.json, které běží i v SQL testu.
 *
 * Bez importů mimo _shared/zpusobPredani.ts (sdílí aplikace i edge funkce).
 */
import { druhPredani, type DruhPredani } from "./zpusobPredani.ts";

export type KategorieZarizeni =
  | "apple_iphone" | "apple_ipad" | "apple_mac" | "apple_airpods" | "apple_watch" | "apple_ostatni"
  | "dyson_tycovy" | "dyson_washg1" | "dyson_robot" | "dyson_starsi_baterie"
  | "dyson_airwrap" | "dyson_supersonic" | "dyson_zehlicka" | "dyson_cisticka" | "dyson_starsi"
  | "dyson_prislusenstvi" | "dyson_neurceno"
  | "ostatni";

/** Kód v podmínce pravidla: kategorie nebo skupina. */
export type KodZarizeni = KategorieZarizeni | "apple" | "dyson" | "dyson_230v" | "dyson_baterie";

/** Text bez diakritiky, malými písmeny, jedna mezera (text_pro_pravidla v SQL). */
export function textProPravidla(s: string | null | undefined): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const W = "(^|[^a-z0-9])";
const E = "([^a-z0-9]|$)";

/** Zařízení je Dyson (pak se hledá jen mezi kategoriemi Dysonu). */
export const ZNAK_DYSON = "dyson|airwrap|supersonic|corrale|airstrait|gen ?5|wash ?g1";

/** Pořadí = priorita (první shoda). Řetězce MUSÍ být stejné jako v migraci. */
export const KATEGORIE_DYSON: readonly (readonly [KategorieZarizeni, string])[] = [
  ["dyson_prislusenstvi", "^(dyson )?(kartac|hubice|nastavec|prislusenstvi|nabijecka|filtr)"],
  ["dyson_airwrap", `airwrap|${W}hs0[15]${E}`],
  ["dyson_supersonic", `supersonic|${W}hd[0-9]{2}${E}`],
  ["dyson_zehlicka", `corrale|airstrait|zehlick|${W}(hs03|ht01)${E}`],
  ["dyson_washg1", `wash ?g1|${W}wr0[0-9]${E}`],
  ["dyson_cisticka", `cistick|ventilator|zvlhcovac|purifier|humidif|pure (cool|hot)|hot ?\\+ ?cool|big ?\\+ ?quiet|${W}(tp|hp|ph|bp|dp|am)[0-9]{1,2}[a-z]?${E}`],
  ["dyson_robot", `${W}360${E}|robot|vis nav`],
  ["dyson_starsi_baterie", `${W}dc ?(16|30|31|34|35|43|44|45|56|57|58|59|61|62|74)${E}`],
  ["dyson_starsi", `${W}dc ?[0-9]{2}|${W}dc modely|${W}(big |small |light )?ball${E}|cinetic|${W}(cy|up)[0-9]{2}`],
  ["dyson_tycovy", `${W}v ?[0-9]{1,2}${E}|gen ?5|digital slim|omni.?glide|outsize|${W}micro${E}|submarine|detect|${W}sv[0-9]{2}|absolute|animal|motorhead|fluffy|cyclone`],
];

export const KATEGORIE_APPLE: readonly (readonly [KategorieZarizeni, string])[] = [
  ["apple_iphone", "iphone"],
  ["apple_ipad", "ipad"],
  ["apple_mac", `macbook|imac|mac ?mini|mac ?pro|mac ?studio|${W}mac${E}`],
  ["apple_airpods", "airpods"],
  ["apple_watch", `(apple|applw) ?watch|iwatch|${W}watch (series|se|ultra)`],
  ["apple_ostatni", `${W}(apple|ipod)${E}|homepod`],
];

const RE_DYSON = new RegExp(ZNAK_DYSON);
const RE_DYSON_KAT = KATEGORIE_DYSON.map(([k, v]) => [k, new RegExp(v)] as const);
const RE_APPLE_KAT = KATEGORIE_APPLE.map(([k, v]) => [k, new RegExp(v)] as const);

/** Kategorie z jednoho textu; null = nic nepoznáno (zarizeni_kategorie_textu). */
export function kategorieTextu(s: string | null | undefined): KategorieZarizeni | null {
  const t = textProPravidla(s);
  if (!t) return null;
  if (RE_DYSON.test(t)) {
    for (const [k, re] of RE_DYSON_KAT) if (re.test(t)) return k;
    return "dyson_neurceno";
  }
  for (const [k, re] of RE_APPLE_KAT) if (re.test(t)) return k;
  return null;
}

export type ZarizeniZakazky = {
  brand?: string | null;
  model?: string | null;
  label?: string | null;
  type?: string | null;
  title?: string | null;
};

const NEURCITE = new Set<KategorieZarizeni>(["dyson_neurceno", "apple_ostatni"]);

/**
 * Kategorie zakázky (zarizeni_kategorie): pole zařízení, a když z nich nic
 * konkrétního nevyjde, název zakázky („Dyson Dyson V15“ u starších zakázek).
 */
export function kategorieZarizeni(z: ZarizeniZakazky): KategorieZarizeni {
  let k = kategorieTextu([z.brand, z.model, z.label, z.type].filter((x) => x != null && x !== "").join(" "));
  if (k === null || NEURCITE.has(k)) {
    const kt = kategorieTextu(z.title);
    if (kt !== null && (k === null || !NEURCITE.has(kt))) k = kt;
  }
  return k ?? "ostatni";
}

/** Obecná slova, která o zařízení nic neříkají („Ostatní“, „Jiné zařízení“). Stejné v SQL zarizeni_neurcene. */
export const OBECNA_SLOVA = "ostatni|jine|jiny|jina|zarizeni|nezname|neurceno|neuvedeno";

/**
 * Zařízení, podle kterého pravidla nic nepoznají: Dyson bez řady, nebo jen
 * „Ostatní“ / „Jiné“ bez značky a modelu (i prázdné). Při příjmu se pak
 * ukáže „doplňte zařízení“ – takové zakázky skončí ve výchozí firmě.
 * Samsung a jiné značky neurčené nejsou: jen na ně pravidlo nemíří.
 */
export function zarizeniNeurcene(z: ZarizeniZakazky): boolean {
  const k = kategorieZarizeni(z);
  if (k === "dyson_neurceno") return true;
  if (k !== "ostatni") return false;
  const pole = [z.brand, z.model, z.label, z.type].filter((x) => x != null && x !== "").join(" ").trim();
  const t = textProPravidla(pole || z.title || "");
  return t.replace(new RegExp(`\\b(${OBECNA_SLOVA})\\b`, "g"), "").replace(/[^a-z0-9]/g, "") === "";
}

export const DYSON_230V: readonly KategorieZarizeni[] = ["dyson_airwrap", "dyson_supersonic", "dyson_zehlicka", "dyson_cisticka", "dyson_starsi"];
export const DYSON_BATERIE: readonly KategorieZarizeni[] = ["dyson_tycovy", "dyson_washg1", "dyson_robot", "dyson_starsi_baterie"];

/** Kategorie a skupiny, do kterých patří (zarizeni_skupiny). */
export function skupinyKategorie(k: KategorieZarizeni): KodZarizeni[] {
  if (k.startsWith("apple_")) return [k, "apple"];
  if (DYSON_230V.includes(k)) return [k, "dyson_230v", "dyson"];
  if (DYSON_BATERIE.includes(k)) return [k, "dyson_baterie", "dyson"];
  if (k.startsWith("dyson_")) return [k, "dyson"];
  return [k];
}

/** Všechny kódy v pořadí pro výběr v Nastavení (zarizeni_kody). */
export const KODY_ZARIZENI: readonly KodZarizeni[] = [
  "apple", "apple_iphone", "apple_ipad", "apple_mac", "apple_airpods", "apple_watch", "apple_ostatni",
  "dyson", "dyson_230v", "dyson_baterie",
  "dyson_tycovy", "dyson_washg1", "dyson_robot", "dyson_starsi_baterie",
  "dyson_airwrap", "dyson_supersonic", "dyson_zehlicka", "dyson_cisticka", "dyson_starsi",
  "dyson_prislusenstvi", "dyson_neurceno", "ostatni",
];

export const POPIS_ZARIZENI: Record<KodZarizeni, string> = {
  apple: "Apple (vše)",
  apple_iphone: "iPhone",
  apple_ipad: "iPad",
  apple_mac: "Mac (MacBook, iMac, Mac mini)",
  apple_airpods: "AirPods",
  apple_watch: "Apple Watch",
  apple_ostatni: "Apple – ostatní",
  dyson: "Dyson (vše)",
  dyson_230v: "Dyson na 230 V (síťová zařízení)",
  dyson_baterie: "Dyson na baterii",
  dyson_tycovy: "Tyčové vysavače (V, Gen5, Omni-glide)",
  dyson_washg1: "Mokré vysavače (WashG1)",
  dyson_robot: "Robotické vysavače (360)",
  dyson_starsi_baterie: "Starší bateriové DC (DC35, DC62…)",
  dyson_airwrap: "Airwrap",
  dyson_supersonic: "Fény Supersonic",
  dyson_zehlicka: "Žehličky (Corrale, Airstrait)",
  dyson_cisticka: "Čističky a ventilátory",
  dyson_starsi: "Starší kabelové vysavače (DC, Ball)",
  dyson_prislusenstvi: "Samotné příslušenství",
  dyson_neurceno: "Dyson – neurčený model",
  ostatni: "Ostatní a neurčené",
};

/** Zákazník je B2B: příznak na kartě, nebo „B2B“ ve jméně či firmě (zakaznik_je_b2b). */
export function zakaznikJeB2b(priznak: boolean | null | undefined, jmeno?: string | null, firma?: string | null): boolean {
  const re = /(^|[^\p{L}\p{N}])b2b([^\p{L}\p{N}]|$)/iu;
  return priznak === true || re.test(jmeno ?? "") || re.test(firma ?? "");
}

// ---------------------------------------------------------------------------
// Výběr firmy (firmy_vyber)

export type PravidloPrirazeni = {
  id: string;
  poradi: number;
  aktivni: boolean;
  pobocky: string[];
  zakaznici: string[];
  jenB2b: boolean;
  zarizeni: KodZarizeni[];
  predani: DruhPredani[];
  /** null = hlavní firma. */
  firmaId: string | null;
};

export type NastaveniPrirazeni = {
  zapnuto: boolean;
  /** RRRR-MM-DD */
  platneOd: string;
  vychoziFirmaId: string | null;
};

export type FirmaProVyber = { id: string; archivovana: boolean; platnaOd: string };

export type VstupVyberu = {
  /** RRRR-MM-DD – den vzniku zakázky. */
  den: string;
  pobockaId: string | null;
  zakaznikId: string | null;
  b2b: boolean;
  kategorie: KategorieZarizeni;
  druh: DruhPredani;
};

export type VysledekVyberu = { pouzit: false } | { pouzit: true; firmaId: string | null; pravidloId: string | null };

function firmaPlati(firmaId: string | null, firmy: readonly FirmaProVyber[], den: string): boolean {
  if (firmaId === null) return true;
  const f = firmy.find((x) => x.id === firmaId);
  if (!f) return false;
  return !f.archivovana && (!f.platnaOd || f.platnaOd <= den);
}

/** Pravidla v pořadí, ve kterém je server zkouší. */
export function seradPravidla<T extends Pick<PravidloPrirazeni, "poradi">>(pravidla: readonly T[]): T[] {
  return pravidla.map((p, i) => ({ p, i })).sort((a, b) => a.p.poradi - b.p.poradi || a.i - b.i).map((x) => x.p);
}

/** Pravidlo sedí na zakázku (bez ohledu na firmu a datum). */
export function pravidloSedi(p: PravidloPrirazeni, v: Omit<VstupVyberu, "den">): boolean {
  if (!p.aktivni) return false;
  if (p.pobocky.length > 0 && (!v.pobockaId || !p.pobocky.includes(v.pobockaId))) return false;
  if (p.zakaznici.length > 0 && (!v.zakaznikId || !p.zakaznici.includes(v.zakaznikId))) return false;
  if (p.jenB2b && !v.b2b) return false;
  if (p.zarizeni.length > 0) {
    const sk = skupinyKategorie(v.kategorie);
    if (!p.zarizeni.some((k) => sk.includes(k))) return false;
  }
  if (p.predani.length > 0 && !p.predani.includes(v.druh)) return false;
  return true;
}

/** Firma pro zakázku podle pravidel – stejně jako firmy_vyber v SQL. */
export function vyberFirmy(
  nastaveni: NastaveniPrirazeni | null,
  pravidla: readonly PravidloPrirazeni[],
  firmy: readonly FirmaProVyber[],
  v: VstupVyberu,
): VysledekVyberu {
  if (!nastaveni || !nastaveni.zapnuto || v.den < nastaveni.platneOd) return { pouzit: false };
  for (const p of seradPravidla(pravidla)) {
    if (!firmaPlati(p.firmaId, firmy, v.den)) continue;
    if (pravidloSedi(p, v)) return { pouzit: true, firmaId: p.firmaId, pravidloId: p.id };
  }
  const vychozi = nastaveni.vychoziFirmaId && firmaPlati(nastaveni.vychoziFirmaId, firmy, v.den) ? nastaveni.vychoziFirmaId : null;
  return { pouzit: true, firmaId: vychozi, pravidloId: null };
}

/** Vstup výběru ze zakázky / konceptu příjmu. */
export function vstupZeZakazky(z: ZarizeniZakazky & {
  den: string;
  pobockaId: string | null;
  zakaznikId: string | null;
  zakaznikB2b?: boolean | null;
  zakaznikJmeno?: string | null;
  zakaznikFirma?: string | null;
  predani?: string | null;
}): VstupVyberu {
  return {
    den: z.den,
    pobockaId: z.pobockaId,
    zakaznikId: z.zakaznikId,
    b2b: zakaznikJeB2b(z.zakaznikB2b, z.zakaznikJmeno, z.zakaznikFirma),
    kategorie: kategorieZarizeni(z),
    druh: druhPredani(z.predani),
  };
}
