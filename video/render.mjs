// Render videí: node render.mjs [--scenar prvni-zakazka] [--rezim showcase,tutorial] [--format 16x9,4x5,9x16] [--zvuky ne]
// Záznam musí být ve video/public/zaznamy/<zaznam>/ (zaznam.mp4 + zaznam.json z e2e/videa/zaznamy.spec.ts).
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition, getCompositions } from "@remotion/renderer";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const koren = path.dirname(fileURLToPath(import.meta.url));
const argy = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const rezimy = (argy.rezim ?? "showcase").split(",");
const formaty = (argy.format ?? "16x9,4x5,9x16").split(",");

const inputProps = argy.zvuky === "ne" ? { zvuky: false } : {};
const serveUrl = await bundle({ entryPoint: path.join(koren, "src/index.ts"), publicDir: path.join(koren, "public") });
const vse = await getCompositions(serveUrl, { inputProps });
const vybrane = vse.filter((c) => {
  const [scenar, rezim, format] = [c.id.split("-").slice(0, -2).join("-"), c.id.split("-").at(-2), c.id.split("-").at(-1)];
  return (!argy.scenar || argy.scenar === scenar) && rezimy.includes(rezim) && formaty.includes(format);
});
if (vybrane.length === 0) throw new Error("Žádná kompozice neodpovídá zadání.");
mkdirSync(path.join(koren, "out"), { recursive: true });
for (const c of vybrane) {
  const composition = await selectComposition({ serveUrl, id: c.id, inputProps });
  const vystup = path.join(koren, "out", `${c.id}.mp4`);
  let posledni = -1;
  console.log(`▶ ${c.id} (${(composition.durationInFrames / composition.fps).toFixed(1)} s, ${composition.width}×${composition.height})`);
  await renderMedia({
    composition, serveUrl, inputProps, codec: "h264", outputLocation: vystup, crf: 18, pixelFormat: "yuv420p",
    concurrency: Number(process.env.REMOTION_SOUBEZNOST ?? 0) || null,
    onProgress: ({ progress }) => { const p = Math.floor(progress * 10); if (p !== posledni) { posledni = p; process.stdout.write(` ${p * 10}%`); } },
  });
  console.log(`\n  ✓ ${vystup}`);
}
