import type { Browser, CDPSession, Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_SERVIS_ID, type prihlaseni } from "./natoceni";

/**
 * Záznam pro produkční videa (video/ – Remotion).
 *
 * Natáčení a střih jsou oddělené: tady se jen zaznamená skutečná aplikace
 * (ostré snímky ve 2× rozlišení přes CDP screencast) a časová osa událostí –
 * značky scén, kliknutí a psaní i s obdélníky prvků, na které se má kamera
 * zaměřit. Kurzor, přiblížení, titulky, zrychlení a formáty dělá až render
 * ve video/ podle scénáře. Záznam proto nemusí čekat „pro diváka“.
 *
 * Výstup v test-results/zaznamy/<nazev>/: zaznam.mp4 (30 fps) a zaznam.json.
 */

export const VIEWPORT = { width: 1280, height: 800 };
const DSF = 2;
const KLIC_SERVISU = "jobsheet_active_service_id_v1";
export const ZAZNAMY = "test-results/zaznamy";

export type Obdelnik = { x: number; y: number; w: number; h: number };
export type Udalost =
  | { typ: "znacka"; id: string; t: number; cil?: Obdelnik }
  | { typ: "klik"; id?: string; t: number; x: number; y: number; cil?: Obdelnik }
  | { typ: "psani"; id?: string; od: number; do: number; cil?: Obdelnik };

export type ZaznamJson = {
  nazev: string;
  viewport: { width: number; height: number };
  dsf: number;
  fps: number;
  delka: number;
  udalosti: Udalost[];
};

async function obdelnik(l: Locator): Promise<Obdelnik | undefined> {
  const b = await l.boundingBox().catch(() => null);
  return b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : undefined;
}

export class Zaznam {
  private snimky: { soubor: string; t: number }[] = [];
  private udalosti: Udalost[] = [];
  private t0 = 0;
  private constructor(
    readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly nazev: string,
    private readonly adresar: string,
    private readonly zavri: () => Promise<void>,
  ) {}

  static async zacni(browser: Browser, stav: Awaited<ReturnType<typeof prihlaseni>>, nazev: string): Promise<Zaznam> {
    const adresar = join(ZAZNAMY, nazev);
    rmSync(adresar, { recursive: true, force: true });
    mkdirSync(join(adresar, "snimky"), { recursive: true });
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DSF,
      locale: "cs-CZ",
      timezoneId: "Europe/Prague",
      storageState: stav,
    });
    const page = await ctx.newPage();
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
    // Skrýt systémový kurzor i posuvníky – kurzor kreslí až render.
    await page.addInitScript(() => {
      const s = document.createElement("style");
      s.textContent = "*{cursor:none!important} ::-webkit-scrollbar{width:0!important;height:0!important}";
      document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
    });
    const cdp = await ctx.newCDPSession(page);
    const z = new Zaznam(page, cdp, nazev, adresar, () => ctx.close());
    let n = 0;
    cdp.on("Page.screencastFrame", (f) => {
      const soubor = `s${String(++n).padStart(6, "0")}.jpg`;
      writeFileSync(join(adresar, "snimky", soubor), Buffer.from(f.data, "base64"));
      // Čas příchodu snímku, ne metadata.timestamp – ten má jiné hodiny než Date.now()
      // (v CI posun o několik sekund) a události by neseděly na obraz.
      const t = Date.now() / 1000;
      if (!z.t0) z.t0 = t;
      z.snimky.push({ soubor, t });
      void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: VIEWPORT.width * DSF,
      maxHeight: VIEWPORT.height * DSF,
      everyNthFrame: 1,
    });
    return z;
  }

  /** Sekundy od prvního snímku. */
  private ted(): number {
    return this.t0 ? Date.now() / 1000 - this.t0 : 0;
  }

  /** Značka v čase – na ni se odkazují scény (začátek/konec, cíl kamery). */
  async znacka(id: string, cil?: Locator) {
    this.udalosti.push({ typ: "znacka", id, t: this.ted(), cil: cil ? await obdelnik(cil) : undefined });
  }

  /** Klikne; render na to místo dovede kurzor a ukáže kliknutí. */
  async klik(prvek: Locator, id?: string) {
    await prvek.scrollIntoViewIfNeeded();
    const cil = await obdelnik(prvek);
    if (cil) {
      const x = cil.x + cil.w / 2, y = cil.y + cil.h / 2;
      await this.page.mouse.move(x, y);
      this.udalosti.push({ typ: "klik", id, t: this.ted(), x, y, cil });
    }
    await prvek.click();
  }

  /** Vyplní pole po znacích (render psaní zrychlí). */
  async napis(pole: Locator, text: string, id?: string) {
    // Lidské tempo: kurzor má čas dojet k poli, píše se čitelně a po poli je krátký nádech.
    await this.pauza(350);
    await this.klik(pole);
    await this.pauza(150);
    const od = this.ted();
    await pole.pressSequentially(text, { delay: 70 });
    this.udalosti.push({ typ: "psani", id, od, do: this.ted(), cil: await obdelnik(pole) });
    await this.pauza(250);
  }

  async pauza(ms: number) {
    await this.page.waitForTimeout(ms);
  }

  /** Ukončí záznam a složí zaznam.mp4 (30 fps) + zaznam.json. */
  async konec(): Promise<ZaznamJson> {
    await this.pauza(500);
    const konec = this.ted();
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    await this.zavri();
    const fps = 30;
    if (this.snimky.length === 0) throw new Error("Záznam nemá žádné snímky.");
    // Screencast posílá snímky jen při změně a někdy v dávkách. Složíme přesnou
    // řadu po 1/30 s: pro každý výstupní snímek poslední zachycený do té doby
    // (pevné odkazy, žádné kopírování). Délka videa pak sedí s časovou osou.
    mkdirSync(join(this.adresar, "rada"), { recursive: true });
    const pocet = Math.max(1, Math.round(konec * fps));
    let j = 0;
    for (let k = 0; k < pocet; k++) {
      const t = this.t0 + k / fps;
      while (j + 1 < this.snimky.length && this.snimky[j + 1].t <= t) j++;
      linkSync(join(this.adresar, "snimky", this.snimky[j].soubor), join(this.adresar, "rada", `r${String(k).padStart(6, "0")}.jpg`));
    }
    execFileSync("ffmpeg", [
      "-loglevel", "error", "-y", "-framerate", String(fps), "-i", "rada/r%06d.jpg",
      "-vf", `scale=${VIEWPORT.width * DSF}:${VIEWPORT.height * DSF}:flags=lanczos`,
      "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      "zaznam.mp4",
    ], { cwd: this.adresar });
    rmSync(join(this.adresar, "rada"), { recursive: true, force: true });
    rmSync(join(this.adresar, "snimky"), { recursive: true, force: true });
    const json: ZaznamJson = { nazev: this.nazev, viewport: VIEWPORT, dsf: DSF, fps, delka: konec, udalosti: this.udalosti };
    writeFileSync(join(this.adresar, "zaznam.json"), JSON.stringify(json, null, 2));
    return json;
  }
}
