/**
 * Zásoba návrhů překladu (scripts/preklad/navrhy-en.json) od ChatGPT.
 *
 * Do aplikace se nebalí a nic se z ní samo neukáže. Text přejde do slovníku
 * src/i18n/en.json, až se převádí jeho obrazovka a někdo ho přečte:
 *
 *   npm run preklad:navrhy                 – návrhy pro texty, které v převedených souborech chybí
 *   npm run preklad:navrhy -- --zapis      – přesune je do slovníku (pak přečíst v diffu)
 *
 * Část „aplikace“ jsou běžné texty obrazovek. Ostatní části se nepřebírají:
 * zakaznikum (SMS, e-maily, portál, doklady, výchozí hodnoty servisu),
 * pravni (souhlasy, GDPR, záruky, daně, EET – čeká na majitele a právníka),
 * strojove (hledaná slova a hodnoty, které čte program).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { KOREN } from "./oblasti.ts";
import { seberVse, serazeny, type Heslo } from "./slovnik.ts";

export const CASTI = ["aplikace", "zakaznikum", "pravni", "strojove"] as const;
export type Cast = (typeof CASTI)[number];
export type Navrhy = Record<Cast, Record<string, string>>;
const CESTA = join(KOREN, "scripts/preklad/navrhy-en.json");
const CESTA_SLOVNIKU = join(KOREN, "src/i18n/en.json");

const PRAVNI = /GDPR|souhlas|osobní\p{L}* údaj|zpracování údaj|(?<!\p{L})(DPH|EET|FIK|BKP|PKP)(?!\p{L})|(?<!\p{L})da(ň|ně|ní|ni|ňov\p{L}*)(?!\p{L})|zákon(?!č)|záru[kčc]|tržb|účtenk|odstoupen|obchodní podmínk|občansk\p{L}* zákoník/iu;
const STROJOVE = /\((keywords|klicovaSlova)\)$|› (VYCHOZI_SLOVA_BEZ_OPRAVY|SLOUPCE)\b/;
/** Skripty, styly a celé kusy stránek: strojový překlad se jako kód nepřebírá vůbec. */
const KOD = /<\?xml|xmlns:|<script|<style|function ?\(|document\.|addEventListener|@media|\{\s*(display|color|margin|padding)\s*:/;

export function jeKod(h: Heslo): boolean {
  return KOD.test(h.cs.join("|"));
}
export function castNavrhu(h: Heslo): Cast {
  if (h.kde.every((k) => STROJOVE.test(k)) || (h.cs.length === 1 && /^[a-z]+(_[a-z]+)*$/.test(h.cs[0]))) return "strojove";
  if (h.oblast.id === "eet" || PRAVNI.test(h.klic)) return "pravni";
  if (["server", "jobidocs", "vychozi-hodnoty"].includes(h.oblast.id)) return "zakaznikum";
  return "aplikace";
}
export function prectiNavrhy(): Navrhy {
  const prazdne: Navrhy = { aplikace: {}, zakaznikum: {}, pravni: {}, strojove: {} };
  return existsSync(CESTA) ? { ...prazdne, ...(JSON.parse(readFileSync(CESTA, "utf8")) as Partial<Navrhy>) } : prazdne;
}
export function zapisNavrhy(n: Navrhy): void {
  writeFileSync(CESTA, JSON.stringify(Object.fromEntries(CASTI.map((c) => [c, serazeny(n[c])])), null, 2) + "\n");
}

if (process.argv[1]?.endsWith("navrhy.ts")) {
  const slovnik = JSON.parse(readFileSync(CESTA_SLOVNIKU, "utf8")) as Record<string, string>;
  const navrhy = prectiNavrhy();
  const chybi = [...seberVse().hesla.values()].filter((h) => h.prevedene && !slovnik[h.klic]);
  let prevzato = 0;
  for (const h of chybi) {
    const cast = CASTI.find((c) => navrhy[c][h.klic]);
    if (cast === "aplikace") { slovnik[h.klic] = navrhy.aplikace[h.klic]; delete navrhy.aplikace[h.klic]; prevzato++; console.log(`„${h.klic}“\n  → ${slovnik[h.klic]}`); }
    else console.log(`„${h.klic}“\n  ✗ ${cast ? `nepřebírá se (${cast}): ${navrhy[cast][h.klic]}` : "bez návrhu"}`);
  }
  if (process.argv.includes("--zapis")) { writeFileSync(CESTA_SLOVNIKU, JSON.stringify(serazeny(slovnik), null, 2) + "\n"); zapisNavrhy(navrhy); }
  console.log(`\nChybí ${chybi.length}, z návrhů ${prevzato}${process.argv.includes("--zapis") ? " zapsáno do slovníku, přečtěte je v diffu" : ""}.`);
}
