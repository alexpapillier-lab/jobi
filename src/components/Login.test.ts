import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";

// Bez klienta se funkce ani nedostane k úložišti; prázdný objekt stačí,
// protože se testuje jen čtení uložené relace, ne volání do cloudu.
vi.mock("../lib/supabaseClient", () => ({
  supabase: {},
  supabaseUrl: "https://test.supabase.co",
  supabaseAnonKey: "anon",
  supabaseFetch: () => Promise.reject(new Error("v testu se nesíťuje")),
  resetTauriFetchState: () => {},
}));

const { isAuthenticated, setAuthenticated } = await import("./Login");

/** Úložiště v paměti se stejným rozhraním, jaké funkce používá (length/key/getItem). */
function pametoveUloziste(polozky: Record<string, string>) {
  const klice = Object.keys(polozky);
  return {
    get length() {
      return klice.length;
    },
    key: (i: number) => klice[i] ?? null,
    getItem: (k: string) => polozky[k] ?? null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  };
}

function nastavUloziste(u: unknown) {
  Object.defineProperty(globalThis, "localStorage", { value: u, configurable: true, writable: true });
}

/** V prostředí node žádné úložiště není; po testech se vrátí, jak bylo. */
const puvodniUloziste = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

const zaHodinu = Math.floor(Date.now() / 1000) + 3600;
const predHodinou = Math.floor(Date.now() / 1000) - 3600;
const KLIC = "sb-abcdefgh-auth-token";

