/**
 * Dvě okna (nebo dva lidé) nad stejným nastavením: jedno druhému nesmí vrátit
 * starý stav a doklad nesmí dostat firemní údaje jiného servisu.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let config: Record<string, unknown> = {};
let zapisy = 0;
let cteniSelze = false;
const kanaly: string[] = [];
const odhlasene: string[] = [];
const stavy: Array<(s: string) => void> = [];

vi.mock("./supabaseClient", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => (cteniSelze ? { data: null, error: { message: "výpadek" } } : { data: { config: structuredClone(config) }, error: null }) }) }) }),
    rpc: async (_fn: string, a: { p_patch: { config: Record<string, unknown> } }) => {
      await new Promise((r) => setTimeout(r, 2));
      zapisy += 1;
      config = { ...config, ...structuredClone(a.p_patch.config) };
      return { error: null };
    },
    channel: (jmeno: string) => {
      kanaly.push(jmeno);
      const k = { jmeno, on: () => k, subscribe: (cb: (s: string) => void) => { stavy.push(cb); return k; } };
      return k;
    },
    removeChannel: async (k: { jmeno: string }) => { odhlasene.push(k.jmeno); },
  },
}));

const pamet = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => pamet.get(k) ?? null,
  setItem: (k: string, v: string) => { pamet.set(k, v); },
  removeItem: (k: string) => { pamet.delete(k); },
  key: (i: number) => [...pamet.keys()][i] ?? null,
  get length() { return pamet.size; },
});

const { nactiServiceConfig, subscribeServiceConfig, ulozZmenuCasti } = await import("./serviceSettingsSync");
const { nastavServisOkna, safeLoadCompanyData, ulozKopiiFirmy } = await import("./companyData");
const { clearOnServiceChange } = await import("./storageInvalidation");

beforeEach(() => { config = {}; zapisy = 0; cteniSelze = false; pamet.clear(); nastavServisOkna(null); });

describe("uložení jen změněných polí", () => {
  const rano = { od: "9:00", do: "17:00", zapnuto: false };

  it("změna od kolegy zůstane", async () => {
    config = { rezervace: { ...rano, od: "8:00" }, chat: true };
    const r = await ulozZmenuCasti("s", "rezervace", rano, { ...rano, zapnuto: true });
    expect(r.hodnota).toEqual({ od: "8:00", do: "17:00", zapnuto: true });
    expect(config).toEqual({ rezervace: { od: "8:00", do: "17:00", zapnuto: true }, chat: true });
  });

  it("beze změny se nezapisuje", async () => {
    expect(await ulozZmenuCasti("s", "rezervace", rano, { ...rano })).toEqual({});
    expect(zapisy).toBe(0);
  });

  it("dvě rychlé změny po sobě platí obě", async () => {
    config = { rezervace: rano };
    await Promise.all([
      ulozZmenuCasti("s", "rezervace", rano, { ...rano, od: "7:00" }),
      ulozZmenuCasti("s", "rezervace", rano, { ...rano, do: "19:00" }),
    ]);
    expect(config.rezervace).toEqual({ od: "7:00", do: "19:00", zapnuto: false });
  });

  it("když nejde načíst aktuální stav, nezapíše nic", async () => {
    cteniSelze = true;
    expect((await ulozZmenuCasti("s", "rezervace", rano, { ...rano, zapnuto: true })).error).toBeTruthy();
    expect(zapisy).toBe(0);
  });

  it("servis bez téhle části dostane celou", async () => {
    await ulozZmenuCasti("s", "rezervace", rano, { ...rano, zapnuto: true });
    expect(config.rezervace).toEqual({ ...rano, zapnuto: true });
  });
});

it("dvě místa odebírající stejné nastavení mají každé svůj kanál", () => {
  const pryc = subscribeServiceConfig("s", () => {});
  subscribeServiceConfig("s", () => {});
  expect(new Set(kanaly).size).toBe(2);
  pryc();
  expect(odhlasene).toEqual([kanaly[0]]);
});

describe("nastavení po výpadku spojení", () => {
  const chvili = () => new Promise((r) => setTimeout(r, 5));
  async function otevri(servis: string) {
    const zmeny: unknown[] = [];
    const pryc = subscribeServiceConfig(servis, (c) => zmeny.push(c));
    const stav = stavy[stavy.length - 1];
    await nactiServiceConfig(servis);
    stav("SUBSCRIBED");
    await chvili();
    return { zmeny, stav, pryc };
  }

  it("změna od kolegy během výpadku se dočte", async () => {
    config = { chat: false };
    const o = await otevri("v1");
    expect(o.zmeny).toEqual([]);
    config = { chat: true };
    o.stav("SUBSCRIBED");
    await chvili();
    expect(o.zmeny).toEqual([{ chat: true }]);
    o.pryc();
  });

  it("beze změny se rozepsaný formulář nepřepíše", async () => {
    config = { chat: false };
    const o = await otevri("v2");
    o.stav("SUBSCRIBED");
    await chvili();
    expect(o.zmeny).toEqual([]);
    o.pryc();
  });
});

describe("firemní údaje podle okna", () => {
  it("jiné okno s jiným servisem nezmění údaje na dokladech", () => {
    ulozKopiiFirmy("servis-a", { name: "Servis A" });
    nastavServisOkna("servis-a");
    // Druhé okno otevře servis B a přepíše společnou kopii.
    ulozKopiiFirmy("servis-b", { name: "Servis B" });
    expect(safeLoadCompanyData().name).toBe("Servis A");
    nastavServisOkna("servis-b");
    expect(safeLoadCompanyData().name).toBe("Servis B");
  });

  it("bez vlastní kopie radši prázdno než cizí firma", () => {
    ulozKopiiFirmy("servis-b", { name: "Servis B" });
    nastavServisOkna("servis-a");
    expect(safeLoadCompanyData().name).toBe("");
  });

  it("přepnutí servisu neuloží cizí údaje pod předchozí servis", () => {
    ulozKopiiFirmy("servis-a", { name: "Servis A" });
    ulozKopiiFirmy("servis-b", { name: "Servis B" });
    clearOnServiceChange("servis-a", "servis-c");
    nastavServisOkna("servis-a");
    expect(safeLoadCompanyData().name).toBe("Servis A");
  });
});
