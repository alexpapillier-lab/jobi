import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const inFn = vi.fn();
vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ in: (...a: unknown[]) => inFn(...a) }) }),
  },
}));

import { nactiPrezdivkyClenu, nactiProfilyClenu } from "./profilyClenu";

describe("nactiProfilyClenu", () => {
  beforeEach(() => {
    rpc.mockReset();
    inFn.mockReset();
    inFn.mockResolvedValue({ data: [] });
  });

  it("bere jména kolegů z funkce clenove_servisu, ne z tabulky profiles", async () => {
    rpc.mockResolvedValue({
      data: [
        { user_id: "a", nickname: "Terka", avatar_url: null },
        { user_id: "b", nickname: "Ivan", avatar_url: "https://x/i.png" },
        { user_id: "c", nickname: "Šéf", avatar_url: null },
      ],
    });
    const out = await nactiProfilyClenu("srv", ["a", "b"]);
    expect(rpc).toHaveBeenCalledWith("clenove_servisu", { p_service_id: "srv" });
    expect(out).toEqual({ a: { nickname: "Terka", avatarUrl: null }, b: { nickname: "Ivan", avatarUrl: "https://x/i.png" } });
    expect(inFn).not.toHaveBeenCalled();
  });

  it("kdo v seznamu členů chybí, zkusí se profil přímo", async () => {
    rpc.mockResolvedValue({ data: [{ user_id: "a", nickname: "Terka", avatar_url: null }] });
    inFn.mockResolvedValue({ data: [{ id: "z", nickname: "Bývalý", avatar_url: null }] });
    const out = await nactiPrezdivkyClenu("srv", ["a", "z"]);
    expect(out).toEqual({ a: "Terka", z: "Bývalý" });
    expect(inFn).toHaveBeenCalledWith("id", ["z"]);
  });

  it("při chybě funkce se vrátí k profilům a prázdný seznam nic nevolá", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "x" } });
    inFn.mockResolvedValue({ data: [{ id: "a", nickname: "Terka", avatar_url: null }] });
    expect(await nactiPrezdivkyClenu("srv", ["a"])).toEqual({ a: "Terka" });
    rpc.mockClear();
    expect(await nactiPrezdivkyClenu("srv", [])).toEqual({});
    expect(rpc).not.toHaveBeenCalled();
  });
});
