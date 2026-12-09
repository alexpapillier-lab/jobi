/**
 * Upozornění servisu na rozhodnutí zákazníka v portálu: šablona e-mailu
 * (cizí text od zákazníka), nastavení, výběr událostí z realtime a pojistky
 * nad edge funkcí portal-ticket.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("./supabaseClient", () => ({ supabase: null }));

const {
  mailUpozorneniHtml,
  normalizujPortalUpozorneni,
  platnaAdresa,
  predmetUpozorneni,
  prijemceUpozorneni,
  KLIC_PORTAL_UPOZORNENI,
} = await import("../../supabase/functions/_shared/portalUpozorneni");
const { udalostZRadku, textProUpozorneni, typBubliny } = await import("./portalUpozorneni");

const INDEX = readFileSync(join(__dirname, "..", "..", "supabase", "functions", "portal-ticket", "index.ts"), "utf8");

describe("nastavení upozornění", () => {
  it("výchozí je e-mail vypnutý", () => {
    expect(normalizujPortalUpozorneni(undefined)).toEqual({ email: false, adresa: null });
    expect(normalizujPortalUpozorneni({ email: "ano" })).toEqual({ email: false, adresa: null });
  });
  it("adresa je jedna platná, jinak se zahodí", () => {
    expect(platnaAdresa(" servis@novak.cz ")).toBe("servis@novak.cz");
    expect(platnaAdresa("a@b.cz, c@d.cz")).toBeNull();
    expect(platnaAdresa("a@b.cz\nBcc: x@y.cz")).toBeNull();
    expect(platnaAdresa("bez zavináče")).toBeNull();
  });
  it("příjemce: vypnuto = nikdo; prázdná adresa = kontakt servisu", () => {
    const c = (v: unknown) => ({ [KLIC_PORTAL_UPOZORNENI]: v });
    expect(prijemceUpozorneni(c({ email: false, adresa: "x@y.cz" }), "kontakt@servis.cz")).toBeNull();
    expect(prijemceUpozorneni(c({ email: true, adresa: null }), "kontakt@servis.cz")).toBe("kontakt@servis.cz");
    expect(prijemceUpozorneni(c({ email: true, adresa: "dilna@servis.cz" }), "kontakt@servis.cz")).toBe("dilna@servis.cz");
    expect(prijemceUpozorneni(c({ email: true }), null)).toBeNull();
    expect(prijemceUpozorneni({}, "kontakt@servis.cz")).toBeNull();
  });
});

describe("e-mail servisu", () => {
  const zaklad = { udalost: "quote_approved" as const, kod: "Z-0042", zarizeni: "iPhone 13", castka: 3500, poznamka: null };

  it("předmět: pevný text a kód, bez nových řádků", () => {
    expect(predmetUpozorneni(zaklad)).toBe("Zákazník schválil nabídku – zakázka Z-0042");
    expect(predmetUpozorneni({ ...zaklad, kod: "Z-1\r\nBcc: x@y.cz" })).not.toMatch(/[\r\n]/);
  });

  it("poznámka zákazníka je escapovaná", () => {
    const html = mailUpozorneniHtml({ ...zaklad, poznamka: '<img src=x onerror="alert(1)">' });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("u podpisu se částka neuvádí", () => {
    expect(mailUpozorneniHtml({ ...zaklad, udalost: "signed" })).not.toContain("Nabídka");
    expect(mailUpozorneniHtml(zaklad)).toMatch(/3\s?500 Kč/);
  });
});

describe("upozornění v aplikaci", () => {
  const radek = { id: "e1", ticket_id: "t1", service_id: "s1", type: "quote_rejected", meta: { ip: "1.2.3.4" } };

  it("bere jen rozhodnutí a podpis z otevřeného servisu", () => {
    expect(udalostZRadku(radek, "s1")).toEqual({ eventId: "e1", ticketId: "t1", udalost: "quote_rejected" });
    expect(udalostZRadku(radek, "s2")).toBeNull();
    for (const type of ["opened", "link_sent", "quote_sent", "link_revoked", "pickup_confirmed"]) {
      expect(udalostZRadku({ ...radek, type }, "s1")).toBeNull();
    }
    expect(udalostZRadku(null, "s1")).toBeNull();
  });

  it("text a typ bubliny", () => {
    expect(textProUpozorneni({ udalost: "signed" }, "Z-7")).toBe("Zákazník podepsal převzetí – zakázka Z-7");
    expect(textProUpozorneni({ udalost: "quote_approved" }, null)).toBe("Zákazník schválil nabídku");
    expect(typBubliny("quote_rejected")).toBe("info");
    expect(typBubliny("quote_approved")).toBe("success");
  });
});

describe("pojistky v portal-ticket", () => {
  it("e-mail jde po rozhodnutí i po podpisu", () => {
    expect(INDEX).toMatch(/insertEvent\(svc, ticket, action === "approve" \? "quote_approved" : "quote_rejected", metaRozhodnuti\);\s*await upozornitServis\(/);
    expect(INDEX).toMatch(/await zapisSouhlasyPodpisu\([^)]*\);\s*await upozornitServis\(svc, ticket, "signed", null\);/);
  });
  it("e-mail jde přes pojistky odesílání a chyba se nevrací zákazníkovi", () => {
    const telo = INDEX.slice(INDEX.indexOf("async function upozornitServis"), INDEX.indexOf("async function zapisSouhlasyPodpisu"));
    expect(telo).toContain('druh: "portal_upozorneni"');
    expect(telo).toContain("resendFetch(");
    expect(telo).not.toMatch(/fetch\("https:\/\/api\.resend/);
    expect(telo).toMatch(/catch \(e\)/);
  });
});
