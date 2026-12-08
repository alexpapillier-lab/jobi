#!/usr/bin/env node
/**
 * Hlídá, aby do veřejného repa (docs/) nepřibyly interní dokumenty – bezpečnostní
 * rozbory, audity, mapa tajemství, incidenty, specifikace Owneru 2.0, roadmapa
 * nebo zipy. Ty patří do soukromého repa alexpapillier-lab/jobi-interni (CLAUDE.md).
 *
 * Vzory jsou v jediném souboru scripts/interni-dokumenty-vzory.txt.
 * Prochází soubory, které zná git (git ls-files docs), takže lokálně ignorované
 * soubory nevadí. Spuštění: node scripts/kontrola-internich-dokumentu.mjs
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const souborVzoru = fileURLToPath(new URL("./interni-dokumenty-vzory.txt", import.meta.url));
const vzory = readFileSync(souborVzoru, "utf8")
  .split("\n")
  .map((r) => r.trim())
  .filter((r) => r && !r.startsWith("#"))
  .map((r) => new RegExp(r));

const soubory = execFileSync("git", ["ls-files", "-z", "docs"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);

const nalezy = [];
for (const cesta of soubory) {
  const uvnitr = cesta.slice("docs/".length);
  const vzor = vzory.find((v) => v.test(uvnitr));
  if (vzor) nalezy.push(`${cesta}  (vzor ${vzor.source})`);
}

if (nalezy.length) {
  console.error("::error::V docs/ jsou soubory, které vypadají jako interní dokumenty:");
  for (const n of nalezy) console.error(`  ${n}`);
  console.error(
    "Interní dokumenty patří do soukromého repa alexpapillier-lab/jobi-interni (viz CLAUDE.md, " +
      "„Interní dokumenty“). Pokud jde o veřejný dokument, přejmenuj ho, nebo uprav vzory " +
      "v scripts/interni-dokumenty-vzory.txt.",
  );
  process.exit(1);
}
console.log(`Interní dokumenty: v docs/ nic (${soubory.length} souborů, ${vzory.length} vzorů).`);
