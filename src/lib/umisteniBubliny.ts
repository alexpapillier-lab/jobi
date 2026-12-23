/**
 * Kam položit bublinu průvodce vůči prvku, o kterém mluví (nový vzhled).
 * Zkouší pod prvek, nad něj, vpravo a vlevo; vezme první stranu, kam se
 * bublina vejde celá. Když se nevejde nikam (prvek přes celé okno), sedne
 * dolů doprostřed. Šipka míří na střed prvku, ale drží se od rohů bubliny.
 */
export type Obdelnik = { x: number; y: number; width: number; height: number };
export type StranaBubliny = "pod" | "nad" | "vpravo" | "vlevo" | "volne";
export type UmisteniBubliny = { x: number; y: number; strana: StranaBubliny; /** Posun šipky od levého (pod/nad) nebo horního (vpravo/vlevo) okraje bubliny. */ sipka: number };

const OKRAJ = 12;
const MEZERA = 14;
const ROH = 22;

const mezi = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export function umistiBublinu(cil: Obdelnik | null, bublina: { width: number; height: number }, okno: { width: number; height: number }): UmisteniBubliny {
  const { width: w, height: h } = bublina;
  const volne: UmisteniBubliny = { x: mezi((okno.width - w) / 2, OKRAJ, okno.width - w - OKRAJ), y: Math.max(OKRAJ, okno.height - h - 28), strana: "volne", sipka: 0 };
  if (!cil || cil.width <= 0 || cil.height <= 0) return volne;
  const stredX = cil.x + cil.width / 2;
  const stredY = cil.y + cil.height / 2;
  const vodorovne = (y: number, strana: "pod" | "nad"): UmisteniBubliny => {
    const x = mezi(stredX - w / 2, OKRAJ, okno.width - w - OKRAJ);
    return { x, y, strana, sipka: mezi(stredX - x, ROH, w - ROH) };
  };
  const svisle = (x: number, strana: "vpravo" | "vlevo"): UmisteniBubliny => {
    const y = mezi(stredY - h / 2, OKRAJ, okno.height - h - OKRAJ);
    return { x, y, strana, sipka: mezi(stredY - y, ROH, h - ROH) };
  };
  if (cil.y + cil.height + MEZERA + h <= okno.height - OKRAJ) return vodorovne(cil.y + cil.height + MEZERA, "pod");
  if (cil.y - MEZERA - h >= OKRAJ) return vodorovne(cil.y - MEZERA - h, "nad");
  if (cil.x + cil.width + MEZERA + w <= okno.width - OKRAJ) return svisle(cil.x + cil.width + MEZERA, "vpravo");
  if (cil.x - MEZERA - w >= OKRAJ) return svisle(cil.x - MEZERA - w, "vlevo");
  return volne;
}
