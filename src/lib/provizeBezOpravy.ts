/**
 * Volba „Nepočítat zakázky bez opravy“ (provize_nastaveni.nepocitat_bez_opravy
 * a bez_opravy_slova, migrace 20270114120000_provize_bez_opravy.sql).
 *
 * Když technik zařízení neopraví, zůstane na zakázce jen diagnostika a doprava
 * (Zásilkovna, poštovné…). Z takové zakázky se provize neplatí: synchronizace
 * ji zapíše jako vyřazenou se základem 0 a poznámkou POZNAMKA_BEZ_OPRAVY.
 * Zakázka s aspoň jednou skutečnou opravou se počítá celá, diagnostika
 * i doprava včetně.
 *
 * Samotné porovnání dělá SQL funkce `provize_polozka_bez_opravy`: bez ohledu na
 * velikost písmen, slovo musí sedět na začátek slova v názvu („PPL“ tedy
 * nechytí „Apple“) a položka spojující víc úkonů („Diagnostika + výměna…“) se
 * bere jako oprava. Tady jsou jen texty a převod políčka na seznam.
 */
import { seznamVyloucenych, textVyloucenych } from "./provizeVylouceneOpravy";

/** Výchozí slova – stejná jako výchozí hodnota sloupce bez_opravy_slova v databázi. */
export const VYCHOZI_SLOVA_BEZ_OPRAVY: readonly string[] = ["Diagnostik", "Zásilkovn", "Poštovn", "Doprav", "DPD", "PPL"];

/** Poznámka řádku, ze kterého vyloučené opravy udělaly nulu (dřívější pravidlo). */
export const POZNAMKA_VYLOUCENE_OPRAVY = "jen vyloučené opravy";
/** Poznámka řádku zakázky bez opravy (jen diagnostika / doprava). */
export const POZNAMKA_BEZ_OPRAVY = "bez opravy (jen diagnostika / doprava)";

/** Poznámka řádku zakázky s vyloučeným zařízením (provize_nastaveni.vyloucena_zarizeni). */
export const POZNAMKA_VYLOUCENE_ZARIZENI = "vyloučené zařízení";

/** Vyřadila řádek synchronizace sama (vyloučené opravy, zakázka bez opravy, vyloučené zařízení)? */
export function jeAutomatickyDuvod(poznamka: string | null | undefined): boolean {
  return poznamka === POZNAMKA_VYLOUCENE_OPRAVY || poznamka === POZNAMKA_BEZ_OPRAVY || poznamka === POZNAMKA_VYLOUCENE_ZARIZENI;
}

/**
 * Z políčka na seznam pro databázi. Prázdné políčko = výchozí slova: prázdný
 * seznam by volbu potichu vypnul (nic by nesedělo), a to nikdo nechce.
 */
export function seznamSlovBezOpravy(vstup: string): string[] {
  const slova = seznamVyloucenych(vstup);
  return slova.length ? slova : [...VYCHOZI_SLOVA_BEZ_OPRAVY];
}

/** Zpátky do políčka; chybějící hodnota (starší databáze) = výchozí slova. */
export function textSlovBezOpravy(seznam: readonly string[] | null | undefined): string {
  return textVyloucenych(Array.isArray(seznam) && seznam.length ? seznam : VYCHOZI_SLOVA_BEZ_OPRAVY);
}
