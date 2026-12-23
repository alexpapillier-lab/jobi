#!/usr/bin/env node
/**
 * Hlídá, kolik JavaScriptu musí prohlížeč stáhnout a zpracovat, než webová
 * verze cokoli ukáže (soubory, na které odkazuje index.html).
 *
 *   npm run build:web && node scripts/velikost-balicku.mjs [složka=dist-web]
 *
 * Do prosince 2026 byla celá aplikace jeden soubor (3,4 MB, 834 kB po
 * kompresi) a přihlašovací obrazovka na pomalém mobilním připojení trvala
 * 5 s. Stránky mimo Zakázky se od té doby stahují zvlášť (src/App.tsx,
 * `linaStranka`). Když tenhle test spadne, nejspíš někdo stránku znovu
 * naimportoval napřímo – místo zvednutí stropu najděte ten import.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/** Strop pro vstupní JavaScript po kompresi brotli (kB). Změřeno 415 kB (build s adresou Supabase; bez ní 330 kB). */
const STROP_VSTUP_JS_KB = 470;
/** Stránky a vykreslení dokladů (`render`), které musí mít vlastní soubor (nesmí být ve vstupním). */
const VLASTNI_SOUBOR = ["Settings", "Inventory", "Invoices", "Statistics", "Customers", "Devices", "Calendar", "render"];

const slozka = path.resolve(process.argv[2] ?? "dist-web");
const index = fs.readFileSync(path.join(slozka, "index.html"), "utf8");
const br = (soubor) => zlib.brotliCompressSync(fs.readFileSync(soubor)).length;
const vstupni = [...index.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+\.js)"/g)].map((m) => m[1].replace(/^.*\/static\//, "static/"));
if (vstupni.length === 0) {
  console.error("V index.html není žádný skript – je to výstup build:web?");
  process.exit(1);
}
let celkem = 0;
for (const s of vstupni) {
  const kB = br(path.join(slozka, s)) / 1024;
  celkem += kB;
  console.log(`  ${s}  ${kB.toFixed(0)} kB (brotli)`);
}
console.log(`Vstupní JavaScript: ${celkem.toFixed(0)} kB po kompresi, strop ${STROP_VSTUP_JS_KB} kB.`);

const soubory = fs.readdirSync(path.join(slozka, "static"));
const chybi = VLASTNI_SOUBOR.filter((s) => !soubory.some((f) => f.startsWith(`${s}-`) && f.endsWith(".js")));
let chyba = false;
if (chybi.length) {
  console.error(`Tyhle stránky nemají vlastní soubor, jsou zpátky ve vstupním: ${chybi.join(", ")}.`);
  chyba = true;
}
// Styly stránek musí zůstat v hlavním souboru stylů (importy v src/main.tsx):
// kdyby se stahovaly až se stránkou, přišly by po theme.css a mobile.css
// a při stejné váze selektoru by je začaly přebíjet. Vlastní styly smí mít
// jen editor šablon, který se stahuje zvlášť odjakživa.
const stylyNavic = soubory.filter((f) => f.endsWith(".css") && !/^(index|EditorSablonWeb)-/.test(f));
if (stylyNavic.length) {
  console.error(`Styly mimo hlavní soubor: ${stylyNavic.join(", ")} – přidejte jejich import do src/main.tsx (před theme.css).`);
  chyba = true;
}
if (celkem > STROP_VSTUP_JS_KB) {
  console.error(`Vstupní JavaScript je nad stropem (${celkem.toFixed(0)} > ${STROP_VSTUP_JS_KB} kB).`);
  chyba = true;
}
process.exit(chyba ? 1 : 0);
