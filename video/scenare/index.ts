import type { Scenar } from "../src/logika/typy";
import { fotkyZTelefonu } from "./fotky-z-telefonu";
import { prvniZakazka } from "./prvni-zakazka";

/** Všechny scénáře videí. Nový scénář = nový soubor + záznam v e2e/videa/zaznamy.spec.ts. */
export const SCENARE: Scenar[] = [prvniZakazka, fotkyZTelefonu];
