/**
 * Hledání a rychlý skok (⌘K / Ctrl+K) v novém vzhledu.
 *
 * Jedno pole, do kterého se dá napsat název stránky, akce nebo cokoli ze
 * zakázky (číslo, jméno, zařízení). Stránky a akce se filtrují tady;
 * hledání v zakázkách se předá seznamu zakázek, který už hledat umí.
 * Pod ním paleta nabídne pár konkrétních zakázek a zákazníků – stejným
 * dotazem, jakým je našeptává chat po `#`.
 */
import { tr, trText, type TextKPrekladu } from "../i18n/preklad";
export type Prikaz = {
  klic: string;
  nazev: string;
  /** Stránka, Akce, nebo Hledání (trText); přeloží se až v PaletaPrikazu. */
  druh: TextKPrekladu;
  /** Klávesová zkratka, jen pro zobrazení. */
  zkratka?: string | null;
  /** Upřesnění za názvem (jméno a zařízení u zakázky). */
  detail?: string;
};

const bezDiakritiky = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export const KLIC_HLEDANI = "hledat-v-zakazkach";

export function filtrujPrikazy(prikazy: readonly Prikaz[], dotaz: string): Prikaz[] {
  const text = dotaz.trim();
  if (!text) return [...prikazy];
  const d = bezDiakritiky(text);
  const shody = prikazy.filter((p) => bezDiakritiky(p.nazev).includes(d));
  /* Začátek názvu má přednost: „za“ nabídne Zakázky před Zásilkami jen
     pořadím v liště, ale „sk“ má dát Sklad dřív než cokoli se „sk“ uvnitř. */
  const zacina = shody.filter((p) => bezDiakritiky(p.nazev).startsWith(d));
  const obsahuje = shody.filter((p) => !bezDiakritiky(p.nazev).startsWith(d));
  return [...zacina, ...obsahuje, { klic: KLIC_HLEDANI, nazev: tr("Hledat „{text}“ v zakázkách", { text }), druh: trText("Hledání") }];
}

/** Od kolika znaků se ptá databáze; kratší text by našel skoro všechno. */
export const MIN_DOTAZ_ZAZNAMU = 3;

type Zaznam = { typ: string; id: string; popis: string; detail: string };

/**
 * Nalezené zakázky, zákazníci a reklamace jako položky palety. Patří až za ostatní:
 * dorazí se zpožděním a nesmí změnit, co udělá Enter pod rukama.
 */
export function prikazyZeZaznamu(zaznamy: readonly Zaznam[]): Prikaz[] {
  return zaznamy
    .filter((z) => z.typ === "zakazka" || z.typ === "zakaznik" || z.typ === "reklamace")
    .map((z) => ({ klic: `${z.typ}:${z.id}`, nazev: z.popis, detail: z.detail, druh: z.typ === "zakazka" ? trText("Zakázka") : z.typ === "reklamace" ? trText("Reklamace") : trText("Zákazník") }));
}

/* ---- předání hledaného textu seznamu zakázek ---- */

export const UDALOST_HLEDANI = "jobsheet:hledat-v-zakazkach";
let cekajici: string | null = null;

/** Zavolá paleta: text počká, dokud si ho seznam zakázek nevyzvedne. */
export function pozadejHledaniVZakazkach(text: string): void {
  cekajici = text;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(UDALOST_HLEDANI));
}

/** Zavolá seznam zakázek při připojení a na událost; text vydá jen jednou. */
export function vyzvedniHledaniVZakazkach(): string | null {
  const t = cekajici;
  cekajici = null;
  return t;
}
