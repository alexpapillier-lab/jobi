// Souhrn CPU profilu z e2e-vykon/mock-seznam.spec.ts (VYKON_PROFIL=1).
//   node e2e-vykon/mock/profil-souhrn.mjs <soubor.cpuprofile> [počet] [--vcetne]
// Bez --vcetne: vlastní čas funkce (self). S --vcetne: čas včetně volaných
// funkcí – hodí se na komponenty Reactu (čím je drahé překreslení).
import { readFileSync } from "node:fs";
const p = JSON.parse(readFileSync(process.argv[2], "utf8"));
const n = Number(process.argv[3] ?? 25);
const vcetne = process.argv.includes("--vcetne");
const uzly = new Map(p.nodes.map((u) => [u.id, u]));
const rodic = new Map();
for (const u of p.nodes) for (const c of u.children ?? []) rodic.set(c, u.id);
const jmeno = (u) => `${u.callFrame.functionName || "(anonym)"} ${u.callFrame.url.split("/").pop()}:${u.callFrame.lineNumber + 1}`;
const soucty = new Map();
for (let i = 0; i < p.samples.length; i++) {
  const ms = (p.timeDeltas[i] ?? 0) / 1000;
  if (!vcetne) { const k = jmeno(uzly.get(p.samples[i])); soucty.set(k, (soucty.get(k) ?? 0) + ms); continue; }
  const videno = new Set();
  for (let id = p.samples[i]; id != null; id = rodic.get(id)) {
    const k = jmeno(uzly.get(id));
    if (videno.has(k)) continue;
    videno.add(k);
    soucty.set(k, (soucty.get(k) ?? 0) + ms);
  }
}
const celkem = p.timeDeltas.reduce((a, b) => a + b, 0) / 1000;
console.log(`celkem ${celkem.toFixed(0)} ms`);
const filtr = vcetne ? ([k]) => /^[A-Z]/.test(k) : () => true;
for (const [k, v] of [...soucty.entries()].filter(filtr).sort((a, b) => b[1] - a[1]).slice(0, n)) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
