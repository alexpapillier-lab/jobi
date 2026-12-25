/**
 * Další filtry seznamu zakázek (Nastavení → Rozhraní → Filtry a stránkování).
 *
 * Každý si v osobních předvolbách zapne, které filtry chce mít nad seznamem
 * (uiCfg.orders.dalsiFiltry); v přehledu pak z každého vybere jednu hodnotu.
 * Filtry pracují jen s daty, která zakázka už má – nic nového se neukládá
 * a nepotřebují žádné oprávnění navíc (vidí se jen zakázky, faktury a
 * objednávky, které člen vidí).
 *
 * Pravidla jsou sdílená s ostatními částmi aplikace, žádná vlastní kopie:
 *  - převzetí / odevzdání: druhPredani() (supabase/functions/_shared/zpusobPredani.ts),
 *    v SQL public.druh_predani() – stejně se přiřazuje firma a filtrují automatizace,
 *  - B2B: zakaznikJeB2b / public.zakaznik_je_b2b jako pravidla firem,
 *  - faktura: aktivní vazba v invoice_tickets jako štítek faktury v seznamu
 *    (src/lib/fakturyZakazek.ts – záloha zakázku nevyfakturuje),
 *  - čeká na díl: stav typu „Čeká na díl“ (rozpoznejRoleStavu) nebo díl na
 *    cestě (zakazkySDilemNaCeste) – stejně jako stránka Dnes.
 *
 * Při serverovém stránkování to samé počítá SQL funkce
 * public.zakazka_odpovida_filtrum (migrace 20270124110000_zakazky_dalsi_filtry.sql)
 * – shodu hlídá test parity (pravidlaSeznamu.parita.test.ts).
 */
import { DRUHY_PREDANI, DRUH_PREDANI_LABELS, druhPredani, type DruhPredani } from "../../../supabase/functions/_shared/zpusobPredani";
import { zakaznikJeB2b } from "../../../supabase/functions/_shared/kategorieZarizeni";
import { trText } from "../../i18n/preklad";

export type KlicFiltru =
  | "prevzeti"
  | "odevzdani"
  | "technik"
  | "typZarizeni"
  | "firma"
  | "b2b"
  | "stari"
  | "zaruka"
  | "faktura"
  | "cekaNaDil";

/** Pořadí v Nastavení i v přehledu. */
export const KLICE_FILTRU: readonly KlicFiltru[] = ["prevzeti", "odevzdani", "stari", "cekaNaDil", "technik", "typZarizeni", "zaruka", "faktura", "firma", "b2b"];

/** Výchozí sada pro toho, kdo si ji ještě nenastavil: jen způsob převzetí a odevzdání. */
export const VYCHOZI_FILTRY: readonly KlicFiltru[] = ["prevzeti", "odevzdani"];

export const POPISY_FILTRU: Record<KlicFiltru, { nazev: string; popis: string }> = {
  prevzeti: { nazev: trText("Převzetí"), popis: trText("Jak zařízení přišlo do servisu: osobně, poštou / zásilkou, nebo kurýrem.") },
  odevzdani: { nazev: trText("Odevzdání"), popis: trText("Jak se zařízení vrací zákazníkovi (na zakázce Způsob předání): osobně, poštou / zásilkou, nebo kurýrem.") },
  stari: { nazev: trText("Stáří zakázky"), popis: trText("Zakázky přijaté před 7, 14, 30 nebo 60 a více dny.") },
  cekaNaDil: { nazev: trText("Čeká na díl"), popis: trText("Zakázka ve stavu typu „Čeká na díl“ nebo s objednaným dílem, který ještě nepřišel (jako na stránce Dnes).") },
  technik: { nazev: trText("Technik"), popis: trText("Komu je zakázka přidělená. Ukáže se, jen když servis přiděluje zakázky technikům.") },
  typZarizeni: { nazev: trText("Typ zařízení"), popis: trText("Typ zařízení ze zakázky (Nastavení → Zařízení a obory → Typy zařízení a pole).") },
  zaruka: { nazev: trText("Záruka"), popis: trText("Záruční, nebo pozáruční oprava podle zaškrtnutí Záruka při příjmu.") },
  faktura: { nazev: trText("Faktura"), popis: trText("Vyfakturované zakázky (i souhrnnou fakturou), nebo bez faktury. Záloha se nepočítá. Ukáže se, jen když máte zapnuté Faktury.") },
  firma: { nazev: trText("Firma"), popis: trText("Na kterou firmu (IČO) zakázka patří. Ukáže se, jen když má servis další firmy.") },
  b2b: { nazev: trText("B2B zákazník"), popis: trText("Firemní zákazníci (příznak B2B na kartě zákazníka nebo „B2B“ ve jméně či firmě).") },
};

