import { beforeEach, describe, expect, it, vi } from "vitest";

/** Pravidelné předávání šablon do JobiDocs: celý config jen po změně. */
let radek: Record<string, unknown> | null = null;
let chyba: unknown = null;
const dotazy: string[] = [];

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: () => ({
      select: (sloupce: string) => ({
        eq: () => ({
          maybeSingle: async () => {
            dotazy.push(sloupce);
            return chyba ? { data: null, error: chyba } : { data: radek, error: null };
          },
        }),
      }),
    }),
  },
}));
vi.mock("./errorLog", () => ({ logError: async () => {} }));

const { ctenarConfiguDokumentu } = await import("./documentSettings");
const celych = () => dotazy.filter((s) => s.includes("config")).length;

beforeEach(() => {
  radek = { version: 1, updated_at: "2026-12-24T00:00:00Z", config: { v2: "A" } };
  chyba = null;
  dotazy.length = 0;
});

describe("ctenarConfiguDokumentu", () => {
  it("celý config stáhne jednou, dál jen ověřuje verzi", async () => {
    const cti = ctenarConfiguDokumentu();
    for (let i = 0; i < 5; i++) expect(await cti("s1")).toEqual({ v2: "A" });
    expect(celych()).toBe(1);
  });

  it("po změně verze i po znovuzaložení řádku načte znovu", async () => {
    const cti = ctenarConfiguDokumentu();
    await cti("s1");
    radek = { version: 2, updated_at: "2026-12-24T00:01:00Z", config: { v2: "B" } };
    expect(await cti("s1")).toEqual({ v2: "B" });
    radek = { version: 2, updated_at: "2026-12-24T00:02:00Z", config: { v2: "C" } };
    expect(await cti("s1")).toEqual({ v2: "C" });
  });

  it("při výpadku drží poslední config, ale nikdy ne cizího servisu", async () => {
    const cti = ctenarConfiguDokumentu();
    await cti("s1");
    chyba = { message: "Failed to fetch" };
    expect(await cti("s1")).toEqual({ v2: "A" });
    expect(await cti("s2")).toBeNull();
  });

  it("smazané nastavení se projeví hned", async () => {
    const cti = ctenarConfiguDokumentu();
    await cti("s1");
    radek = null;
    expect(await cti("s1")).toBeNull();
  });

  it("bez servisu se neptá", async () => {
    expect(await ctenarConfiguDokumentu()(null)).toBeNull();
    expect(dotazy).toHaveLength(0);
  });
});
