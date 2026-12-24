/**
 * Převede soubory na `tr(…)`: node scripts/preklad/preved.ts src/pages/Calendar/Agenda.tsx …
 *
 * Mechanická část práce – český text se jen obalí, nemění se ani znak. Po
 * převodu je vždycky potřeba ručně projít rozdíl a doladit:
 *   - konstanty na úrovni souboru dostanou `trText`, při zobrazení k nim patří `trD`,
 *   - data a časy (`toLocaleDateString("cs-CZ")`) přepsat na src/i18n/format.ts,
 *   - věty poskládané z kousků spojit do jedné,
 *   - text, podle kterého se něco rozhoduje (viz „rizika“ na konci výpisu).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import { seberTexty, type Jednotka } from "./sber.ts";
import { KOREN } from "./oblasti.ts";

const uvozovky = (s: string) => JSON.stringify(s).replace(/\u00a0/g, "\\u00a0").replace(/\u202f/g, "\\u202f");
const hodnoty = (j: Jednotka) => (j.dosazeni.length ? `, { ${j.dosazeni.map((d) => (d.jmeno === d.kod ? d.jmeno : `${d.jmeno}: ${d.kod}`)).join(", ")} }` : "");

function naUrovniSouboru(n: ts.Node): boolean {
  for (let p: ts.Node | undefined = n; p; p = p.parent) if (ts.isFunctionLike(p) || ts.isClassDeclaration(p)) return false;
  return true;
}

type Uprava = { od: number; do: number; text: string; funkce: string[] };

function uprava(j: Jednotka, kod: string): Uprava | null {
  const n = j.uzel;
  const sf = n.getSourceFile();
  if (j.druh === "jsx" && j.potomci) {
    const prvni = j.potomci[0], posledni = j.potomci[j.potomci.length - 1];
    const raw = kod.slice(prvni.getFullStart(), posledni.getEnd());
    const pred = ts.isJsxText(prvni) ? /^\s*/.exec(raw)![0] : "";
    const za = ts.isJsxText(posledni) ? /\s*$/.exec(raw)![0] : "";
    const okraj = { od: prvni.getFullStart(), do: posledni.getEnd() };
    if (!j.znacky.length) return { ...okraj, text: `${pred}{tr(${uvozovky(j.cs[0])}${hodnoty(j)})}${za}`, funkce: ["tr"] };
    const t = /["&\\\u00a0]/.test(j.cs[0]) ? `{${uvozovky(j.cs[0])}}` : `"${j.cs[0]}"`;
    const props = [
      ...j.znacky.map((z) => {
        if (ts.isJsxSelfClosingElement(z.prvek)) return `${z.jmeno}={${z.prvek.getText(sf)}}`;
        const jm = z.prvek.openingElement.tagName.getText(sf);
        return `${z.jmeno}={(o) => ${z.prvek.openingElement.getText(sf)}{o}</${jm}>}`;
      }),
      ...j.dosazeni.map((d) => `${d.jmeno}={${d.kod}}`),
    ];
    return { ...okraj, text: `${pred}<Tr t=${t} ${props.join(" ")} />${za}`, funkce: ["Tr"] };
  }
  const od = n.getStart(sf), do_ = n.getEnd();
  if (j.druh === "mnozne") {
    const pocet = j.pocet!.getText(sf);
    const zbytek = j.dosazeni.filter((d) => !(d.jmeno === "n" && d.kod === pocet));
    return { od, do: do_, text: `trN(${pocet}, ${j.cs.map(uvozovky).join(", ")}${zbytek.length ? hodnoty({ ...j, dosazeni: zbytek }) : ""})`, funkce: ["trN"] };
  }
  const f = naUrovniSouboru(n) ? "trText" : "tr";
  const volani = `${f}(${uvozovky(j.cs[0])}${hodnoty(j)})`;
  return { od, do: do_, text: ts.isJsxAttribute(n.parent) ? `{${volani}}` : volani, funkce: [f] };
}

export function prevedKod(soubor: string, puvodni: string): string {
  let kod = puvodni;
  const pouzite = new Set<string>();
  // Vnější věta první; texty uvnitř jejích proměnných přijdou na řadu v dalším kole.
  for (let kolo = 0; kolo < 12; kolo++) {
    const upravy = seberTexty(soubor, kod).jednotky.filter((j) => j.druh !== "prevedene").map((j) => uprava(j, kod)).filter((u): u is Uprava => !!u);
    if (!upravy.length) break;
    upravy.sort((a, b) => a.od - b.od || b.do - a.do);
    const vnejsi: Uprava[] = [];
    for (const u of upravy) if (!vnejsi.length || u.od >= vnejsi[vnejsi.length - 1].do) vnejsi.push(u);
    for (const u of vnejsi.reverse()) {
      kod = kod.slice(0, u.od) + u.text + kod.slice(u.do);
      u.funkce.forEach((f) => pouzite.add(f));
    }
  }
  return pridejImport(soubor, kod, pouzite);
}

function pridejImport(soubor: string, kod: string, pouzite: Set<string>): string {
  const slozka = dirname(soubor);
  const cesta = (c: string) => { const r = relative(slozka, c); return r.startsWith(".") ? r : `./${r}`; };
  const radky: string[] = [];
  const f = ["tr", "trN", "trText"].filter((x) => pouzite.has(x));
  if (f.length) radky.push(`import { ${f.join(", ")} } from "${cesta("src/i18n/preklad")}";`);
  if (pouzite.has("Tr")) radky.push(`import { Tr } from "${cesta("src/i18n/Tr")}";`);
  if (!radky.length) return kod;
  const sf = ts.createSourceFile(soubor, kod, ts.ScriptTarget.Latest, true, soubor.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  // Za poslední import v souvislém bloku na začátku souboru.
  let konec = 0;
  for (const s of sf.statements) { if (!ts.isImportDeclaration(s)) break; konec = s.getEnd(); }
  if (!konec) { const prvni = sf.statements[0]; konec = prvni ? prvni.getFullStart() + (ts.getLeadingCommentRanges(kod, 0)?.[0]?.end ?? 0) : 0; }
  return `${kod.slice(0, konec)}\n${radky.join("\n")}${kod.slice(konec)}`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!)) {
  for (const s of process.argv.slice(2)) {
    const cesta = resolve(KOREN, s);
    const pred = readFileSync(cesta, "utf8");
    const { rizika, nejiste } = seberTexty(s, pred);
    const po = prevedKod(s, pred);
    if (po !== pred) writeFileSync(cesta, po);
    console.log(`${s}: ${seberTexty(s, po).jednotky.filter((j) => j.druh === "prevedene").length} textů`);
    for (const r of [...rizika, ...nejiste]) console.log(`  ! řádek ${r.radek}: ${r.duvod} – ${r.text}`);
  }
}
