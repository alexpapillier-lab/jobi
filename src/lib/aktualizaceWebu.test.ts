import { describe, it, expect, vi, afterEach } from "vitest";
import { hlavniSkriptZIndexu, jeCasNaReload, jeOtevrenyDialog, novaVerzeJeKompletni } from "./aktualizaceWebu";

const stav = (o: Partial<Parameters<typeof jeCasNaReload>[0]>) => ({ skryta: false, klidMs: 0, dialog: false, neulozeno: 0, ...o });

describe("kdy se web smí sám obnovit", () => {
  it("schovaná záložka bez rozdělané práce hned", () => {
    expect(jeCasNaReload(stav({ skryta: true }))).toBe(true);
  });

  it("viditelná záložka až po klidu – uživatel by přišel o rozepsaný text", () => {
    expect(jeCasNaReload(stav({ klidMs: 30_000 }))).toBe(false);
    expect(jeCasNaReload(stav({ klidMs: 3 * 60_000 }))).toBe(true);
  });

  it("nikdy s neuloženými změnami, ani schovaná", () => {
    expect(jeCasNaReload(stav({ skryta: true, neulozeno: 1 }))).toBe(false);
    expect(jeCasNaReload(stav({ klidMs: 10 * 60_000, neulozeno: 2 }))).toBe(false);
  });

  it("nikdy nad otevřeným dialogem – k rozepsanému detailu se uživatel vrátí", () => {
    expect(jeCasNaReload(stav({ skryta: true, dialog: true }))).toBe(false);
    expect(jeCasNaReload(stav({ klidMs: 10 * 60_000, dialog: true }))).toBe(false);
  });
});

describe("je nová verze celá na serveru", () => {
  afterEach(() => vi.unstubAllGlobals());
  const index = '<html><head><script type="module" crossorigin src="/servis/static/index-ABC.js"></script></head></html>';
  const odpovedi = (skript: Response) => vi.fn(async (url: string) => (String(url).includes("static/") ? skript : new Response(index, { status: 200 })));

  it("najde hlavní skript v index.html", () => {
    expect(hlavniSkriptZIndexu(index)).toBe("/servis/static/index-ABC.js");
    expect(hlavniSkriptZIndexu("<html></html>")).toBeNull();
  });

  it("projde, když skript přijde jako JavaScript", async () => {
    vi.stubGlobal("fetch", odpovedi(new Response("export{}", { status: 200, headers: { "content-type": "application/javascript" } })));
    expect(await novaVerzeJeKompletni("/servis/")).toBe(true);
  });

  it("neprojde, když místo skriptu přijde HTML (soubor na serveru ještě není)", async () => {
    vi.stubGlobal("fetch", odpovedi(new Response("<!doctype html>", { status: 200, headers: { "content-type": "text/html" } })));
    expect(await novaVerzeJeKompletni("/servis/")).toBe(false);
  });

  it("neprojde bez sítě", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await novaVerzeJeKompletni("/servis/")).toBe(false);
  });
});

describe("rozdělaná práce na stránce", () => {
  const sOkny = (...ariaHidden: (string | null)[]) =>
    vi.stubGlobal("document", { querySelectorAll: () => ariaHidden.map((h) => ({ getAttribute: () => h })) });
  afterEach(() => vi.unstubAllGlobals());

  it("okna zavřená přes aria-hidden obnově nebrání", () => {
    sOkny("true", "true");
    expect(jeOtevrenyDialog()).toBe(false);
  });

  it("jediné otevřené okno stačí, aby se čekalo", () => {
    sOkny("true", "false");
    expect(jeOtevrenyDialog()).toBe(true);
    sOkny(null);
    expect(jeOtevrenyDialog()).toBe(true);
  });
});
