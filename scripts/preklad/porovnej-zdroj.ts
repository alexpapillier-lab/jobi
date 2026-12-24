/**
 * Porovná české texty ve zdrojích proti jiné verzi (výchozí origin/main):
 *   node scripts/preklad/porovnej-zdroj.ts [verze] [složka nebo soubor…]
 * Převod smí text jen obalit. Vypíše každý český text, který zmizel nebo
 * přibyl – zbýt mají jen věty, které se schválně spojily z kousků.
 */
import { execFileSync } from "node:child_process";
import { KOREN, prectiSoubor, souboryKPrekladu } from "./oblasti.ts";
import { seberTexty } from "./sber.ts";

const [verze = "origin/main", ...kde] = process.argv.slice(2);
const git = (...a: string[]) => execFileSync("git", a, { cwd: KOREN, encoding: "utf8", maxBuffer: 1 << 26 });
const zmenene = new Set(git("diff", "--name-only", verze).split("\n"));
const soubory = souboryKPrekladu().filter((s) => zmenene.has(s) && (!kde.length || kde.some((k) => s.startsWith(k))));
const texty = (soubor: string, kod: string) => {
  const m = new Map<string, number>();
  const j = seberTexty(soubor, kod).jednotky;
  // Tvary čísla zvlášť, ať nevadí, že je dřív skládala jiná funkce.
  // Jména proměnných si převod volí, na obrazovce vidět nejsou.
  for (const t of j.flatMap((x) => x.cs).map((x) => x.replace(/\{\w+\}/g, "{}").trim())) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
};
let shodnych = 0, zmen = 0;
for (const s of soubory) {
  let stary = "";
  try { stary = git("show", `${verze}:${s}`); } catch { continue; }
  const a = texty(s, stary), b = texty(s, prectiSoubor(s));
  const pryc = [...a].filter(([t]) => !b.has(t)).map(([t]) => t), navic = [...b].filter(([t]) => !a.has(t)).map(([t]) => t);
  shodnych += [...a].filter(([t]) => b.has(t)).length;
  zmen += pryc.length + navic.length;
  if (pryc.length || navic.length) console.log(`\n${s}\n${pryc.map((t) => `  - ${JSON.stringify(t)}`).concat(navic.map((t) => `  + ${JSON.stringify(t)}`)).join("\n")}`);
}
console.log(`\n${soubory.length} souborů, beze změny ${shodnych} textů, k prohlédnutí ${zmen}.`);
