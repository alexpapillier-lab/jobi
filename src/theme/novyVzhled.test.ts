import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { atributyVzhledu, prectiNovyVzhled, pouzijAtributyVzhledu, novyVzhledZVoleb, volbaVzhledu, zapisVolbyVzhledu } from "./novyVzhled";

/* Prostředí testů je "node", ne jsdom – úložiště i prvek jsou drobné atrapy. */
function atrapaPrvku() {
  const a = new Map<string, string>();
  return {
    setAttribute: (k: string, v: string) => void a.set(k, v),
    removeAttribute: (k: string) => void a.delete(k),
    getAttribute: (k: string) => a.get(k) ?? null,
    hasAttribute: (k: string) => a.has(k),
  };
}
function atrapaUloziste() {
  const d = new Map<string, string>();
  return {
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => void d.set(k, v),
    clear: () => d.clear(),
  };
}

describe("nový vzhled – atributy na <html>", () => {
  it("vypnutý nemění nic: motiv zůstává, žádné další atributy", () => {
    expect(atributyVzhledu("synthwave", { mode: "dark", accent: null }, false)).toEqual({
      "data-theme": "synthwave", "data-ui": null, "data-ui-accent": null,
    });
    expect(atributyVzhledu("light-green", { mode: "light", accent: "green" }, false)["data-theme"]).toBe("light-green");
  });

  it("zapnutý nechá z motivu jen režim a akcent", () => {
    expect(atributyVzhledu("pink", { mode: "dark", accent: "pink" }, true)).toEqual({
      "data-theme": "dark", "data-ui": "kalibr", "data-ui-accent": "pink",
    });
  });

  it("pojmenovaná předvolba bez akcentu dostane výchozí akcent", () => {
    expect(atributyVzhledu("zl", { mode: "light", accent: null }, true)).toEqual({
      "data-theme": "light", "data-ui": "kalibr", "data-ui-accent": "default",
    });
  });

  it("po vypnutí se atributy nového vzhledu z prvku odstraní", () => {
    const el = atrapaPrvku();
    pouzijAtributyVzhledu(atributyVzhledu("blue", { mode: "dark", accent: "blue" }, true), el as unknown as HTMLElement);
    expect(el.getAttribute("data-ui")).toBe("kalibr");
    pouzijAtributyVzhledu(atributyVzhledu("blue", { mode: "dark", accent: "blue" }, false), el as unknown as HTMLElement);
    expect(el.hasAttribute("data-ui")).toBe(false);
    expect(el.hasAttribute("data-ui-accent")).toBe(false);
    expect(el.getAttribute("data-theme")).toBe("blue");
  });
});

describe("nový vzhled – uložená volba", () => {
  beforeEach(() => {
    const uloziste = atrapaUloziste();
    vi.stubGlobal("localStorage", uloziste);
    vi.stubGlobal("window", { localStorage: uloziste });
  });

  it("výchozí je nový vzhled – i bez uložených voleb", () => {
    expect(prectiNovyVzhled()).toBe(true);
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { uiScale: 1 } }));
    expect(prectiNovyVzhled()).toBe(true);
  });

  it("starý vzhled jen po výslovné volbě", () => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary" } }));
    expect(prectiNovyVzhled()).toBe(false);
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "novy" } }));
    expect(prectiNovyVzhled()).toBe(true);
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "cokoli" } }));
    expect(prectiNovyVzhled()).toBe(true);
  });

  it("dřívější „vypnuto“ se nebere jako volba starého vzhledu", () => {
    // Staré false neumí rozlišit „nikdy nezapnul“ od „zkusil a vypnul“.
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { novyVzhled: false } }));
    expect(prectiNovyVzhled()).toBe(true);
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { novyVzhled: true } }));
    expect(prectiNovyVzhled()).toBe(true);
  });

  it("výslovná volba má přednost před starším klíčem", () => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { novyVzhled: true, vzhled: "stary" } }));
    expect(prectiNovyVzhled()).toBe(false);
  });

  it("přepnutí zapisuje nový klíč i klíč pro starší verze aplikace", () => {
    expect(zapisVolbyVzhledu(false)).toEqual({ vzhled: "stary", novyVzhled: false });
    expect(zapisVolbyVzhledu(true)).toEqual({ vzhled: "novy", novyVzhled: true });
    expect(novyVzhledZVoleb(zapisVolbyVzhledu(false))).toBe(false);
    expect(volbaVzhledu({})).toBeUndefined();
  });

  it("poškozená data dají výchozí, tedy nový vzhled", () => {
    localStorage.setItem("jobsheet_ui_settings_v1", "{neplatne");
    expect(prectiNovyVzhled()).toBe(true);
  });

  it("Nastavení při ukládání volbu vzhledu neztratí", () => {
    const nastaveni = readFileSync(join(__dirname, "../pages/Settings.tsx"), "utf-8");
    expect(nastaveni).toContain("vzhled: volbaVzhledu(parsed?.app)");
    expect(nastaveni).toContain("vzhledOznamen: true");
    expect(nastaveni).toContain('zapisVolbyVzhledu(v === "novy")');
  });
});

