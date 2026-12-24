import { describe, expect, it, vi } from "vitest";
import { popisPoruseniCsp, zapniHlaseniCsp } from "./cspHlaseni";

const p = (blockedURI: string, effectiveDirective = "connect-src", sourceFile = "") =>
  ({ blockedURI, effectiveDirective, sourceFile, disposition: "report" }) as SecurityPolicyViolationEvent;

describe("hlášení porušení CSP", () => {
  it("zapíše direktivu a doménu, nikdy cestu ani podepsaný odkaz", () => {
    expect(popisPoruseniCsp(p("https://x.example.com/fotka.jpg?token=tajne", "img-src"))).toBe("img-src ← https://x.example.com");
  });
  it("inline, eval, data: a neplatná adresa", () => {
    expect(popisPoruseniCsp(p("inline", "script-src-elem"))).toBe("script-src-elem ← inline");
    expect(popisPoruseniCsp(p("data:image/png;base64,AAAA", "media-src"))).toBe("media-src ← data:");
    expect(popisPoruseniCsp(p("https://", "img-src"))).toBe("img-src ← neplatná adresa");
  });
  it("rozšíření prohlížeče se vynechají", () => {
    expect(popisPoruseniCsp(p("chrome-extension://abc/a.js"))).toBeNull();
    expect(popisPoruseniCsp(p("chrome-extension"))).toBeNull();
    expect(popisPoruseniCsp(p("inline", "script-src", "moz-extension://abc/a.js"))).toBeNull();
  });
  it("stejné porušení jen jednou, různých nejvýš 20", () => {
    let posluchac: ((e: SecurityPolicyViolationEvent) => void) | undefined;
    const zapis = vi.fn();
    zapniHlaseniCsp({ addEventListener: ((_: string, f: typeof posluchac) => { posluchac = f; }) as Document["addEventListener"] }, zapis);
    posluchac!(p("https://a.cz/1"));
    posluchac!(p("https://a.cz/2"));
    expect(zapis).toHaveBeenCalledTimes(1);
    expect(zapis).toHaveBeenCalledWith("connect-src ← https://a.cz", false);
    for (let i = 0; i < 50; i++) posluchac!(p(`https://a${i}.cz/`));
    expect(zapis).toHaveBeenCalledTimes(20);
  });
});
