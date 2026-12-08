import { afterEach, describe, expect, it, vi } from "vitest";
import { tajnyKlic, verejnyKlic, vyberKlic, zeSlovniku } from "../../supabase/functions/_shared/klice";

/** Prostředí edge funkce jako slovník; hodnoty jsou smyšlené, ne skutečné klíče. */
const env = (h: Record<string, string>) => (n: string) => h[n];
const NOVE = {
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "sb_publishable_test" }),
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_test" }),
};
const STARE = { SUPABASE_ANON_KEY: "eyJ.anon.test", SUPABASE_SERVICE_ROLE_KEY: "eyJ.service.test" };

describe("výběr API klíče Supabase v edge funkcích", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("nové klíče mají přednost před starými", () => {
    const cti = env({ ...STARE, ...NOVE });
    expect(vyberKlic("verejny", cti)).toEqual({ klic: "sb_publishable_test", zdroj: "novy" });
    expect(vyberKlic("tajny", cti)).toEqual({ klic: "sb_secret_test", zdroj: "novy" });
  });

  it("bez nových klíčů sáhne po starých (přechodné období, starší CLI)", () => {
    const cti = env(STARE);
    expect(vyberKlic("verejny", cti)).toEqual({ klic: "eyJ.anon.test", zdroj: "legacy" });
    expect(vyberKlic("tajny", cti)).toEqual({ klic: "eyJ.service.test", zdroj: "legacy" });
  });

  it("veřejný a tajný klíč se nikdy nezamění", () => {
    expect(vyberKlic("tajny", env({ SUPABASE_PUBLISHABLE_KEYS: NOVE.SUPABASE_PUBLISHABLE_KEYS })).zdroj).toBe("chybi");
    expect(vyberKlic("verejny", env({ SUPABASE_SECRET_KEYS: NOVE.SUPABASE_SECRET_KEYS })).zdroj).toBe("chybi");
  });

  it("slovník bez „default“, prázdná hodnota nebo poškozený JSON = nový klíč chybí", () => {
    expect(zeSlovniku(JSON.stringify({ jiny: "sb_secret_x" }))).toBeUndefined();
    expect(zeSlovniku(JSON.stringify({ default: "  " }))).toBeUndefined();
    expect(zeSlovniku("{nejde")).toBeUndefined();
    expect(zeSlovniku(JSON.stringify(["sb_secret_x"]))).toBeUndefined();
    expect(zeSlovniku(undefined)).toBeUndefined();
    expect(vyberKlic("tajny", env({ ...STARE, SUPABASE_SECRET_KEYS: "{nejde" }))).toEqual({ klic: "eyJ.service.test", zdroj: "legacy" });
  });

  it("starý klíč ohlásí do logu jednou a bez hodnoty", () => {
    vi.stubGlobal("Deno", { env: { get: (n: string) => (STARE as Record<string, string>)[n] } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(tajnyKlic()).toBe("eyJ.service.test");
    expect(tajnyKlic()).toBe("eyJ.service.test");
    const tajne = warn.mock.calls.filter((c) => String(c[0]).includes("secret"));
    expect(tajne).toHaveLength(1);
    expect(String(tajne[0][0])).toMatch(/^\[klice\] legacy/);
    expect(String(tajne[0][0])).not.toContain("eyJ");
  });

  it("s novými klíči do logu nepíše nic", () => {
    vi.stubGlobal("Deno", { env: { get: (n: string) => (NOVE as Record<string, string>)[n] } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(verejnyKlic()).toBe("sb_publishable_test");
    expect(tajnyKlic()).toBe("sb_secret_test");
    expect(warn).not.toHaveBeenCalled();
  });
});
