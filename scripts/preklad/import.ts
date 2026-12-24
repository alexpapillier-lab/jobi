/**
 * Načte hotové překlady zpátky:
 *   npm run preklad:import                      – složka ~/Downloads/jobi-preklad-en/2-hotove
 *   npm run preklad:import -- <složka|soubor>   – odjinud
 *   npm run preklad:import -- --zkouska         – jen zkontroluje, nic nezapíše
 *   npm run preklad:import -- --prepis          – přepíše i to, co už přeložené je
 * Překlad s chybou (ztracená proměnná, značka, tvar čísla) se nepřijme.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { KOREN } from "./oblasti.ts";
import { seberVse, serazeny } from "./slovnik.ts";
import { prectiOdpoved, zkontroluj } from "./soubory.ts";

const arg = process.argv.slice(2);
const zdroj = arg.find((a) => !a.startsWith("--")) ?? join(homedir(), "Downloads", "jobi-preklad-en", "2-hotove");
const cesta = join(KOREN, "src/i18n/en.json");
const slovnik = JSON.parse(readFileSync(cesta, "utf8")) as Record<string, string>;
const { hesla } = seberVse();
const podleId = new Map([...hesla.values()].map((h) => [h.id, h]));

const soubory = statSync(zdroj).isDirectory() ? readdirSync(zdroj).filter((f) => /\.(json|txt|md)$/.test(f) && !f.startsWith("sem-")).sort().map((f) => join(zdroj, f)) : [zdroj];
let novych = 0, chyb = 0;
for (const f of soubory) {
  let odpoved: Map<string, string>;
  try { odpoved = prectiOdpoved(readFileSync(f, "utf8")); } catch (e) { chyb++; console.log(`✗ ${f}: ${(e as Error).message}`); continue; }
  const v = zkontroluj(odpoved, podleId);
  let zapsano = 0, rucni = 0;
  for (const [k, en] of Object.entries(v.prijate)) {
    if (slovnik[k] === en) continue;
    if (slovnik[k] && !arg.includes("--prepis")) { rucni++; continue; }
    slovnik[k] = en; zapsano++;
  }
  novych += zapsano; chyb += v.chyby.length;
  console.log(`${v.chyby.length ? "✗" : "✓"} ${f}: v souboru ${odpoved.size}, nových ${zapsano}${rucni ? `, ponecháno dosavadních ${rucni}` : ""}${v.prazdne.length ? `, prázdných ${v.prazdne.length}` : ""}${v.nezname.length ? `, neznámý klíč ${v.nezname.length}` : ""}`);
  for (const c of v.chyby) console.log(`    CHYBA ${c}`);
  for (const p of v.podezrele) console.log(`    zkontrolovat: ${p}`);
}
if (!arg.includes("--zkouska")) writeFileSync(cesta, JSON.stringify(serazeny(slovnik), null, 2) + "\n");
const zbyva = [...hesla.values()].filter((h) => !slovnik[h.klic]).length;
const osirele = Object.keys(slovnik).filter((k) => !hesla.has(k)).length;
console.log(`\n${arg.includes("--zkouska") ? "Zkouška, nic se nezapsalo. " : ""}Nových: ${novych}, nepřijatých: ${chyb}, zbývá přeložit: ${zbyva}${osirele ? `, bez českého protějšku: ${osirele}` : ""}.`);
process.exit(chyb ? 1 : 0);
