/**
 * Sbalí renderer dokladů JobiDocs (jobidocs/core) do jednoho souboru pro
 * edge funkce: supabase/functions/_shared/generovane/jobidocs.js.
 *
 * Proč: API na faktury (edge funkce api-invoices) dělá PDF a HTML faktury
 * ze stejné šablony jako tisk v aplikaci. jobidocs/core je psané pro Vite
 * (importy s příponou .js, balíček qrcode-generator z npm), Deno ho přímo
 * nenačte – proto hotový balíček bez závislostí.
 *
 * Spuštění po změně v jobidocs/core:   node scripts/sbal-jobidocs.mjs
 * Test src/lib/jobidocsBalicek.test.ts hlídá, že je balíček aktuální.
 */
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const koren = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CIL = path.join(koren, "supabase/functions/_shared/generovane/jobidocs.js");

const HLAVICKA = `// @ts-self-types="./jobidocs.d.ts"
// VYGENEROVÁNO scripts/sbal-jobidocs.mjs z jobidocs/core – needitovat ručně.
// Po změně v jobidocs/core spusťte: node scripts/sbal-jobidocs.mjs
`;

/** Obsah balíčku jako text (bez zápisu) – používá ho i test aktuálnosti. */
export async function sbal() {
  const vysledek = await build({
    stdin: {
      contents: `export { renderDocument, documentsFromConfig, normalizeDocuments, templateFor } from "./jobidocs/core/index.ts";`,
      resolveDir: koren,
      sourcefile: "jobidocs-vstup.ts",
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    target: "es2022",
    write: false,
    legalComments: "none",
    charset: "utf8",
  });
  return HLAVICKA + vysledek.outputFiles[0].text;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const novy = await sbal();
  const stary = await readFile(CIL, "utf8").catch(() => "");
  if (novy === stary) {
    console.log("jobidocs.js je aktuální");
  } else {
    await writeFile(CIL, novy);
    console.log(`Zapsáno ${path.relative(koren, CIL)} (${Math.round(novy.length / 1024)} kB)`);
  }
}
