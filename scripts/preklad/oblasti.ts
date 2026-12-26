/** Které soubory se překládají, jak se která část jmenuje a v jakém pořadí. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const KOREN = fileURLToPath(new URL("../..", import.meta.url));

/** Skupina = pořadí překladu; 1 je to, co servis vidí nejčastěji. */
export type Oblast = { id: string; nazev: string; skupina: 1 | 2 | 3 | 4 | 5; poznamka?: string };

const PRAVNI = "Právní nebo účetní text: přeložte srozumitelně, ale jen jako pracovní verzi – před použitím ho zkontroluje člověk.";
const OBLASTI: [RegExp, Oblast][] = [
  // Cizí země zatím nemají obdobu: texty zůstávají jen pro servisy v Česku.
  [/eet/i, { id: "eet", nazev: "EET", skupina: 5, poznamka: PRAVNI }],
  [/^src\/pages\/Calendar/, { id: "kalendar", nazev: "Kalendář", skupina: 1 }],
  [/^src\/(layout|App|main|auth|state|theme|context|hooks|constants|utils)/, { id: "kostra", nazev: "Menu, lišta a společné části", skupina: 1 }],
  [/^src\/components\/(orders|tickets)/, { id: "zakazky", nazev: "Zakázky", skupina: 1 }],
  [/^src\/components/, { id: "spolecne", nazev: "Společná okna a přihlášení", skupina: 1 }],
  [/^src\/pages\/Orders/, { id: "zakazky", nazev: "Zakázky", skupina: 1 }],
  [/^src\/pages\/Dnes/, { id: "dnes", nazev: "Dnes", skupina: 1 }],
  [/^src\/pages\/Customers/, { id: "zakaznici", nazev: "Zákazníci", skupina: 1 }],
  [/^src\/pages\/Inventory/, { id: "sklad", nazev: "Sklad", skupina: 2 }],
  [/^src\/pages\/Devices/, { id: "zarizeni", nazev: "Zařízení a ceník oprav", skupina: 2 }],
  [/^src\/pages\/Invoices/, { id: "faktury", nazev: "Faktury", skupina: 2 }],
  [/^src\/pages\/Pokladna/, { id: "pokladna", nazev: "Pokladna", skupina: 2 }],
  [/^src\/pages\/(Statistics|Odmeny|Provize)/, { id: "statistiky", nazev: "Statistiky a odměny", skupina: 2 }],
  [/^src\/pages\/(Sms|Zasilky)/, { id: "sms-zasilky", nazev: "SMS chaty a zásilky", skupina: 2 }],
  [/^src\/pages\/Settings/, { id: "nastaveni", nazev: "Nastavení", skupina: 3 }],
  [/^src\/lib\/pruvodci/, { id: "pruvodci", nazev: "Průvodci v aplikaci", skupina: 3 }],
  [/^src\/lib/, { id: "hlasky", nazev: "Hlášky, popisky a názvy sdílené v aplikaci", skupina: 2 }],
  [/^jobidocs/, { id: "jobidocs", nazev: "Doklady a JobiDocs", skupina: 4 }],
  [/^supabase\/functions\/_shared\/obory/, { id: "vychozi-hodnoty", nazev: "Výchozí hodnoty pro nový servis", skupina: 4, poznamka: "Názvy, které si nový servis dostane do nastavení a může je přepsat." }],
  [/^supabase\/functions/, { id: "server", nazev: "E-maily, SMS, portál zákazníka a odpovědi serveru", skupina: 4, poznamka: "SMS pište krátce a bez diakritiky a typografických uvozovek; delší zpráva je dražší." }],
];

/**
 * Nepřekládá se: administrace majitele, testy a ukázky, číselníky a věci, kde
 * český text nečte člověk, ale program (rozpoznávání sloupců při importu,
 * hledání, znalosti nápovědy generované z českých článků).
 */
const VYNECHAT = [
  /\.(test|spec|d)\.tsx?$/, /_test\.ts$/, /__integration__/, /\.ukazka\.ts$/, /\/e2e\//, /\.config\.ts$/,
  /^src\/(admin|mock|types|i18n)\//, /^src\/lib\/(bezDiakritiky|demoData|provizeImport|napovedaHledani|napovedaZdroje|nazevZarizeni)/,
  /^src\/pages\/Statistics\/exportProAi/, /^supabase\/functions\/_shared\/(napovedaZnalosti|generovane|testovaciUcty|hlidac|admin|svatky)/,
  /^supabase\/functions\/(admin|owner|hlidac)/, /^jobidocs\/(e2e|scripts|dist|release|test)/,
];

export function oblast(soubor: string): Oblast {
  return OBLASTI.find(([v]) => v.test(soubor))?.[1] ?? { id: "ostatni", nazev: "Ostatní", skupina: 3 };
}
export function jeKPrekladu(soubor: string): boolean {
  return /^(src|jobidocs|supabase\/functions)\/.*\.(tsx?|mjs|js)$/.test(soubor) && !VYNECHAT.some((v) => v.test(soubor));
}
export function souboryKPrekladu(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src", "jobidocs", "supabase/functions"], { cwd: KOREN, encoding: "utf8", maxBuffer: 1 << 26 })
    .split("\n").filter(jeKPrekladu).sort();
}
export const prectiSoubor = (soubor: string) => readFileSync(join(KOREN, soubor), "utf8");

/**
 * Konstanty ze souborů, které sdílí i server („soubor#KONSTANTA“). Zůstávají
 * bez obalení, aplikace je překládá při zobrazení přes `trD` – kontrola proto
 * hlídá aspoň to, že mají anglický překlad.
 */
export const sdileneKonstanty = () => (JSON.parse(prectiSoubor("scripts/preklad/sdilene.json")) as string[]).map((x) => { const [soubor, konstanta] = x.split("#"), [jmeno, vlastnost] = konstanta.split("."); return { soubor, jmeno, vlastnost }; });

/** Soubory, které už jsou převedené – hlídá je src/i18n/preklad.test.ts. */
export function prevedeneSoubory(): string[] {
  const vzory = JSON.parse(prectiSoubor("scripts/preklad/prevedeno.json")) as string[];
  return souboryKPrekladu().filter((s) => vzory.some((v) => (v.endsWith("/") ? s.startsWith(v) : s === v)));
}
