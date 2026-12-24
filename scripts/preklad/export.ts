/**
 * Vyveze texty aplikace pro překlad do angličtiny:
 *   npm run preklad:export                 – jen to, co ještě nemá překlad
 *   npm run preklad:export -- --vse        – úplně všechno
 *   npm run preklad:export -- --kam <složka>   (jinak ~/Downloads/jobi-preklad-en)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CASTI, prectiNavrhy } from "./navrhy.ts";
import { KOREN } from "./oblasti.ts";
import { seberVse } from "./slovnik.ts";
import { rozdel } from "./soubory.ts";

const arg = process.argv.slice(2);
const kam = arg.includes("--kam") ? arg[arg.indexOf("--kam") + 1] : join(homedir(), "Downloads", "jobi-preklad-en");
const slovnik = JSON.parse(readFileSync(join(KOREN, "src/i18n/en.json"), "utf8")) as Record<string, string>;
const navrhy = prectiNavrhy();
const vse = [...seberVse().hesla.values()];
const hesla = arg.includes("--vse") ? vse : vse.filter((h) => !slovnik[h.klic] && !CASTI.some((c) => navrhy[c][h.klic]));
const casti = rozdel(hesla);

const kPrekladu = join(kam, "1-k-prekladu"), hotove = join(kam, "2-hotove");
for (const d of [kPrekladu, hotove]) mkdirSync(d, { recursive: true });
// Mažou se jen vlastní soubory z minulého exportu, hotových překladů se to netýká.
for (const f of readdirSync(kPrekladu)) if (/^\d{3}-.*\.json$/.test(f)) rmSync(join(kPrekladu, f));

const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
const seznam: string[] = [];
casti.forEach((c, i) => {
  const jmeno = `${String(i + 1).padStart(3, "0")}-${slug(c.oblast)}.json`;
  // Jeden text na řádek: soubor se dá přečíst i okem a ChatGPT se v něm neztratí.
  writeFileSync(join(kPrekladu, jmeno), `[\n${c.radky.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
  seznam.push(`| ${jmeno} | ${c.oblast} | ${c.radky.length} | ${c.radky.reduce((s, r) => s + r.cs.length, 0)} |`);
});
const zadani = readFileSync(join(KOREN, "scripts/preklad/zadani-pro-chatgpt.md"), "utf8");
writeFileSync(join(kam, "ZADANI-PRO-CHATGPT.txt"), zadani);
const navod = readFileSync(join(KOREN, "scripts/preklad/navod.md"), "utf8").replace("{{POCET}}", String(casti.length)).replace("{{TEXTU}}", hesla.length.toLocaleString("cs-CZ")).replace("{{SEZNAM}}", seznam.join("\n"));
writeFileSync(join(kam, "NAVOD.md"), navod);
if (!existsSync(join(hotove, "sem-ukladejte-odpovedi.txt"))) writeFileSync(join(hotove, "sem-ukladejte-odpovedi.txt"), "Sem uložte odpovědi ChatGPT. Na názvu souboru nezáleží, stačí .json nebo .txt.\n");
console.log(`${hesla.length} textů (${hesla.reduce((s, h) => s + h.cs.join("|").length, 0)} znaků) v ${casti.length} souborech → ${kam}`);
