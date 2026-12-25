import { beforeEach, describe, expect, it, vi } from "vitest";
import { presunMistniMoznosti, setDeviceOptions, sjednotMoznosti } from "./deviceOptions";
import { getHandoffOptions, prevezmiZpusobyServisu, setHandoffOptions } from "./handoffOptions";

const data = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
  clear: () => data.clear(),
  key: (i: number) => [...data.keys()][i] ?? null,
  get length() { return data.size; },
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
    localStorage.clear();
    setDeviceOptions({ deviceConditions: ["A"] });
    const chyba = vi.fn(async () => ({ error: "bez práva" }));
    const r = await presunMistniMoznosti("s3", {}, chyba);
    expect(r.deviceConditions).toEqual(["A"]);
    await presunMistniMoznosti("s3", {}, chyba);
    expect(chyba).toHaveBeenCalledTimes(2);
  });

  it("seznam jednoho servisu se nepřenese do druhého na stejném počítači", async () => {
    const uloz = vi.fn(async () => ({}));
    setDeviceOptions(await presunMistniMoznosti("a", { deviceOptions: { deviceConditions: ["Servisu A"] } }, uloz));
    expect((await presunMistniMoznosti("b", {}, uloz)).deviceConditions).toEqual([]);
    expect(uloz).not.toHaveBeenCalled();
  });

  it("ani když předchozí verze vlastníka kopie ještě neukládala", async () => {
    const uloz = vi.fn(async () => ({}));
    localStorage.setItem("jobsheet_device_options_presunuto_a", "1");
    setDeviceOptions({ deviceConditions: ["Servisu A"] });
    expect((await presunMistniMoznosti("b", {}, uloz)).deviceConditions).toEqual([]);
    expect(uloz).not.toHaveBeenCalled();
  });
});

describe("způsoby převzetí a předání", () => {
  beforeEach(() => localStorage.clear());

  it("příjem dostane způsoby z nastavení servisu, i když Nastavení nikdo neotevřel", () => {
    prevezmiZpusobyServisu("a", { handoffOptions: { receiveMethods: ["Kurýr"], returnMethods: ["Box"] } });
    expect(getHandoffOptions()).toEqual({ receiveMethods: ["Kurýr"], returnMethods: ["Box"] });
  });

  it("servis bez vlastních způsobů nedostane ty z předchozího", () => {
    prevezmiZpusobyServisu("a", { handoffOptions: { receiveMethods: ["Kurýr"], returnMethods: ["Box"] } });
    expect(prevezmiZpusobyServisu("b", {})).toEqual({ receiveMethods: ["Osobně", "Poštou"], returnMethods: ["Osobně", "Poštou"] });
  });

  it("způsoby uložené jen v počítači zůstanou", () => {
    setHandoffOptions({ receiveMethods: ["Jen tady"] });
    expect(prevezmiZpusobyServisu("a", {}).receiveMethods).toEqual(["Jen tady"]);
  });
});
