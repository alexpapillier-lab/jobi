import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EDITOR_SKRIPT, FIT_SKRIPT, JOBIDOCS_INLINE_SKRIPTY, renderDocument } from "../../jobidocs/core/render";
import { DEFAULT_BRAND, DEFAULT_THEME, defaultTemplate } from "../../jobidocs/core/defaults";
import { sampleData } from "../../jobidocs/core/sample";
import { CSP_HLAVICKA_PRODUKCE, inlineSkripty, sestavCspServis } from "./cspServis";

const sha = (t: string) => `sha256-${createHash("sha256").update(t, "utf8").digest("base64")}`;

describe("CSP webové verze", () => {
  it("na Cloudflare Pages se vynucuje, ne jen hlásí", () => {
    expect(CSP_HLAVICKA_PRODUKCE).toBe("Content-Security-Policy");
    const vite = fs.readFileSync(path.resolve(__dirname, "../../vite.config.web.ts"), "utf8");
    expect(vite).toContain("`  ${CSP_HLAVICKA_PRODUKCE}: ${csp}`");
  });

  it("povolí jen Supabase projektu z buildu, včetně Realtime", () => {
    const csp = sestavCspServis({ supabaseUrl: "https://abcd.supabase.co/", hasheSkriptu: [] });
    expect(csp).toContain("connect-src 'self' https://abcd.supabase.co wss://abcd.supabase.co https://api.appjobi.com;");
    expect(csp).toContain("img-src 'self' data: blob: https:;");
    expect(csp).not.toContain("*.supabase.co");
  });

  it("nepouští inline ani eval skripty, pluginy, <base> ani cizí rámování", () => {
    const csp = sestavCspServis({ supabaseUrl: "https://abcd.supabase.co", hasheSkriptu: ["sha256-abc"] });
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src "));
    expect(scriptSrc).toBe("script-src 'self' 'sha256-abc'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("bez adresy Supabase spadne na *.supabase.co (ne na všechno)", () => {
    const csp = sestavCspServis({ supabaseUrl: undefined, hasheSkriptu: [] });
    expect(csp).toContain("https://*.supabase.co");
    expect(csp).not.toMatch(/connect-src[^;]* https:(;| )/);
  });

  it("najde inline skripty v index.html a vynechá ty se src", () => {
    const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf-8");
    const skripty = inlineSkripty(html);
    expect(skripty).toHaveLength(1);
    expect(skripty[0]).toContain("jobi-zachrana");
  });

  it("skripty dokladů mají stálý text (hash nezávisí na šabloně)", () => {
    const html = (fit: "onePage" | "auto", editor: boolean) => {
      const t = defaultTemplate("zakazkovy_list");
      return renderDocument({
        template: { ...t, page: { ...t.page, fit, fontSize: fit === "auto" ? 11 : 9 } },
        data: sampleData("zakazkovy_list"),
        brand: DEFAULT_BRAND,
        theme: DEFAULT_THEME,
        options: { mode: editor ? "editor" : "print" },
      });
    };
    const povolene = new Set(JOBIDOCS_INLINE_SKRIPTY.map(sha));
    for (const h of [html("onePage", false), html("auto", true)]) {
      for (const s of inlineSkripty(h)) expect(povolene.has(sha(s))).toBe(true);
    }
    expect(inlineSkripty(html("auto", true))).toEqual([FIT_SKRIPT, EDITOR_SKRIPT]);
  });

  it("doklad nemá inline obsluhu událostí (onerror=…), CSP by ji zablokovala", () => {
    const t = defaultTemplate("zakazkovy_list");
    const h = renderDocument({
      template: t,
      data: { ...sampleData("zakazkovy_list", "long") },
      brand: { ...DEFAULT_BRAND, logoUrl: "https://x/logo.png", stampUrl: "https://x/razitko.png" },
      theme: DEFAULT_THEME,
      options: { mode: "print" },
    });
    expect(h).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it("hodnoty ze šablony v třídách a stylech neprojdou mimo výčet (hodnoty ze šablony jsou vstup od uživatele)", () => {
    const zle = '"><img src=x onerror=alert(1)>';
    const t = defaultTemplate("zakazkovy_list");
    const h = renderDocument({
      template: {
        ...t,
        blocks: [
          { id: "a", type: "text", content: "x", align: zle as never },
          { id: "b", type: "signature", label: "x", align: zle as never },
          { id: "c", type: zle as never, content: "x" } as never,
          ...t.blocks,
        ],
      },
      data: sampleData("zakazkovy_list"),
      brand: DEFAULT_BRAND,
      theme: { ...DEFAULT_THEME, accent: "red}</style><script>alert(1)</script>", tableLines: zle as never, style: zle as never },
      options: { mode: "print" },
    });
    expect(h).not.toContain("onerror=alert");
    expect(h).not.toContain("<script>alert");
  });
});
