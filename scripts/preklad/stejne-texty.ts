/**
 * Najde texty, které zůstaly v angličtině stejné jako v češtině. Doplňuje
 * kontrolu „zbylá čeština“ z průchodů, která pozná hlavně háčky a čárky –
 * „protokol, fotky“ jí projde. Výpis je k přečtení člověkem: jména, zařízení
 * a stavy, které si napsal servis, jsou stejné správně.
 *
 *   node scripts/preklad/stejne-texty.ts <složka cs otisků> <složka en otisků>
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";

type Otisk = Record<string, { texty: string[] }>;
const [cs, en] = process.argv.slice(2);
if (!cs || !en) throw new Error("Použití: node scripts/preklad/stejne-texty.ts <cs> <en>");
const nacti = (cesta: string) => JSON.parse(readFileSync(cesta, "utf8")) as Otisk;
const bezAtributu = (t: string) => t.replace(/^@[\w-]+: /, "").trim().replace(/\s+/g, " ");

const nalez = new Map<string, string>();
for (const soubor of readdirSync(en).filter((f) => f.endsWith(".json"))) {
  const cesky = `${cs}/${soubor.replace("-en-", "-cs-")}`;
  if (!existsSync(cesky)) continue;
  const a = nacti(cesky), b = nacti(`${en}/${soubor}`);
  for (const krok of Object.keys(b)) {
    const texty = new Set(a[krok]?.texty ?? []);
    for (const t of b[krok].texty) {
      const cisty = bezAtributu(t);
      if (texty.has(t) && /\p{L}{2}/u.test(cisty) && !nalez.has(cisty)) nalez.set(cisty, `${soubor.split("-en-")[0]} / ${krok}`);
    }
  }
}
for (const [text, kde] of [...nalez].sort(([a], [b]) => a.localeCompare(b, "cs"))) console.log(`${text}\n    ${kde}`);
