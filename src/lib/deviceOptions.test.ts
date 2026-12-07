import { beforeEach, describe, expect, it, vi } from "vitest";
import { presunMistniMoznosti, setDeviceOptions, sjednotMoznosti } from "./deviceOptions";

const data = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  clear: () => data.clear(),
};

describe("seznamy při příjmu v nastavení servisu", () => {
  beforeEach(() => localStorage.clear());

  it("sjednotí bez duplicit a zachová pořadí", () => {
    expect(sjednotMoznosti({ deviceConditions: ["Oděrky", "Prasklé"] }, { deviceConditions: ["oděrky", " Vlhkost "], deviceAccessories: ["Kabel"] }))
      .toEqual({ deviceConditions: ["Oděrky", "Prasklé", "Vlhkost"], deviceAccessories: ["Kabel"] });
  });

  it("místní položky přenese do servisu jednou a nic neztratí", async () => {
    setDeviceOptions({ deviceConditions: ["Jen tady"], deviceAccessories: ["Pouzdro"] });
    const uloz = vi.fn(async () => ({}));
    const r = await presunMistniMoznosti("s1", { deviceOptions: { deviceConditions: ["Ze servisu"], deviceAccessories: ["Pouzdro"] } }, uloz);
    expect(r).toEqual({ deviceConditions: ["Ze servisu", "Jen tady"], deviceAccessories: ["Pouzdro"] });
    expect(uloz).toHaveBeenCalledWith({ deviceOptions: r });
    // Podruhé už je zdrojem pravdy servis (smazání v Nastavení platí).
    const r2 = await presunMistniMoznosti("s1", { deviceOptions: { deviceConditions: ["Ze servisu"] } }, uloz);
    expect(r2.deviceConditions).toEqual(["Ze servisu"]);
    expect(uloz).toHaveBeenCalledTimes(1);
  });

  it("bez nových položek nic neukládá, při chybě to zkusí příště", async () => {
    const uloz = vi.fn(async () => ({}));
    await presunMistniMoznosti("s2", {}, uloz);
    expect(uloz).not.toHaveBeenCalled();
    setDeviceOptions({ deviceConditions: ["A"] });
    const chyba = vi.fn(async () => ({ error: "bez práva" }));
    const r = await presunMistniMoznosti("s3", {}, chyba);
    expect(r.deviceConditions).toEqual(["A"]);
    await presunMistniMoznosti("s3", {}, chyba);
    expect(chyba).toHaveBeenCalledTimes(2);
  });
});
