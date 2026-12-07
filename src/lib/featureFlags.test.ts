import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null }));

import { jeDostupne, nactiFlagy, vyhodnotFlag, zapomenFlagy, type DefiniceFlagu, type KontextServisu } from "./featureFlags";

const f = (klic: string, stav: DefiniceFlagu["stav"], x: Partial<DefiniceFlagu> = {}): [string, DefiniceFlagu] => [klic, { klic, stav, zavislosti: [], vyzadujeModul: null, vybrane: [], ...x }];
const servis = (serviceId: string, skupina: KontextServisu["skupina"] = null, naroky: string[] = []): KontextServisu => ({ serviceId, skupina, naroky: new Set(naroky) });

describe("vyhodnocení feature flagu", () => {
  const flagy = new Map([
    f("vypnuty", "vypnuto"),
    f("interni", "interni"),
    f("beta", "beta"),
    f("vybrane", "vybrane", { vybrane: ["s-vybrany"] }),
    f("vsem", "vsichni"),
    f("sms_v2", "vsichni", { vyzadujeModul: "sms" }),
    f("navazny", "vsichni", { zavislosti: ["beta"] }),
    f("cyklus_a", "vsichni", { zavislosti: ["cyklus_b"] }),
    f("cyklus_b", "vsichni", { zavislosti: ["cyklus_a"] }),
    f("chybi_zavislost", "vsichni", { zavislosti: ["neexistuje"] }),
  ]);

  it("vypnutý a neznámý flag je vypnutý pro všechny", () => {
    expect(vyhodnotFlag("vypnuty", flagy, servis("a", "interni"))).toBe(false);
    expect(vyhodnotFlag("neznamy", flagy, servis("a", "interni"))).toBe(false);
  });

  it("rozsah: interní ⊂ beta, vybrané = interní + vybrané servisy, všichni", () => {
    expect(vyhodnotFlag("interni", flagy, servis("a", "interni"))).toBe(true);
    expect(vyhodnotFlag("interni", flagy, servis("a", "beta"))).toBe(false);
    expect(vyhodnotFlag("beta", flagy, servis("a", "beta"))).toBe(true);
    expect(vyhodnotFlag("beta", flagy, servis("a", "interni"))).toBe(true);
    expect(vyhodnotFlag("beta", flagy, servis("a"))).toBe(false);
    expect(vyhodnotFlag("vybrane", flagy, servis("s-vybrany"))).toBe(true);
    expect(vyhodnotFlag("vybrane", flagy, servis("jiny", "beta"))).toBe(false);
    expect(vyhodnotFlag("vsem", flagy, servis("kdokoli"))).toBe(true);
  });

  it("placený modul: flag bez nároku nic nezpřístupní", () => {
    expect(vyhodnotFlag("sms_v2", flagy, servis("a"))).toBe(false);
    expect(vyhodnotFlag("sms_v2", flagy, servis("a", null, ["sms"]))).toBe(true);
  });

  it("závislosti: vypnutá, neexistující nebo cyklická = vypnuto", () => {
    expect(vyhodnotFlag("navazny", flagy, servis("a"))).toBe(false);
    expect(vyhodnotFlag("navazny", flagy, servis("a", "beta"))).toBe(true);
    expect(vyhodnotFlag("cyklus_a", flagy, servis("a", "interni"))).toBe(false);
    expect(vyhodnotFlag("chybi_zavislost", flagy, servis("a", "interni"))).toBe(false);
  });

  it("efektivní dostupnost = flag AND nárok", () => {
    const zapnute = new Set(["novy_kalendar"]);
    expect(jeDostupne("novy_kalendar", zapnute)).toBe(true);
    expect(jeDostupne("novy_kalendar", zapnute, "calendar", new Set())).toBe(false);
    expect(jeDostupne("novy_kalendar", zapnute, "calendar", new Set(["calendar"]))).toBe(true);
    expect(jeDostupne("jiny", zapnute)).toBe(false);
  });
});

describe("čtení flagů ze serveru", () => {
  beforeEach(() => zapomenFlagy());

  it("vrací klíče a drží je v mezipaměti", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: ["a", "b", 3], error: null });
    expect([...(await nactiFlagy("s1", rpc))]).toEqual(["a", "b"]);
    await nactiFlagy("s1", rpc);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("feature_flagy_servisu", { p_service_id: "s1" });
  });

  it("chyba, výjimka nebo chybějící servis = nic zapnuté (fail closed)", async () => {
    expect((await nactiFlagy("s2", vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202" } }))).size).toBe(0);
    expect((await nactiFlagy("s3", vi.fn().mockRejectedValue(new Error("síť")))).size).toBe(0);
    expect((await nactiFlagy("")).size).toBe(0);
    expect((await nactiFlagy("s4")).size).toBe(0); // bez klienta Supabase
  });
});
