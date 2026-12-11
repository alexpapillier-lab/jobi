/**
 * Další filtry seznamu zakázek (Nastavení → Rozhraní → Filtry a stránkování).
 *
 * Každý si v osobních předvolbách zapne, které filtry chce mít nad seznamem
 * (uiCfg.orders.dalsiFiltry); v přehledu pak z každého vybere jednu hodnotu.
 * Filtry pracují jen s poli, která zakázka už má – nic nového se neukládá
 * a nepotřebují žádné oprávnění navíc (vidí se jen zakázky, které člen vidí).
 *
 * Druh převzetí a odevzdání se rozpoznává sdíleným pravidlem druhPredani()
 * (supabase/functions/_shared/zpusobPredani.ts) – stejným, podle kterého
 * se přiřazuje firma (SQL public.druh_predani) a filtrují automatizace.
 * B2B stejně jako pravidla firem (zakaznikJeB2b / public.firmy_je_b2b).
 *
 * Při serverovém stránkování to samé počítá SQL funkce
 * public.zakazka_odpovida_filtrum (migrace 20270124110000_zakazky_dalsi_filtry.sql)
 * – shodu hlídá test parity (pravidlaSeznamu.parita.test.ts).
 */
import { DRUHY_PREDANI, DRUH_PREDANI_LABELS, druhPredani, type DruhPredani } from "../../../supabase/functions/_shared/zpusobPredani";
import { zakaznikJeB2b } from "../../../supabase/functions/_shared/kategorieZarizeni";

export type KlicFiltru = "prevzeti" | "odevzdani" | "technik" | "typZarizeni" | "firma" | "b2b";

/** Pořadí v Nastavení i v přehledu. */
export const KLICE_FILTRU: readonly KlicFiltru[] = ["prevzeti", "odevzdani", "technik", "typZarizeni", "firma", "b2b"];

export const POPISY_FILTRU: Record<KlicFiltru, { nazev: string; popis: string }> = {
  prevzeti: { nazev: "Převzetí", popis: "Jak zařízení přišlo do servisu: osobně, poštou / zásilkou, nebo kurýrem." },
  odevzdani: { nazev: "Odevzdání", popis: "Jak se zařízení vrací zákazníkovi (na zakázce Způsob předání): osobně, poštou / zásilkou, nebo kurýrem." },
  technik: { nazev: "Technik", popis: "Komu je zakázka přidělená. Ukáže se, jen když servis přiděluje zakázky technikům." },
  typZarizeni: { nazev: "Typ zařízení", popis: "Typ zařízení ze zakázky (Nastavení → Zakázky → Typy zařízení)." },
  firma: { nazev: "Firma", popis: "Na kterou firmu (IČO) zakázka patří. Ukáže se, jen když má servis další firmy." },
  b2b: { nazev: "B2B zákazník", popis: "Firemní zákazníci (příznak B2B na kartě zákazníka nebo „B2B“ ve jméně či firmě)." },
};

/** Hodnota „nic“: technik nepřidělen, typ nevyplněn, hlavní firma. */
export const NIC = "__nic";

export const B2B_ANO = "ano";
export const B2B_NE = "ne";

/** Vybraná hodnota u každého zapnutého filtru; chybějící klíč = filtr nevybraný. */
export type VybraneFiltry = Partial<Record<KlicFiltru, string>>;

/** Popisky druhů předání pro nabídku (sdílené s automatizacemi a pravidly firem). */
export const MOZNOSTI_PREDANI: { value: DruhPredani; label: string }[] = DRUHY_PREDANI.map((d) => ({ value: d, label: DRUH_PREDANI_LABELS[d] }));

/** Platné klíče z uložených předvoleb (neznámé se zahodí, pořadí podle KLICE_FILTRU). */
export function normalizujDostupneFiltry(v: unknown): KlicFiltru[] {
  if (!Array.isArray(v)) return [];
  return KLICE_FILTRU.filter((k) => v.includes(k));
}

/** Jen výběry zapnutých filtrů s neprázdnou hodnotou; předání jen platné druhy. */
export function platneVybrane(vybrane: VybraneFiltry, dostupne: readonly KlicFiltru[]): VybraneFiltry {
  const out: VybraneFiltry = {};
  for (const k of dostupne) {
    const v = vybrane[k];
    if (typeof v !== "string" || v === "") continue;
    if ((k === "prevzeti" || k === "odevzdani") && !(DRUHY_PREDANI as readonly string[]).includes(v)) continue;
    if (k === "b2b" && v !== B2B_ANO && v !== B2B_NE) continue;
    out[k] = v;
  }
  return out;
}

export function jeNejakyFiltr(vybrane: VybraneFiltry): boolean {
  return Object.keys(vybrane).length > 0;
}

/** Údaje zakázky, podle kterých se filtruje (TicketEx z mapSupabaseTicketToTicketEx). */
export type ZakazkaProFiltr = {
  handoffMethod?: string | null;
  handbackMethod?: string | null;
  assignedTo?: string | null;
  deviceType?: string | null;
  firmaId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerCompany?: string | null;
};

/**
 * Je zakázka B2B? Jako public.firmy_je_b2b: „B2B“ ve jméně nebo firmě na
 * zakázce, nebo karta zákazníka označená jako B2B (`b2bZakaznici` = id karet,
 * pro které platí zakaznikJeB2b(b2b, jméno, firma)).
 */
export function jeZakazkaB2b(t: ZakazkaProFiltr, b2bZakaznici: ReadonlySet<string>): boolean {
  if (zakaznikJeB2b(false, t.customerName, t.customerCompany)) return true;
  return !!t.customerId && b2bZakaznici.has(t.customerId);
}

/** Odpovídá zakázka všem vybraným filtrům? `vybrane` už z platneVybrane. */
export function odpovidaFiltrum(t: ZakazkaProFiltr, vybrane: VybraneFiltry, b2bZakaznici: ReadonlySet<string>): boolean {
  if (vybrane.prevzeti && druhPredani(t.handoffMethod) !== vybrane.prevzeti) return false;
  if (vybrane.odevzdani && druhPredani(t.handbackMethod) !== vybrane.odevzdani) return false;
  if (vybrane.technik && (vybrane.technik === NIC ? !!t.assignedTo : t.assignedTo !== vybrane.technik)) return false;
  if (vybrane.typZarizeni && (vybrane.typZarizeni === NIC ? !!t.deviceType : t.deviceType !== vybrane.typZarizeni)) return false;
  if (vybrane.firma && (vybrane.firma === NIC ? !!t.firmaId : t.firmaId !== vybrane.firma)) return false;
  if (vybrane.b2b && jeZakazkaB2b(t, b2bZakaznici) !== (vybrane.b2b === B2B_ANO)) return false;
  return true;
}

/** Parametr p_filtry pro zakazky_seznam; null = žádný filtr (dotaz beze změny). */
export function filtryProServer(vybrane: VybraneFiltry): Record<string, string> | null {
  return jeNejakyFiltr(vybrane) ? { ...vybrane } as Record<string, string> : null;
}
