/**
 * Co se stalo s tiskovou úlohou poté, co ji systém přijal.
 *
 * `lp` vrátí číslo úlohy hned po zařazení do fronty – to ještě neznamená, že
 * papír vyjel. Tady se z fronty systému (CUPS) zjistí, jestli úloha doběhla,
 * pořád čeká, nebo stojí, protože je tiskárna pozastavená.
 *
 * Jen macOS a Linux (CUPS). Na Windows se stav nezjišťuje a vrací „neznámý“.
 */
import { spawn } from "child_process";

export type StavUlohy = {
  /** `tiskne_se` = ve frontě nebo se tiskne, `hotovo` = fronta ji dokončila. */
  stav: "tiskne_se" | "hotovo" | "chyba" | "neznamy";
  tiskarna?: string;
  /** Proč úloha stojí – čitelně pro uživatele. */
  duvod?: string;
};

/** Číslo úlohy z výstupu `lp`: „request id is DOLNI-42 (1 file(s))“ → „DOLNI-42“. */
export function cisloUlohy(vystupLp: string): string | null {
  const m = /request id is (\S+-\d+)/.exec(vystupLp) ?? /^(\S+-\d+)$/.exec(vystupLp.trim());
  return m ? m[1] : null;
}

/** Smí se s tímhle číslem úlohy volat systémový příkaz? Název fronty a pořadové číslo. */
export function platneCisloUlohy(id: unknown): id is string {
  return typeof id === "string" && id.length <= 200 && /^[A-Za-z0-9_][A-Za-z0-9_.-]*-\d+$/.test(id);
}

/** Název fronty z čísla úlohy: „EPSON_XP-6000-12“ → „EPSON_XP-6000“. */
export function tiskarnaUlohy(id: string): string {
  return id.replace(/-\d+$/, "");
}

const DUVODY: Array<[RegExp, string]> = [
  [/media-empty|out of paper|paper.*empty/i, "došel papír"],
  [/media-jam|paper jam/i, "zaseknutý papír"],
  [/toner-empty|marker-supply-empty|ink.*empty|out of (ink|toner)/i, "došel toner nebo inkoust"],
  [/door-open|cover-open/i, "otevřený kryt"],
  [/offline|not connected|unable to (connect|locate)|not responding|connecting to printer/i, "tiskárna není připojená nebo je vypnutá"],
];

function lidskyDuvod(text: string): string | undefined {
  for (const [vzor, duvod] of DUVODY) if (vzor.test(text)) return duvod;
  return undefined;
}

/**
 * Stav úlohy z výpisů `lpstat` (v prostředí LC_ALL=C).
 *  - `nedokoncene`: `lpstat -W not-completed -o`
 *  - `dokoncene`:   `lpstat -W completed -o`
 *  - `tiskarna`:    `lpstat -p <fronta>` (i s řádkem důvodu pod ním)
 *
 * Fronta „dokončeno“ obsahuje i úlohy zrušené ručně; ty se od vytištěných
 * tímhle způsobem rozeznat nedají.
 */
export function stavZVypisu(id: string, nedokoncene: string, dokoncene: string, tiskarna: string): StavUlohy {
  const fronta = tiskarnaUlohy(id);
  const jeVe = (vypis: string) => vypis.split("\n").some((r) => r.trim().split(/\s+/)[0] === id);
  if (jeVe(nedokoncene)) {
    const duvod = lidskyDuvod(tiskarna);
    if (/\bdisabled\b/i.test(tiskarna)) return { stav: "chyba", tiskarna: fronta, duvod: duvod ?? "tiskárna je pozastavená" };
    if (duvod) return { stav: "chyba", tiskarna: fronta, duvod };
    return { stav: "tiskne_se", tiskarna: fronta };
  }
  if (jeVe(dokoncene)) return { stav: "hotovo", tiskarna: fronta };
  return { stav: "neznamy", tiskarna: fronta };
}

export type SpusteniPrikazu = (prikaz: string, argumenty: string[]) => Promise<string>;

const LPSTAT = process.platform === "darwin" ? "/usr/bin/lpstat" : "lpstat";

/** Spustí příkaz bez shellu a vrátí výstup; selhání = prázdný výstup. */
const spustPrikaz: SpusteniPrikazu = (prikaz, argumenty) =>
  new Promise((resolve) => {
    let vystup = "";
    try {
      const p = spawn(prikaz, argumenty, { env: { ...process.env, LC_ALL: "C" }, stdio: ["ignore", "pipe", "pipe"] });
      const t = setTimeout(() => p.kill("SIGTERM"), 5000);
      p.stdout?.on("data", (d) => (vystup += d.toString()));
      p.stderr?.on("data", (d) => (vystup += d.toString()));
      p.on("error", () => {
        clearTimeout(t);
        resolve("");
      });
      p.on("close", () => {
        clearTimeout(t);
        resolve(vystup);
      });
    } catch {
      resolve("");
    }
  });

export async function stavTiskoveUlohy(id: string, spust: SpusteniPrikazu = spustPrikaz, platforma: string = process.platform): Promise<StavUlohy> {
  if (!platneCisloUlohy(id)) return { stav: "neznamy" };
  if (platforma === "win32") return { stav: "neznamy", tiskarna: tiskarnaUlohy(id) };
  const fronta = tiskarnaUlohy(id);
  const [nedokoncene, dokoncene, tiskarna] = await Promise.all([
    spust(LPSTAT, ["-W", "not-completed", "-o", fronta]),
    spust(LPSTAT, ["-W", "completed", "-o", fronta]),
    spust(LPSTAT, ["-p", fronta]),
  ]);
  return stavZVypisu(id, nedokoncene, dokoncene, tiskarna);
}
