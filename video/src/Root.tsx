import { Composition, staticFile } from "remotion";
import { SCENARE } from "../scenare";
import { FORMATY } from "./logika/format";
import { spocitejOsu } from "./logika/osa";
import type { FormatId, Rezim, ZaznamJson } from "./logika/typy";
import { JobiVideo, type VideoProps } from "./sablona/JobiVideo";

const FPS = 30;
const REZIMY: Rezim[] = ["showcase", "tutorial"];

/** Každý scénář × režim × formát je jedna kompozice: <scénář>-<režim>-<formát>. */
export function Root() {
  return (
    <>
      {SCENARE.flatMap((scenar) =>
        REZIMY.flatMap((rezim) =>
          (Object.keys(FORMATY) as FormatId[]).map((formatId) => {
            const fmt = FORMATY[formatId];
            const vychozi: VideoProps = {
              scenarId: scenar.id, rezim, formatId, zaznam: scenar.zaznam, viewport: { width: 1280, height: 800 }, osa: null, zvuky: true,
            };
            return (
              <Composition
                key={`${scenar.id}-${rezim}-${formatId}`}
                id={`${scenar.id}-${rezim}-${formatId}`}
                component={JobiVideo}
                width={fmt.sirka}
                height={fmt.vyska}
                fps={FPS}
                durationInFrames={FPS}
                defaultProps={vychozi}
                calculateMetadata={async ({ props }) => {
                  const nacti = (soubor: string) => fetch(staticFile(`zaznamy/${scenar.zaznam}/${soubor}`)).then((r) => r.json()) as Promise<ZaznamJson>;
                  // Záznam jiného scénáře tu být nemusí – kompozice pak zůstane prázdná.
                  const z = await nacti("zaznam.json").catch(() => null);
                  if (!z) return { durationInFrames: FPS, props };
                  if (scenar.telefon) z.telefon = await nacti("telefon.json");
                  const osa = spocitejOsu(scenar, z, rezim, fmt, FPS);
                  return {
                    durationInFrames: osa.celkem,
                    props: { ...props, osa, viewport: z.viewport, telefonViewport: z.telefon?.viewport ?? null },
                  };
                }}
              />
            );
          }),
        ),
      )}
    </>
  );
}
