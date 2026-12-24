/**
 * Kontrola překladu: node scripts/preklad/kontrola.ts
 *   --serad   seřadí slovník
 *   --rizika  vypíše místa v celé aplikaci, kde kód rozhoduje podle českého textu
 * Totéž hlídá v CI src/i18n/preklad.test.ts.
 */
import ts from "typescript";
import { VYJIMKA, klicSlovniku } from "./sber.ts";
import { prectiSoubor, prevedeneSoubory } from "./oblasti.ts";
import { chybyPrekladu, seberVse, serazeny } from "./slovnik.ts";

/** Chyby v převedených souborech: text napevno, české formátování data, překlad dřív než slovník. */
export function kontrolaKodu(): string[] {
  const chyby: string[] = [];
  for (const [soubor, sber] of seberVse(prevedeneSoubory()).sbery) {
    const kod = prectiSoubor(soubor);
    for (const j of sber.jednotky) if (j.druh !== "prevedene") chyby.push(`${soubor}:${j.radek} text napevno „${j.cs[0].slice(0, 60)}“ – obalte ho tr()`);
    for (const n of sber.nejiste) chyby.push(`${soubor}:${n.radek} „${n.text}“ – ${n.duvod}`);
    for (const r of sber.rizika) chyby.push(`${soubor}:${r.radek} „${r.text}“ – ${r.duvod}; v jiném jazyce přestane platit`);
    kod.split("\n").forEach((r, i, radky) => {
      if (/["']cs-CZ["']/.test(r) && !VYJIMKA.test(r) && !VYJIMKA.test(radky[i - 1] ?? "")) chyby.push(`${soubor}:${i + 1} „cs-CZ“ napevno – použijte src/i18n/format.ts`);
    });
    for (const j of sber.jednotky) {
      if (!ts.isCallExpression(j.uzel) || !/^trN?$/.test(j.uzel.expression.getText())) continue;
      let vFunkci = false;
      for (let p: ts.Node | undefined = j.uzel; p; p = p.parent) if (ts.isFunctionLike(p)) vFunkci = true;
      if (!vFunkci) chyby.push(`${soubor}:${j.radek} tr() mimo funkci se spustí dřív, než se načte slovník – použijte trText() a při zobrazení trD()`);
    }
  }
  return chyby;
}
/** Chyby ve slovníku: chybějící překlady převedených textů, rozbité proměnné. */
export function kontrolaSlovniku(slovnik: Record<string, string>): string[] {
  const chyby: string[] = [];
  for (const [soubor, sber] of seberVse(prevedeneSoubory()).sbery)
    for (const j of sber.jednotky) {
      if (j.druh !== "prevedene") continue;
      const klic = klicSlovniku(j.cs, j.vyznam);
      if (!slovnik[klic] && !(j.vyznam && slovnik[klicSlovniku(j.cs)])) chyby.push(`${soubor}:${j.radek} chybí anglicky „${klic}“ – doplňte src/i18n/en.json`);
    }
  for (const [klic, en] of Object.entries(slovnik)) for (const ch of chybyPrekladu(klic, en)) chyby.push(`en.json „${klic}“ → „${en}“: ${ch}`);
  if (JSON.stringify(Object.keys(slovnik)) !== JSON.stringify(Object.keys(serazeny(slovnik)))) chyby.push("en.json není seřazený – spusťte node scripts/preklad/kontrola.ts --serad");
  return [...new Set(chyby)];
}

if (process.argv[1]?.endsWith("preklad/kontrola.ts")) {
  const fs = await import("node:fs");
  const cesta = new URL("../../src/i18n/en.json", import.meta.url);
  let slovnik = JSON.parse(fs.readFileSync(cesta, "utf8")) as Record<string, string>;
  if (process.argv.includes("--serad")) { slovnik = serazeny(slovnik); fs.writeFileSync(cesta, JSON.stringify(slovnik, null, 2) + "\n"); }
  const chyby = [...kontrolaKodu(), ...kontrolaSlovniku(slovnik)];
  chyby.forEach((c) => console.log(c));
  if (process.argv.includes("--rizika")) for (const [soubor, sber] of seberVse().sbery) for (const r of sber.rizika) console.log(`${soubor}:${r.radek} „${r.text}“ – ${r.duvod}`);
  // Překlady k textům, které už v aplikaci nejsou (změnila se čeština).
  const { hesla } = seberVse();
  const osirele = Object.keys(slovnik).filter((k) => !hesla.has(k));
  if (osirele.length) console.log(`\nBez českého protějšku (${osirele.length}):\n${osirele.join("\n")}`);
  console.log(chyby.length ? `\nChyb: ${chyby.length}` : `V pořádku: ${prevedeneSoubory().length} převedených souborů, ${Object.keys(slovnik).length} překladů.`);
  process.exit(chyby.length ? 1 : 0);
}
