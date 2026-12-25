/**
 * Dva doklady tisknuté naráz (zakázkový a záruční list při téže změně stavu)
 * sdílejí jeden skrytý iframe. Druhý nesmí obsah prvního vyměnit, dokud je
 * otevřený jeho tiskový dialog.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("tisk z prohlížeče po jednom", () => {
  it("druhý doklad počká na zavření dialogu prvního", async () => {
    const vytisteno: string[] = [];
    let zavri: () => void = () => {};
    const okno = {
      focus() {},
      print() { vytisteno.push(iframe.srcdocText); },
      addEventListener(_u: string, f: () => void) { zavri = f; },
    };
    const nacteni: Array<() => void> = [];
    const iframe = {
      isConnected: false, srcdocText: "", style: {} as Record<string, string>, title: "",
      setAttribute() {}, remove() {},
      addEventListener(_u: string, f: () => void) { nacteni.push(f); },
      set srcdoc(v: string) { this.srcdocText = v; if (this.isConnected) setTimeout(() => nacteni.shift()?.(), 0); },
      contentWindow: okno,
      contentDocument: { title: "", images: [], querySelectorAll: () => [], querySelector: () => null, fonts: { ready: Promise.resolve() }, documentElement: { getAttribute: () => null, dataset: { fit: "done" } }, body: {} },
    };
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.stubGlobal("document", {
      title: "Jobi",
      createElement: () => iframe,
      body: { appendChild: () => { iframe.isConnected = true; setTimeout(() => nacteni.shift()?.(), 0); } },
    });
    const { printHtmlInBrowser } = await import("./webPrint");
    const prvni = printHtmlInBrowser("<p>zakázkový</p>");
    const druhy = printHtmlInBrowser("<p>záruční</p>");
    await prvni;
    await new Promise((r) => setTimeout(r, 60));
    expect(vytisteno).toEqual(["<p>zakázkový</p>"]);
    zavri();
    await druhy;
    expect(vytisteno).toEqual(["<p>zakázkový</p>", "<p>záruční</p>"]);
  });
});