beforeEach(() => {
  nastavUloziste(pametoveUloziste({}));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  if (puvodniUloziste) Object.defineProperty(globalThis, "localStorage", puvodniUloziste);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

/**
 * Podle tohohle se při startu rozhodne, jestli se ukáže aplikace, nebo
 * přihlašovací obrazovka. Falešné „ano“ pustí uživatele do rozhraní, které
 * mu pak databáze na každý dotaz odmítne; falešné „ne“ ho vyhodí i s
 * rozepsanou zakázkou, přestože platnou relaci má.
 */
describe("rozpoznání přihlášené relace v úložišti", () => {
  it("v prázdném úložišti nikdo přihlášený není", () => {
    expect(isAuthenticated()).toBe(false);
  });

  it("platná relace s dosud neuplynulou platností znamená přihlášeno", () => {
    nastavUloziste(pametoveUloziste({ [KLIC]: JSON.stringify({ access_token: "abc", expires_at: zaHodinu }) }));
    expect(isAuthenticated()).toBe(true);
  });

  it("relace s prošlou platností se nepovažuje za přihlášení", () => {
    nastavUloziste(pametoveUloziste({ [KLIC]: JSON.stringify({ access_token: "abc", expires_at: predHodinou }) }));
    expect(isAuthenticated()).toBe(false);
  });

  it("relace bez uvedené platnosti se bere jako platná – uživatele nevyhodíme", () => {
    nastavUloziste(pametoveUloziste({ [KLIC]: JSON.stringify({ access_token: "abc" }) }));
    expect(isAuthenticated()).toBe(true);
  });

  it("zbytek po starém přihlášení bez tokenu přihlášení nedělá", () => {
    nastavUloziste(pametoveUloziste({ [KLIC]: JSON.stringify({ user: { id: "u1" }, expires_at: zaHodinu }) }));
    expect(isAuthenticated()).toBe(false);
  });

  it("prošlá relace nepřebije platnou uloženou vedle ní", () => {
    nastavUloziste(
      pametoveUloziste({
        "sb-stary-auth-token": JSON.stringify({ access_token: "stary", expires_at: predHodinou }),
        "sb-novy-auth-token": JSON.stringify({ access_token: "novy", expires_at: zaHodinu }),
      })
    );
    expect(isAuthenticated()).toBe(true);
  });

  it("poškozený obsah klíče nespadne a hledá se dál", () => {
    nastavUloziste(
      pametoveUloziste({
        "sb-rozbity-auth-token": "{tohle není JSON",
        "sb-dobry-auth-token": JSON.stringify({ access_token: "abc", expires_at: zaHodinu }),
      })
    );
    expect(isAuthenticated()).toBe(true);
  });

  it("sám poškozený klíč znamená nepřihlášeno, ne výjimku", () => {
    nastavUloziste(pametoveUloziste({ "sb-rozbity-auth-token": "{tohle není JSON" }));
    expect(() => isAuthenticated()).not.toThrow();
    expect(isAuthenticated()).toBe(false);
  });

  it("data aplikace uložená vedle relace se za přihlášení nepovažují", () => {
    nastavUloziste(
      pametoveUloziste({
        jobsheet_theme: "dark",
        jobsheet_active_service: JSON.stringify({ access_token: "tohle není relace" }),
      })
    );
    expect(isAuthenticated()).toBe(false);
  });

  it("nedostupné úložiště (soukromé okno) znamená nepřihlášeno, ne pád aplikace", () => {
    nastavUloziste({
      get length(): number {
        throw new Error("localStorage není k dispozici");
      },
      key: () => null,
      getItem: () => null,
    });
    expect(() => isAuthenticated()).not.toThrow();
    expect(isAuthenticated()).toBe(false);
  });
});

/**
 * Zbytek po dřívějším ručním přepínání přihlášení. Dnes o stavu rozhoduje
 * jen Supabase – kdyby funkce začala něco ukládat, byl by tu druhý zdroj
 * pravdy a ty se rozejdou.
 */
describe("ruční nastavení přihlášení", () => {
  it("nic neukládá a nemění, co se v úložišti najde", () => {
    nastavUloziste(pametoveUloziste({}));
    setAuthenticated(true);
    expect(isAuthenticated()).toBe(false);
  });
});

/**
 * Odkaz z webu /servis/?registrace=1 má otevřít rovnou registraci. Parametr
 * se při načtení z adresy smaže, aby po přepnutí na „Mám už účet“ a obnovení
 * stránky (nebo po odhlášení přihlášeného) nenaskočila registrace znovu.
 */
describe("registrace z odkazu (?registrace=1)", () => {
  it("rozpozná parametr a ostatní ne", async () => {
    const { chceRegistraci } = await import("../lib/registraceZOdkazu");
    expect(chceRegistraci("?registrace=1")).toBe(true);
    expect(chceRegistraci("registrace=1")).toBe(true);
    expect(chceRegistraci("?registrace")).toBe(true);
    expect(chceRegistraci("?utm_source=web&registrace=true")).toBe(true);
    expect(chceRegistraci("")).toBe(false);
    expect(chceRegistraci("?registrace=0")).toBe(false);
    expect(chceRegistraci("?utm_source=web")).toBe(false);
  });

  it("z adresy smaže jen parametr registrace, cesta, ostatní parametry i hash zůstanou", async () => {
    const { adresaBezRegistrace } = await import("../lib/registraceZOdkazu");
    expect(adresaBezRegistrace("/servis/", "?registrace=1", "")).toBe("/servis/");
    expect(adresaBezRegistrace("/servis/", "?utm_source=web&registrace=1", "#/zakazky")).toBe("/servis/?utm_source=web#/zakazky");
  });

  async function nacistSAdresou(search: string) {
    vi.resetModules();
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/servis/", search, hash: "" },
      history: { state: null, replaceState },
    });
    const modul = await import("../lib/registraceZOdkazu");
    return { ...modul, replaceState };
  }

  it("při načtení s ?registrace=1 zapne registraci a parametr z adresy smaže", async () => {
    const { registraceZOdkazu, replaceState } = await nacistSAdresou("?registrace=1");
    expect(registraceZOdkazu()).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/servis/");
  });

  it("bez parametru zůstane přihlášení a adresa se nemění", async () => {
    const { registraceZOdkazu, replaceState } = await nacistSAdresou("");
    expect(registraceZOdkazu()).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("přepnutí na přihlášení (nebo přihlášený uživatel) volbu zruší", async () => {
    const { registraceZOdkazu, zrusRegistraciZOdkazu } = await nacistSAdresou("?registrace=1");
    zrusRegistraciZOdkazu();
    expect(registraceZOdkazu()).toBe(false);
  });
});

describe("odkaz z e-mailu s pozvánkou (?registrace=1&pozvanka=KÓD)", () => {
  async function nacist(search: string) {
    vi.resetModules();
    const replaceState = vi.fn();
    const ulozeno = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => ulozeno.get(k) ?? null,
      setItem: (k: string, v: string) => void ulozeno.set(k, v),
      removeItem: (k: string) => void ulozeno.delete(k),
    });
    vi.stubGlobal("window", {
      location: { pathname: "/servis/", search, hash: "" },
      history: { state: null, replaceState },
    });
    const modul = await import("../lib/registraceZOdkazu");
    return { ...modul, replaceState, ulozeno };
  }

  it("kód uloží jako rozdělanou pozvánku, zapne registraci a z adresy ho smaže", async () => {
    const { registraceZOdkazu, replaceState, ulozeno } = await nacist("?registrace=1&pozvanka=AbCd-1234_xyzXYZ");
    expect(registraceZOdkazu()).toBe(true);
    expect(ulozeno.get("jobsheet_pending_invite_token")).toBe("AbCd-1234_xyzXYZ");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/servis/");
  });

  it("samotný kód bez registrace=1 stačí", async () => {
    const { registraceZOdkazu, replaceState } = await nacist("?pozvanka=AbCd-1234_xyzXYZ&utm_source=mail");
    expect(registraceZOdkazu()).toBe(true);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/servis/?utm_source=mail");
  });

  it("nesmysl místo kódu se neuloží, ale z adresy zmizí", async () => {
    const { registraceZOdkazu, replaceState, ulozeno, kodPozvankyZAdresy } = await nacist("?pozvanka=<script>");
    expect(registraceZOdkazu()).toBe(false);
    expect(ulozeno.size).toBe(0);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/servis/");
    expect(kodPozvankyZAdresy("?pozvanka=kratky")).toBeNull();
  });
});

