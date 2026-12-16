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
 * Výstup v test-results/zaznamy/<nazev>/: zaznam.mp4 (30 fps) a zaznam.json;
 * záznam telefonu (`zacniTelefon`) vedle něj telefon.mp4 a telefon.json se
 * stejnými hodinami, aby render oba ukázal souběžně.
 */

export const VIEWPORT = { width: 1280, height: 800 };
const DSF = 2;
/** Telefon (iPhone 13/14) pro záznam mobilní stránky. */
export const VIEWPORT_TELEFONU = { width: 390, height: 844 };
const DSF_TELEFONU = 3;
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
    private readonly soubor: string,
    private readonly viewport: { width: number; height: number },
    private readonly dsf: number,
    private readonly zavri: () => Promise<void>,
  ) {}

  static async zacni(browser: Browser, stav: Awaited<ReturnType<typeof prihlaseni>>, nazev: string): Promise<Zaznam> {
    const adresar = join(ZAZNAMY, nazev);
    rmSync(adresar, { recursive: true, force: true });
    const ctx = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DSF,
      locale: "cs-CZ",
      timezoneId: "Europe/Prague",
      storageState: stav,
    });
    const page = await ctx.newPage();
    await page.addInitScript(([k, id]) => localStorage.setItem(k, id), [KLIC_SERVISU, DEMO_SERVIS_ID]);
    return Zaznam.spust(page, ctx, nazev, adresar, "zaznam", VIEWPORT, DSF);
  }

  /**
   * Telefon vedle běžícího záznamu: mobilní okno se stejnými hodinami
   * (časy událostí i snímků se počítají od začátku záznamu počítače).
   * Kamera prohlížeče je falešná – obraz z fotky (playwright.videa.config.ts).
   */
  async zacniTelefon(browser: Browser): Promise<Zaznam> {
    const ctx = await browser.newContext({
      viewport: VIEWPORT_TELEFONU,
      deviceScaleFactor: DSF_TELEFONU,
      isMobile: true,
      hasTouch: true,
      locale: "cs-CZ",
      timezoneId: "Europe/Prague",
      permissions: ["camera"],
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    });
    const page = await ctx.newPage();
    const t = await Zaznam.spust(page, ctx, this.nazev, this.adresar, "telefon", VIEWPORT_TELEFONU, DSF_TELEFONU, this.t0);
    return t;
  }

  private static async spust(
    page: Page,
    ctx: { close(): Promise<void>; newCDPSession(p: Page): Promise<CDPSession> },
    nazev: string,
    adresar: string,
    soubor: string,
    viewport: { width: number; height: number },
    dsf: number,
    t0 = 0,
  ): Promise<Zaznam> {
    const snimky = join(adresar, `snimky-${soubor}`);
    mkdirSync(snimky, { recursive: true });
    // Skrýt systémový kurzor i posuvníky – kurzor kreslí až render.
    await page.addInitScript(() => {
      const s = document.createElement("style");
      s.textContent = "*{cursor:none!important} ::-webkit-scrollbar{width:0!important;height:0!important}";
      document.addEventListener("DOMContentLoaded", () => document.head.appendChild(s));
    });
    const cdp = await ctx.newCDPSession(page);
    const z = new Zaznam(page, cdp, nazev, adresar, soubor, viewport, dsf, () => ctx.close());
    z.t0 = t0;
    let n = 0;
    cdp.on("Page.screencastFrame", (f) => {
      const jmeno = `s${String(++n).padStart(6, "0")}.jpg`;
      writeFileSync(join(snimky, jmeno), Buffer.from(f.data, "base64"));
      // Čas příchodu snímku, ne metadata.timestamp – ten má jiné hodiny než Date.now()
      // (v CI posun o několik sekund) a události by neseděly na obraz.
      const t = Date.now() / 1000;
      if (!z.t0) z.t0 = t;
      z.snimky.push({ soubor: jmeno, t });
      void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 92,
      maxWidth: viewport.width * dsf,
      maxHeight: viewport.height * dsf,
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

  /** Ukončí záznam a složí <soubor>.mp4 (30 fps) + <soubor>.json; `do` = společný konec s druhým záznamem. */
  async konec(doCasu?: number): Promise<ZaznamJson> {
    if (doCasu === undefined) await this.pauza(500);
    const konec = doCasu ?? this.ted();
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    await this.zavri();
    const fps = 30;
    if (this.snimky.length === 0) throw new Error("Záznam nemá žádné snímky.");
    // Screencast posílá snímky jen při změně a někdy v dávkách. Složíme přesnou
    // řadu po 1/30 s: pro každý výstupní snímek poslední zachycený do té doby
    // (pevné odkazy, žádné kopírování). Délka videa pak sedí s časovou osou.
    const rada = join(this.adresar, `rada-${this.soubor}`);
    const snimky = join(this.adresar, `snimky-${this.soubor}`);
    mkdirSync(rada, { recursive: true });
    const pocet = Math.max(1, Math.round(konec * fps));
    let j = 0;
    for (let k = 0; k < pocet; k++) {
      const t = this.t0 + k / fps;
      while (j + 1 < this.snimky.length && this.snimky[j + 1].t <= t) j++;
      linkSync(join(snimky, this.snimky[j].soubor), join(rada, `r${String(k).padStart(6, "0")}.jpg`));
    }
    execFileSync("ffmpeg", [
      "-loglevel", "error", "-y", "-framerate", String(fps), "-i", `rada-${this.soubor}/r%06d.jpg`,
      "-vf", `scale=${this.viewport.width * this.dsf}:${this.viewport.height * this.dsf}:flags=lanczos`,
      "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      `${this.soubor}.mp4`,
    ], { cwd: this.adresar });
    rmSync(rada, { recursive: true, force: true });
    rmSync(snimky, { recursive: true, force: true });
    const json: ZaznamJson = { nazev: this.nazev, viewport: this.viewport, dsf: this.dsf, fps, delka: konec, udalosti: this.udalosti };
    writeFileSync(join(this.adresar, `${this.soubor}.json`), JSON.stringify(json, null, 2));
    return json;
  }
}