/** Hodnota „nic“: technik nepřidělen, typ nevyplněn, hlavní firma. */
export const NIC = "__nic";

// bez-prekladu: uložená hodnota filtru
export const ANO = "ano";

// bez-prekladu: uložená hodnota filtru
export const NE = "ne";

/** Zpětná kompatibilita názvů. */
export const B2B_ANO = ANO;
export const B2B_NE = NE;

/** Filtry s volbou ano / ne. */
const ANO_NE: readonly KlicFiltru[] = ["b2b", "zaruka", "faktura", "cekaNaDil"];

/** Volby stáří (dní). */
export const DNY_STARI = ["7", "14", "30", "60"] as const;

/** Vybraná hodnota u každého zapnutého filtru; chybějící klíč = filtr nevybraný. */
export type VybraneFiltry = Partial<Record<KlicFiltru, string>>;

/** Popisky druhů předání pro nabídku (sdílené s automatizacemi a pravidly firem). */
export const MOZNOSTI_PREDANI: { value: DruhPredani; label: string }[] = DRUHY_PREDANI.map((d) => ({ value: d, label: DRUH_PREDANI_LABELS[d] }));

/** Nabídka hodnot filtrů, které nezávisí na datech servisu. */
export const MOZNOSTI_PEVNE: Partial<Record<KlicFiltru, { value: string; label: string }[]>> = {
  prevzeti: MOZNOSTI_PREDANI,
  odevzdani: MOZNOSTI_PREDANI,
  stari: [
    { value: "7", label: trText("Starší než 7 dní") },
    { value: "14", label: trText("Starší než 14 dní") },
    { value: "30", label: trText("Starší než 30 dní") },
    { value: "60", label: trText("Starší než 60 dní") },
  ],
  cekaNaDil: [{ value: ANO, label: trText("Čeká na díl") }, { value: NE, label: trText("Nečeká na díl") }],
  zaruka: [{ value: ANO, label: trText("Záruční") }, { value: NE, label: trText("Pozáruční") }],
  faktura: [{ value: ANO, label: trText("Vyfakturováno") }, { value: NE, label: trText("Bez faktury") }],
  b2b: [{ value: ANO, label: trText("Jen B2B") }, { value: NE, label: trText("Bez B2B") }],
};

/**
 * Platné klíče z uložených předvoleb (neznámé se zahodí, pořadí podle
 * KLICE_FILTRU). Kdo předvolbu ještě nemá, dostane VYCHOZI_FILTRY; prázdný
 * seznam (vše vypnuté) zůstává prázdný.
 */
export function normalizujDostupneFiltry(v: unknown): KlicFiltru[] {
  if (v === undefined || v === null) return [...VYCHOZI_FILTRY];
  if (!Array.isArray(v)) return [...VYCHOZI_FILTRY];
  return KLICE_FILTRU.filter((k) => v.includes(k));
}

/** Jen výběry zapnutých filtrů s platnou hodnotou. */
export function platneVybrane(vybrane: VybraneFiltry, dostupne: readonly KlicFiltru[]): VybraneFiltry {
  const out: VybraneFiltry = {};
  for (const k of dostupne) {
    const v = vybrane[k];
    if (typeof v !== "string" || v === "") continue;
    if ((k === "prevzeti" || k === "odevzdani") && !(DRUHY_PREDANI as readonly string[]).includes(v)) continue;
    if (ANO_NE.includes(k) && v !== ANO && v !== NE) continue;
    if (k === "stari" && !(DNY_STARI as readonly string[]).includes(v)) continue;
    out[k] = v;
  }
  return out;
}

export function jeNejakyFiltr(vybrane: VybraneFiltry): boolean {
  return Object.keys(vybrane).length > 0;
}

/** Údaje zakázky, podle kterých se filtruje (TicketEx z mapSupabaseTicketToTicketEx). */
export type ZakazkaProFiltr = {
  id?: string;
  status?: string | null;
  createdAt?: string | null;
  handoffMethod?: string | null;
  handbackMethod?: string | null;
  assignedTo?: string | null;
  deviceType?: string | null;
  firmaId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerCompany?: string | null;
  warrantyClaim?: boolean | null;
};

/** Data mimo zakázku, která některé filtry potřebují. */
export type KontextFiltru = {
  /** Id karet zákazníků, které platí za B2B (useB2bZakaznici). */
  b2bZakaznici: ReadonlySet<string>;
  /** Zakázky s aktivní fakturou (štítek faktury v seznamu). */
  vyfakturovane: ReadonlySet<string>;
  /** Zakázky s dílem na cestě (zakazkySDilemNaCeste). */
  dilNaCeste: ReadonlySet<string>;
  /** Klíče stavů typu „Čeká na díl“ (rozpoznejRoleStavu). */
  stavyCekaNaDil: ReadonlySet<string>;
  /** Teď – pro stáří zakázky. */
  ted: Date;
};

