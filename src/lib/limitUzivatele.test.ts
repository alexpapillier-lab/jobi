/**
 * Frekvenční limity edge funkcí na uživatele (document-pdf).
 * Testuje se odsud, protože edge funkce běží v Denu a vlastní testy nemá.
 * Samotné počítání v databázi ověřuje supabase/tests/limity_uzivatelu.sql.
 */
import { describe, it, expect, vi } from "vitest";
import { zapocitejLimity, LIMITY_PDF, LIMITY_ZALOZENI_SERVISU } from "../../supabase/functions/_shared/limitUzivatele";

vi.mock("./supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: "t", expires_at: Date.now() / 1000 + 3600 } } }),
      refreshSession: async () => ({ data: { session: null } }),
    },
  },
  supabaseUrl: "https://example.supabase.co",
  supabaseAnonKey: "anon",
  supabaseFetch: vi.fn(),
}));
vi.mock("./webPrint", () => ({ buildDocumentHtmlForWeb: vi.fn() }));

/** Falešná DB: povolí `zbyva` volání pro každé okno, pak vrací false. */
function falesnaDb(zbyva: Record<number, number>, chyba = false) {
  const volani: Array<{ p_okno_s: number; p_max: number; p_akce: string }> = [];
  return {
    volani,
    rpc: async (nazev: string, args: { p_okno_s: number; p_max: number; p_akce: string }) => {
      expect(nazev).toBe("limit_zapocitej");
      volani.push(args);
      if (chyba) return { data: null, error: { message: "spadlo" } };
      const z = zbyva[args.p_okno_s] ?? 0;
      zbyva[args.p_okno_s] = z - 1;
      return { data: z > 0, error: null };
    },
  };
}

describe("limity PDF", () => {
  it("30 za minutu a 400 za den", () => {
    expect(LIMITY_PDF.map((o) => [o.okno_s, o.max])).toEqual([[60, 30], [86400, 400]]);
  });

  it("v limitu projde a započítá obě okna", async () => {
    const db = falesnaDb({ 60: 30, 86400: 400 });
    expect(await zapocitejLimity(db, "u1", "document-pdf", LIMITY_PDF)).toEqual({ ok: true });
    expect(db.volani.map((v) => v.p_okno_s)).toEqual([86400, 60]);
  });

  it("vyčerpaný minutový limit vrátí 429 s českou hláškou a Retry-After minuty", async () => {
    const db = falesnaDb({ 60: 0, 86400: 400 });
    const v = await zapocitejLimity(db, "u1", "document-pdf", LIMITY_PDF);
    expect(v).toMatchObject({ ok: false, status: 429, retryAfter: 60 });
    expect(!v.ok && v.error).toContain("30 za minutu");
  });

  it("vyčerpaný denní limit nespotřebuje minutový", async () => {
    const db = falesnaDb({ 60: 30, 86400: 0 });
    const v = await zapocitejLimity(db, "u1", "document-pdf", LIMITY_PDF);
    expect(v).toMatchObject({ ok: false, status: 429 });
    expect(!v.ok && v.error).toContain("400 za den");
    expect(db.volani).toHaveLength(1);
  });

  it("chyba databáze nepustí dál (503), ne že by limit tiše vypadl", async () => {
    const db = falesnaDb({}, true);
    expect(await zapocitejLimity(db, "u1", "document-pdf", LIMITY_PDF)).toMatchObject({ ok: false, status: 503 });
  });
});

describe("frekvence zakládání servisů", () => {
  it("nejvýš jeden servis za 10 minut", () => {
    expect(LIMITY_ZALOZENI_SERVISU.map((o) => [o.okno_s, o.max])).toEqual([[600, 1]]);
  });

  it("druhý servis do 10 minut dostane 429 s českou hláškou", async () => {
    const db = falesnaDb({ 600: 1 });
    expect(await zapocitejLimity(db, "u1", "service-create", LIMITY_ZALOZENI_SERVISU)).toEqual({ ok: true });
    const v = await zapocitejLimity(db, "u1", "service-create", LIMITY_ZALOZENI_SERVISU);
    expect(v).toMatchObject({ ok: false, status: 429, retryAfter: 600 });
    expect(!v.ok && v.error).toContain("10 minut");
    expect(db.volani.every((x) => x.p_akce === "service-create")).toBe(true);
  });
});

describe("aplikace při 429 z document-pdf", () => {
  it("vrátí hlášku serveru jako důvod – tiskDokumentu pak otevře tiskový dialog", async () => {
    const { supabaseFetch } = await import("./supabaseClient");
    const hlaska = LIMITY_PDF[0].hlaska;
    vi.mocked(supabaseFetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: hlaska }), { status: 429, headers: { "Content-Type": "application/json" } }),
    );
    const { vytvorPdfNaServeru } = await import("./pdfServer");
    expect(await vytvorPdfNaServeru("s1", "<html></html>", "x.pdf")).toEqual({ ok: false, duvod: hlaska });
  });
});
