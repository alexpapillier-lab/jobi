// Souhrn CPU profilu: vlastní čas (self) podle funkce, nejdražší nahoře.
// node e2e-vykon/mock/profil-souhrn.mjs test-results/vykon-profil-uhoz-10000.cpuprofile [počet]
import { readFileSync } from "node:fs";
const p = JSON.parse(readFileSync(process.argv[2], "utf8"));
const n = Number(process.argv[3] ?? 25);
const uzly = new Map(p.nodes.map((u) => [u.id, u]));
const vlastni = new Map();
const dt = p.timeDeltas;
for (let i = 0; i < p.samples.length; i++) {
  const u = uzly.get(p.samples[i]);
  const cf = u.callFrame;
  const k = `${cf.functionName || "(anonym)"} ${cf.url.split("/").pop()}:${cf.lineNumber + 1}`;
  vlastni.set(k, (vlastni.get(k) ?? 0) + (dt[i] ?? 0) / 1000);
}
const celkem = [...vlastni.values()].reduce((a, b) => a + b, 0);
console.log(`celkem ${celkem.toFixed(0)} ms`);
for (const [k, v] of [...vlastni.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)) console.log(`${v.toFixed(1).padStart(8)} ms  ${k}`);