describe("potvrzení načtené pozvánky", () => {
  it("jmenuje servis, do kterého se člověk přidá", async () => {
    const { textNactenePozvanky } = await import("./Login");
    expect(textNactenePozvanky("Servis Novák")).toBe(
      "Pozvánka načtena – přidáte se do servisu Servis Novák. E-mail jsme doplnili podle pozvánky.",
    );
  });

  it("bez názvu servisu nenechá ve větě díru", async () => {
    const { textNactenePozvanky } = await import("./Login");
    expect(textNactenePozvanky("  ")).toBe("Pozvánka načtena. E-mail jsme doplnili podle pozvánky.");
  });
});

describe("kód z pozvánky se doplňuje jen z kódu, ne z e-mailu", () => {
  // Účty vznikají bez potvrzení e-mailu: kód je jediný důkaz, že pozvánku
  // dostal ten, komu patří. Dotaz „jaký kód má tento e-mail“ by ho vydal komukoli.
  it("přihlašovací obrazovka posílá funkci invite-info jen kód", async () => {
    const { readFileSync } = await import("node:fs");
    // Login volá nactiInfoPozvanky (lib/pozvanky) a sám invite-info nevolá.
    const login = readFileSync(new URL("./Login.tsx", import.meta.url), "utf8");
    expect(login).not.toMatch(/functions\.invoke\("invite-info"/);
    expect(login).toMatch(/nactiInfoPozvanky\(token\)/);
    const lib = readFileSync(new URL("../lib/pozvanky.ts", import.meta.url), "utf8");
    const volani = [...lib.matchAll(/zavolej<InfoPozvanky>\("invite-info",\s*\{([^}]*)\}/g)].map((m) => m[1].trim());
    expect(volani).toEqual(["token: kod.trim()"]);
  });
});
