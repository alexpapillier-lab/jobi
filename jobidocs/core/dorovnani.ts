/**
 * Změření a dorovnání dokumentu ZVENKU – pro tisk ve webové verzi.
 *
 * Tiskový iframe webové verze má `sandbox` bez `allow-scripts` (CSP a
 * zpevnění webu): kdyby se do HTML dokladu někdy dostal
 * skript, nespustí se. Tím se ale nespustí ani měřicí skript z rendereru
 * (`FIT_SKRIPT` v ./render.ts). Totéž proto udělá aplikace z rodičovské
 * stránky nad `iframe.contentDocument` (iframe má `allow-same-origin`).
 *
 * Logika je stejná jako ve `FIT_SKRIPT` – při změně upravit obě místa.
 * Desktop (JobiDocs) a PDF ze serveru dál používají skript uvnitř HTML.
 */

const KROKY: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [-0.5, 1], [-0.5, 0.85], [-1, 0.85], [-1, 0.7], [-1.5, 0.7], [-2, 0.6], [-2.5, 0.5],
];

export type VysledekDorovnani = { stran: number; pismo: number; pretece: boolean };

function skryjRozbiteObrazky(doc: Document): void {
  for (const img of Array.from(doc.images)) {
    if (img.hasAttribute("data-hide-on-error") && img.complete && !img.naturalWidth) img.style.display = "none";
  }
}

/** Počká na obrázky a písma (nejdéle `limitMs`), jako `ready()` ve skriptu. */
async function pockejNaObsah(doc: Document, limitMs: number): Promise<void> {
  const obrazky = Array.from(doc.images).filter((i) => !i.complete);
  const cekani = obrazky.map((i) => new Promise<void>((r) => {
    i.addEventListener("load", () => r(), { once: true });
    i.addEventListener("error", () => r(), { once: true });
  }));
  const pisma = doc.fonts?.ready ? doc.fonts.ready.then(() => undefined, () => undefined) : Promise.resolve();
  await Promise.race([
    Promise.all([...cekani, pisma]),
    new Promise<void>((r) => setTimeout(r, limitMs)),
  ]);
}

/**
 * Dorovná dokument v iframu: písmo a mezery u `fit: onePage`, čísla stran,
 * skrytí nenačtených obrázků. Nastaví `data-fit="done"` jako skript.
 */
export async function dorovnejDokument(doc: Document, limitMs = 3000): Promise<VysledekDorovnani> {
  const root = doc.documentElement;
  const fit = root.getAttribute("data-fit-mode") === "onePage";
  const zaklad = parseFloat(root.getAttribute("data-font-base") || "10") || 10;
  const hotovo = (v: VysledekDorovnani): VysledekDorovnani => {
    root.dataset.fit = "done";
    root.dataset.pages = String(v.stran);
    root.dataset.fontSize = String(v.pismo);
    root.dataset.overflow = v.pretece ? "1" : "0";
    return v;
  };
  if (root.dataset.fit === "done") {
    return { stran: Number(root.dataset.pages) || 1, pismo: Number(root.dataset.fontSize) || zaklad, pretece: root.dataset.overflow === "1" };
  }
  try {
    await pockejNaObsah(doc, limitMs);
    skryjRozbiteObrazky(doc);
    if (!doc.body) return hotovo({ stran: 1, pismo: zaklad, pretece: false });

    const px = (mm: number): number => {
      const d = doc.createElement("div");
      d.style.cssText = `position:absolute;visibility:hidden;height:${mm}mm;width:1px;top:0;left:0`;
      doc.body.appendChild(d);
      const h = d.getBoundingClientRect().height;
      d.remove();
      return h;
    };
    const pretok = (): number => {
      const p = doc.querySelector(".page[data-main]");
      return p ? p.getBoundingClientRect().height - px(296.6) : 0;
    };
    const nastav = (fs: number, sp: number) => {
      root.style.setProperty("--fs", `${fs}pt`);
      root.style.setProperty("--sp", String(sp));
    };

    let zvolene: readonly [number, number] = [zaklad + KROKY[0][0], KROKY[0][1]];
    nastav(zvolene[0], zvolene[1]);
    if (fit) {
      for (const [d, sp] of KROKY) {
        zvolene = [zaklad + d, sp];
        nastav(zvolene[0], zvolene[1]);
        if (pretok() <= 0.5) break;
      }
    }
    const over = pretok();
    let stran = doc.querySelectorAll(".page").length;
    // Kolik listů navíc zabere hlavní strana, když přeteče. Číslo strany stojí
    // na jejím konci, tedy na POSLEDNÍM z těch listů – dřív tam bylo vždy „1“.
    let navic = 0;
    if (over > 0.5) {
      const hlavni = doc.querySelector(".page[data-main]") as HTMLElement;
      const cs = (doc.defaultView ?? window).getComputedStyle(hlavni);
      const vypln = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const list = px(296.6) - vypln;
      navic = list > 1 ? Math.max(1, Math.ceil((hlavni.getBoundingClientRect().height - vypln - 0.5) / list) - 1) : 1;
    }
    stran += navic;
    let n = 0;
    doc.querySelectorAll(".page").forEach((p) => {
      n += 1 + (p.hasAttribute("data-main") ? navic : 0);
      p.querySelectorAll("[data-page-no]").forEach((e) => { e.textContent = String(n); });
    });
    doc.querySelectorAll("[data-page-total]").forEach((e) => { e.textContent = String(stran); });
    return hotovo({ stran, pismo: zvolene[0], pretece: over > 0.5 });
  } catch {
    return hotovo({ stran: 1, pismo: zaklad, pretece: false });
  }
}
