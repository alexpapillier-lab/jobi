#!/usr/bin/env node
/**
 * Rozdělení E2E sady na paralelní části (shardy) v CI.
 *
 *   node e2e/shardy.mjs <část> <celkem>     → vypíše soubory pro tuhle část
 *   node e2e/shardy.mjs --prehled <celkem>  → tabulka všech částí (do logu)
 *
 * Proč ne `playwright test --shard=i/N`: Playwright dělí podle POČTU testů,
 * ale soubory trvají velmi různě (dokumenty.spec.ts má 43 testů za 12 s,
 * pruzkumnik.spec.ts jeden test za 3,5 min). Se `--shard=i/4` vycházely části
 * 2 / 7 / 11 / 11 min. Tady se soubory rozdělují podle naměřené délky
 * (e2e/shardy-vahy.json, sekundy) – nejdelší soubor do nejméně vytížené části.
 *
 * Pravidla, na kterých sada stojí:
 *  - Soubor se nikdy nedělí. Úklidové testy („úklid: …“) a `serial` bloky
 *    spoléhají na data z dřívějšího testu v TÉMŽE souboru.
 *  - Uvnitř části jedou soubory abecedně, stejně jako dřív celá sada.
 *  - Seznam souborů dává `playwright test --list`, takže platí testIgnore
 *    z playwright.config.ts. Nový soubor, který ve vahách chybí, dostane
 *    medián – rozdělí se taky, jen méně přesně. Váhy stačí občas obnovit
 *    z logu běhu (časy u jednotlivých testů).
 *  - Výsledek je deterministický: každá část si ho spočítá sama a vyjde
 *    všem stejně, takže každý soubor jede právě jednou.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const koren = join(dirname(fileURLToPath(import.meta.url)), "..");

function souborySady() {
  const vystup = execFileSync(join(koren, "node_modules/.bin/playwright"), ["test", "--list", "--reporter=json"], {
    cwd: koren,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const json = JSON.parse(vystup);
  if (json.errors?.length) throw new Error(`playwright --list hlásí chyby: ${JSON.stringify(json.errors)}`);
  // `file` je relativní k testDir (e2e/).
  const soubory = [...new Set(json.suites.map((s) => relative(koren, join(json.config.rootDir, s.file))))];
  if (soubory.length === 0) throw new Error("playwright --list nenašel žádný soubor.");
  return soubory.sort();
}

export function rozdel(soubory, vahy, celkem) {
  const zname = Object.values(vahy).sort((a, b) => a - b);
  const median = zname.length ? zname[Math.floor(zname.length / 2)] : 30;
  const vaha = (f) => vahy[f.replace(/^e2e\//, "")] ?? median;
  const casti = Array.from({ length: celkem }, () => ({ soubory: [], sekundy: 0 }));
  const poradi = [...soubory].sort((a, b) => vaha(b) - vaha(a) || a.localeCompare(b));
  for (const f of poradi) {
    let cil = casti[0];
    for (const c of casti) if (c.sekundy < cil.sekundy) cil = c;
    cil.soubory.push(f);
    cil.sekundy += vaha(f);
  }
  for (const c of casti) c.soubory.sort();
  return casti;
}

function cislo(hodnota, nazev) {
  const n = Number(hodnota);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${nazev} musí být kladné celé číslo, ne „${hodnota}“.`);
  return n;
}

const [prvni, druhy] = process.argv.slice(2);
const vahy = JSON.parse(readFileSync(join(koren, "e2e/shardy-vahy.json"), "utf8"));

if (prvni === "--prehled") {
  const celkem = cislo(druhy, "celkem");
  rozdel(souborySady(), vahy, celkem).forEach((c, i) =>
    console.log(`část ${i + 1}/${celkem}: ~${Math.round(c.sekundy / 60)} min, ${c.soubory.length} souborů – ${c.soubory.join(" ")}`),
  );
} else {
  const cast = cislo(prvni, "část");
  const celkem = cislo(druhy, "celkem");
  if (cast > celkem) throw new Error(`Část ${cast} je víc než celkem ${celkem}.`);
  const soubory = rozdel(souborySady(), vahy, celkem)[cast - 1].soubory;
  if (soubory.length === 0) throw new Error(`Část ${cast}/${celkem} nedostala žádný soubor – je částí víc než souborů?`);
  console.log(soubory.join("\n"));
}
