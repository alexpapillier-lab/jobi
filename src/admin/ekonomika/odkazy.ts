/** Odkazy mezi obrazovkami Ekonomiky a Plateb (adresa = stav). */
import { sestavHash } from "../smerovani";
import type { Obdobi } from "./model";

/** Období ve tvaru parametru obrazovky Platby. */
export const obdobiPlateb = (o: Obdobi) => (o.od === o.do ? o.od : o.druh === "rok" ? o.od.slice(0, 4) : `${o.od}_${o.do}`);
export const odkazEk = (z: string | null, o: Obdobi, navic: Record<string, string> = {}) =>
  sestavHash({ sekce: "penize", cast: "ekonomika", parametry: { ...(z ? { z } : {}), ...(o.druh === "vlastni" ? { o: "vlastni", od: o.od, do: o.do } : { ...(o.druh !== "mesic" ? { o: o.druh } : {}), k: o.od }), ...navic } });
