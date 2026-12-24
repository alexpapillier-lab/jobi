/**
 * Porovná otisky obrazovek před a po převodu (texty i snímky po bodech):
 *   node scripts/preklad/porovnej-otisky.ts <pred> <po>
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const [pred, po] = process.argv.slice(2);
let chyb = 0, textu = 0, drobne = 0;
for (const f of readdirSync(pred).filter((x) => x.endsWith(".json"))) {
  const a = JSON.parse(readFileSync(join(pred, f), "utf8")), b = JSON.parse(readFileSync(join(po, f), "utf8"));
  for (const krok of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const ta: string[] = a[krok]?.texty ?? [], tb: string[] = b[krok]?.texty ?? [];
    textu += ta.length;
    if (JSON.stringify(ta) === JSON.stringify(tb)) continue;
    chyb++;
    const i = ta.findIndex((t, k) => t !== tb[k]);
    console.log(`TEXT ${f} ${krok}: před ${JSON.stringify(ta[i])} | po ${JSON.stringify(tb[i])} (${ta.length}/${tb.length})`);
  }
}
const snimky = readdirSync(pred).filter((x) => x.endsWith(".png"));
const vysl = await Promise.all(snimky.map(async (f) => {
  if (!existsSync(join(po, f))) return `SNÍMEK ${f}: po převodu chybí`;
  const [x, y] = await Promise.all([pred, po].map((d) => sharp(join(d, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (x.info.width !== y.info.width || x.info.height !== y.info.height) return `SNÍMEK ${f}: jiný rozměr`;
  let n = 0, nejvic = 0;
  for (let i = 0; i < x.data.length; i++) {
    const d = Math.abs(x.data[i] - y.data[i]);
    if (d > 8) n++;
    if (d > nejvic) nejvic = d;
  }
  if (!n) return null;
  // Věta složená dřív z několika kusů se teď kreslí najednou a písmena se posunou
  // o zlomek bodu: slabý odstín na hranách. Skutečná změna (písmeno, barva, posun
  // o celý bod) má rozdíl přes sto.
  if (nejvic <= 70 && n < 1500) { drobne++; return null; }
  return `SNÍMEK ${f}: liší se ${n} hodnot, nejvíc o ${nejvic}`;
}));
for (const v of vysl) if (v) { chyb++; console.log(v); }
console.log(`${textu} textů, ${snimky.length} snímků, rozdílů: ${chyb}; posun písma o zlomek bodu: ${drobne} snímků`);
process.exit(chyb ? 1 : 0);