export const PRAZDNY_KONTEXT: KontextFiltru = {
  b2bZakaznici: new Set(),
  vyfakturovane: new Set(),
  dilNaCeste: new Set(),
  stavyCekaNaDil: new Set(),
  ted: new Date(0),
};

/**
 * Hranice stáří: začátek dne (dnes − dní + 1) v místním čase. Zakázka
 * přijatá před ní je „starší než N dní“ (kalendářně – přijatá před týdnem
 * v jakoukoli hodinu se počítá). Mění se jen o půlnoci.
 */
export function hraniceStari(ted: Date, dni: number): Date {
  return new Date(ted.getFullYear(), ted.getMonth(), ted.getDate() - dni + 1);
}

/**
 * Je zakázka B2B? Jako public.firmy_je_b2b: „B2B“ ve jméně nebo firmě na
 * zakázce, nebo karta zákazníka označená jako B2B (`b2bZakaznici` = id karet,
 * pro které platí zakaznikJeB2b(b2b, jméno, firma)).
 */
export function jeZakazkaB2b(t: ZakazkaProFiltr, b2bZakaznici: ReadonlySet<string>): boolean {
  if (zakaznikJeB2b(false, t.customerName, t.customerCompany)) return true;
  return !!t.customerId && b2bZakaznici.has(t.customerId);
}

/** Čeká zakázka na díl? Stav typu „Čeká na díl“ nebo díl na cestě (jako Dnes). */
export function cekaNaDil(t: ZakazkaProFiltr, k: Pick<KontextFiltru, "dilNaCeste" | "stavyCekaNaDil">): boolean {
  return (!!t.status && k.stavyCekaNaDil.has(t.status)) || (!!t.id && k.dilNaCeste.has(t.id));
}

/** Odpovídá zakázka všem vybraným filtrům? `vybrane` už z platneVybrane. */
export function odpovidaFiltrum(t: ZakazkaProFiltr, vybrane: VybraneFiltry, k: KontextFiltru): boolean {
  if (vybrane.prevzeti && druhPredani(t.handoffMethod) !== vybrane.prevzeti) return false;
  if (vybrane.odevzdani && druhPredani(t.handbackMethod) !== vybrane.odevzdani) return false;
  if (vybrane.technik && (vybrane.technik === NIC ? !!t.assignedTo : t.assignedTo !== vybrane.technik)) return false;
  if (vybrane.typZarizeni && (vybrane.typZarizeni === NIC ? !!t.deviceType : t.deviceType !== vybrane.typZarizeni)) return false;
  if (vybrane.firma && (vybrane.firma === NIC ? !!t.firmaId : t.firmaId !== vybrane.firma)) return false;
  if (vybrane.b2b && jeZakazkaB2b(t, k.b2bZakaznici) !== (vybrane.b2b === ANO)) return false;
  if (vybrane.stari) {
    const vznik = new Date(t.createdAt ?? "").getTime();
    if (!(vznik < hraniceStari(k.ted, Number(vybrane.stari)).getTime())) return false;
  }
  if (vybrane.zaruka && (t.warrantyClaim === true) !== (vybrane.zaruka === ANO)) return false;
  if (vybrane.faktura && (!!t.id && k.vyfakturovane.has(t.id)) !== (vybrane.faktura === ANO)) return false;
  if (vybrane.cekaNaDil && cekaNaDil(t, k) !== (vybrane.cekaNaDil === ANO)) return false;
  return true;
}

/**
 * Parametr p_filtry pro zakazky_seznam; null = žádný filtr (dotaz beze
 * změny). Stáří jde jako hranice (stariPred, ISO), čeká na díl i se
 * seznamem stavů typu „Čeká na díl“ (cekaNaDilStavy) – role stavů zná jen
 * prohlížeč, stejně jako p_k_prevzeti.
 */
export function filtryProServer(vybrane: VybraneFiltry, k: Pick<KontextFiltru, "ted" | "stavyCekaNaDil">): Record<string, unknown> | null {
  if (!jeNejakyFiltr(vybrane)) return null;
  const { stari, ...zbytek } = vybrane;
  const out: Record<string, unknown> = { ...zbytek };
  if (stari) out.stariPred = hraniceStari(k.ted, Number(stari)).toISOString();
  if (vybrane.cekaNaDil) out.cekaNaDilStavy = [...k.stavyCekaNaDil].sort();
  return out;
}