describe("kalibr.css", () => {
  const css = readFileSync(join(__dirname, "../styles/kalibr.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("každé pravidlo platí jen pod data-ui=kalibr", () => {
    const bezAt = css.replace(/@font-face\s*\{[^}]*\}/g, "").replace(/@media[^{]*\{/g, "");
    const selektory = [...bezAt.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",")).map((s) => s.trim()).filter(Boolean);
    expect(selektory.length).toBeGreaterThan(20);
    for (const s of selektory) expect(s, s).toContain('[data-ui="kalibr"]');
  });

  it.each(["kalibr-zakazky.css", "kalibr-detail.css", "kalibr-kostra.css", "kalibr-stranky.css", "kalibr-kalendar.css"])("i %s platí jen pod data-ui=kalibr", (soubor) => {
    const dalsi = readFileSync(join(__dirname, "../styles", soubor), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
    const bezAt = dalsi.replace(/@(media|container)[^{]*\{/g, "");
    const selektory = [...bezAt.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",")).map((x) => x.trim()).filter(Boolean);
    expect(selektory.length).toBeGreaterThan(5);
    for (const x of selektory) expect(x, x).toContain('[data-ui="kalibr"]');
  });

  it("text na hlavním tlačítku a akcent mají kontrast aspoň 4,5 : 1", () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const kontrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const bloky = [...css.matchAll(/(html\[data-ui="kalibr"\][^{]*)\{([^}]*)\}/g)];
    let overeno = 0;
    for (const [, sel, telo] of bloky) {
      const brand = telo.match(/--brand:\s*(#[0-9a-f]{6})/i)?.[1];
      const on = telo.match(/--on-brand:\s*(#[0-9a-f]{6})/i)?.[1];
      if (brand && on) { expect(kontrast(brand, on), `${sel.trim()} hlavní tlačítko`).toBeGreaterThanOrEqual(4.5); overeno++; }
      const accent = telo.match(/--accent:\s*(#[0-9a-f]{6})/i)?.[1];
      if (accent) {
        const pozadi = sel.includes('[data-theme="dark"]') ? "#161b21" : "#ffffff";
        expect(kontrast(accent, pozadi), `${sel.trim()} akcent jako text`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(overeno).toBe(12);
  });

  it("řádky a karty zakázek se nevybírají na stránce Zákazníci, která má stejně pojmenované třídy", () => {
    const zakazky = readFileSync(join(__dirname, "../styles/kalibr-zakazky.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selektory = [...zakazky.replace(/@(media|container)[^{]*\{/g, "").matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1].split(",")).map((x) => x.trim());
    for (const s of selektory.filter((x) => /\.zk-radek(?![\w-])/.test(x))) expect(s, s).toContain(".zk-tabulka");
    for (const s of selektory.filter((x) => /\.zk-karta(?![\w-])/.test(x))) expect(s, s).toContain(":not(.zk-stranka .zk-karta)");
  });

  it("text na ploše v barvě akcentu má v novém vzhledu vlastní barvu ve světlém i tmavém motivu", () => {
    // Bez --accent-fg dědí bublina odeslané SMS tmavý text okolí a na tmavém akcentu není čitelná.
    const css = readFileSync(join(__dirname, "../styles/kalibr.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");
    const bloky = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /--accent-fg\s*:/.test(m[2]));
    expect(bloky.map((m) => m[1].trim())).toEqual(['html[data-ui="kalibr"]', 'html[data-ui="kalibr"][data-theme="dark"]']);
  });

  it("psaní zprávy má v SMS i v chatu týmu stejné třídy, podle kterých ho nový vzhled sjednocuje", () => {
    const cti = (c: string) => readFileSync(join(__dirname, c), "utf-8");
    const sms = cti("../components/SmsChat.tsx") + cti("../components/SmsRychleOdpovedi.tsx");
    const chat = cti("../components/chat/ChatPsani.tsx");
    for (const trida of ["zpr-pole", "zpr-nastroj", "zpr-odeslat"]) {
      expect(sms, trida).toContain(`className="${trida}"`);
      expect(chat, trida).toContain(`className="${trida}"`);
    }
  });
});

describe("volba vzhledu ve vlastním klíči", () => {
  const UI = "jobsheet_ui_settings_v1";
  const KLIC = "jobsheet_vzhled_v1";
  beforeEach(() => {
    const data = new Map<string, string>();
    const uloziste = {
      getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    vi.stubGlobal("localStorage", uloziste);
    vi.stubGlobal("window", { localStorage: uloziste, dispatchEvent: () => true });
    vi.stubGlobal("CustomEvent", class { constructor(public type: string) {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("původní vzhled drží, i když starší aplikace přepíše UI_SETTINGS bez `vzhled`", async () => {
    const m = await import("./novyVzhled");
    m.ulozVolbuVzhledu(false);
    localStorage.setItem(UI, JSON.stringify({ app: m.zapisVolbyVzhledu(false) }));
    expect(m.prectiNovyVzhled()).toBe(false);
    // Starší verze zná jen `novyVzhled` a zbytek `app` při uložení zahodí.
    localStorage.setItem(UI, JSON.stringify({ app: { novyVzhled: false } }));
    expect(m.prectiNovyVzhled()).toBe(false);
    // Ani úplně smazané volby vzhled nevrátí na výchozí.
    localStorage.removeItem(UI);
    expect(m.prectiNovyVzhled()).toBe(false);
    localStorage.setItem(UI, "{poškozeno");
    expect(m.prectiNovyVzhled()).toBe(false);
  });

  it("vlastní klíč má přednost a čte se holý i v uvozovkách", async () => {
    const m = await import("./novyVzhled");
    localStorage.setItem(UI, JSON.stringify({ app: { vzhled: "novy" } }));
    localStorage.setItem(KLIC, "stary");
    expect(m.volbaVzhledu({ vzhled: "novy" })).toBe("stary");
    localStorage.setItem(KLIC, '"novy"');
    expect(m.volbaVzhledu({ vzhled: "stary" })).toBe("novy");
    localStorage.setItem(KLIC, "nesmysl");
    expect(m.volbaVzhledu({ vzhled: "stary" })).toBe("stary");
  });

  it("dřívější volba se jednou přepíše do vlastního klíče; bez volby se nic nevymýšlí", async () => {
    const m = await import("./novyVzhled");
    expect(m.zajistiSamostatnouVolbuVzhledu()).toBe(false);
    localStorage.setItem(UI, JSON.stringify({ app: { novyVzhled: false } }));
    expect(m.zajistiSamostatnouVolbuVzhledu()).toBe(false);
    expect(localStorage.getItem(KLIC)).toBeNull();
    localStorage.setItem(UI, JSON.stringify({ app: { vzhled: "stary" } }));
    expect(m.zajistiSamostatnouVolbuVzhledu()).toBe(true);
    expect(localStorage.getItem(KLIC)).toBe("stary");
    expect(m.zajistiSamostatnouVolbuVzhledu()).toBe(false);
  });

  it("klíč se synchronizuje mezi zařízeními a Nastavení ho zapisuje", async () => {
    const { readFileSync } = await import("node:fs");
    const sync = readFileSync(new URL("../lib/personalPreferencesSync.ts", import.meta.url), "utf-8");
    expect(sync).toMatch(/SYNCED_KEYS = \[[^\]]*KLIC_VOLBY_VZHLEDU/s);
    const nastaveni = readFileSync(new URL("../pages/Settings.tsx", import.meta.url), "utf-8");
    expect(nastaveni).toContain("ulozVolbuVzhledu(v === \"novy\")");
    expect(nastaveni).toContain('label: "Původní"');
    expect(nastaveni).toContain('label: "Nový"');
  });
});
