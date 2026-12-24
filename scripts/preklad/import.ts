/**
 * Načte hotové překlady zpátky:
 *   npm run preklad:import                      – složka ~/Downloads/jobi-preklad-en/2-hotove
 *   npm run preklad:import -- <složka|soubor>   – odjinud
 *   npm run preklad:import -- --zkouska         – jen zkontroluje, nic nezapíše
 *   npm run preklad:import -- --prepis          – přepíše i to, co už přeložené je
 * Text převedené obrazovky jde do slovníku src/i18n/en.json, ostatní do zásoby
 * návrhů (viz navrhy.ts), která se do aplikace nebalí. Vložený kód se nepřebírá.
 * Překlad s chybou (ztracená proměnná, značka, tvar čísla) se nepřijme.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { castNavrhu, jeKod, prectiNavrhy, zapisNavrhy, CASTI } from "./navrhy.ts";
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
/** Slovník píše „can’t“, ne „can't“. */
const oblyApostrof = (t: string) => (/<[a-z]/i.test(t) ? t : t.replace(/(?<=\p{L})'(?=\p{L}|\s|$)/gu, "’"));
const navrhy = prectiNavrhy();
const kod: string[] = [];
let novych = 0, chyb = 0;
for (const f of soubory) {
  let odpoved: Map<string, string>;
  try { odpoved = prectiOdpoved(readFileSync(f, "utf8")); } catch (e) { chyb++; console.log(`✗ ${f}: ${(e as Error).message}`); continue; }
  const v = zkontroluj(odpoved, podleId);
  let zapsano = 0, rucni = 0;
  for (const [k, surovy] of Object.entries(v.prijate)) {
    const en = oblyApostrof(surovy);
    const h = hesla.get(k)!;
    if (jeKod(h)) { kod.push(h.id); continue; }
    if (!h.prevedene && !slovnik[k]) {
      const cast = navrhy[castNavrhu(h)];
      if (cast[k] !== en && (!cast[k] || arg.includes("--prepis"))) { cast[k] = en; zapsano++; }
      continue;
    }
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
if (!arg.includes("--zkouska")) zapisNavrhy(navrhy);
console.log(`\nZásoba návrhů: ${CASTI.map((c) => `${c} ${Object.keys(navrhy[c]).length}`).join(", ")}. Vložený kód vynechán: ${kod.join(", ") || "nic"}.`);
const zbyva = [...hesla.values()].filter((h) => !slovnik[h.klic] && !CASTI.some((c) => navrhy[c][h.klic])).length;
const osirele = Object.keys(slovnik).filter((k) => !hesla.has(k)).length;
console.log(`\n${arg.includes("--zkouska") ? "Zkouška, nic se nezapsalo. " : ""}Nových: ${novych}, nepřijatých: ${chyb}, zbývá přeložit: ${zbyva}${osirele ? `, bez českého protějšku: ${osirele}` : ""}.`);
process.exit(chyb ? 1 : 0);
