import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const signOut = vi.fn();
const odeber = vi.fn();
vi.mock("./supabaseClient", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }), signOut: (o: unknown) => signOut(o) } },
}));
vi.mock("./prepinaniUctu", () => ({ odeberZaparkovanyUcet: (id: string) => odeber(id) }));

import { odhlasitTotoZarizeni } from "./odhlaseni";

function zdrojaky(slozka: string): string[] {
  return readdirSync(slozka).flatMap((n) => {
    const cesta = join(slozka, n);
    if (statSync(cesta).isDirectory()) return zdrojaky(cesta);
    return /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n) ? [cesta] : [];
  });
}

describe("odhlášení", () => {
  beforeEach(() => { signOut.mockReset(); odeber.mockReset(); });

  it("odhlašuje jen toto zařízení a zahodí odloženou relaci téhož člověka", async () => {
    signOut.mockResolvedValue({ error: null });
    await odhlasitTotoZarizeni();
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(odeber).toHaveBeenCalledWith("u1");
  });

  it("když se odhlášení nepovede, odložené účty nechá být", async () => {
    signOut.mockResolvedValue({ error: new Error("offline") });
    await odhlasitTotoZarizeni();
    expect(odeber).not.toHaveBeenCalled();
  });

  it("nikde jinde se auth.signOut nevolá (bez rozsahu by odhlásil všechna zařízení)", () => {
    const jinde = zdrojaky("src").filter((s) => !s.endsWith(join("lib", "odhlaseni.ts")) && /auth\??\.signOut\(/.test(readFileSync(s, "utf-8")));
    expect(jinde).toEqual([]);
  });
});
