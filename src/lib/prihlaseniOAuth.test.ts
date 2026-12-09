import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Klient Supabase a plugin-opener jsou podvržené: testuje se, co se jim pošle. */
const auth = vi.hoisted(() => ({
  signInWithOAuth: vi.fn(),
  linkIdentity: vi.fn(),
  exchangeCodeForSession: vi.fn(),
}));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("./supabaseClient", () => ({
  supabase: { auth },
  supabaseUrl: "https://projekt.supabase.co",
  supabaseAnonKey: "anon",
  supabaseFetch: (...a: Parameters<typeof fetch>) => fetch(...a),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import { NAVRAT_TAURI, adresaNavratuOAuth, poskytovatelZapnuty, rozeberNavratTauri, spustOAuth, zpracujOdkazyTauri } from "./prihlaseniOAuth";
import { vezmiChybuOAuth } from "./chybaOAuth";
import { urovenZRelace } from "./mfa";

const WEB = { protocol: "https:", origin: "https://appjobi.com", href: "https://appjobi.com/servis/" };

function nastavOkno(desktop: boolean) {
  vi.stubGlobal("window", {
    location: WEB,
    ...(desktop ? { __TAURI_INTERNALS__: {} } : {}),
    dispatchEvent: () => true,
  });
}

beforeEach(() => {
  auth.signInWithOAuth.mockReset().mockResolvedValue({ data: { provider: "google", url: "https://projekt.supabase.co/auth/v1/authorize?provider=google" }, error: null });
  auth.linkIdentity.mockReset().mockResolvedValue({ data: { provider: "google", url: "https://projekt.supabase.co/auth/v1/user/identities/authorize?provider=google" }, error: null });
  auth.exchangeCodeForSession.mockReset().mockResolvedValue({ data: {}, error: null });
  openUrl.mockReset().mockResolvedValue(undefined);
  vezmiChybuOAuth();
});
afterEach(() => vi.unstubAllGlobals());

describe("adresaNavratuOAuth", () => {
  it("aplikace se vrací odkazem jobi://prihlaseni", () => {
    expect(adresaNavratuOAuth(true)).toBe("jobi://prihlaseni");
  });
  it("web se vrací do kořene aplikace", () => {
    nastavOkno(false);
    expect(adresaNavratuOAuth(false)).toMatch(/^https:\/\/appjobi\.com\//);
  });
});

describe("rozeberNavratTauri", () => {
  it("kód z odkazu", () => {
    expect(rozeberNavratTauri("jobi://prihlaseni?code=abcdef12-3456")).toEqual({ kod: "abcdef12-3456" });
    expect(rozeberNavratTauri("jobi://prihlaseni/?code=abcdef123456")).toEqual({ kod: "abcdef123456" });
  });
  it("chyba z odkazu má lidský text", () => {
    expect(rozeberNavratTauri("jobi://prihlaseni?error=access_denied&error_description=User+cancelled")).toEqual({ chyba: "Přihlášení bylo zrušeno." });
    expect(rozeberNavratTauri("jobi://prihlaseni#error=server_error&error_code=identity_already_exists")).toEqual({
      chyba: expect.stringContaining("už propojený"),
    });
  });
  it("cizí odkazy a nesmysly ignoruje", () => {
    expect(rozeberNavratTauri("jobi://jinam?code=abcdef123456")).toBeNull();
    expect(rozeberNavratTauri("https://prihlaseni?code=abcdef123456")).toBeNull();
    expect(rozeberNavratTauri("jobi://prihlaseni?code=<script>")).toBeNull();
    expect(rozeberNavratTauri("jobi://prihlaseni")).toBeNull();
    expect(rozeberNavratTauri("není adresa")).toBeNull();
  });
});

describe("spustOAuth", () => {
  it("web: provider google, návrat do aplikace, přesměrování dělá supabase-js", async () => {
    nastavOkno(false);
    expect(await spustOAuth("google")).toBeNull();
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "https://appjobi.com/", skipBrowserRedirect: false },
    });
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("aplikace: adresa Supabase authorize se otevře v systémovém prohlížeči, návrat jobi://prihlaseni", async () => {
    nastavOkno(true);
    expect(await spustOAuth("google")).toBeNull();
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: NAVRAT_TAURI, skipBrowserRedirect: true },
    });
    expect(openUrl).toHaveBeenCalledWith("https://projekt.supabase.co/auth/v1/authorize?provider=google");
  });

  it("propojení přihlášeného účtu jde přes linkIdentity", async () => {
    nastavOkno(true);
    expect(await spustOAuth("google", { propojit: true })).toBeNull();
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
    expect(auth.linkIdentity).toHaveBeenCalledWith({ provider: "google", options: { redirectTo: NAVRAT_TAURI, skipBrowserRedirect: true } });
  });

  it("vypnuté ruční propojení má srozumitelnou hlášku", async () => {
    nastavOkno(false);
    auth.linkIdentity.mockResolvedValue({ data: null, error: { message: "Manual linking is disabled" } });
    expect(await spustOAuth("google", { propojit: true })).toMatch(/Propojení účtů zatím není zapnuté/);
  });

  it("chyba Supabase i chybějící adresa v aplikaci = hláška, prohlížeč se neotevře", async () => {
    nastavOkno(true);
    auth.signInWithOAuth.mockResolvedValue({ data: { provider: "google", url: null }, error: null });
    expect(await spustOAuth("google")).toMatch(/nepodařilo spustit/);
    auth.signInWithOAuth.mockResolvedValue({ data: null, error: { message: "Unsupported provider" } });
    expect(await spustOAuth("google")).toMatch(/nepodařilo spustit/);
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("zpracujOdkazyTauri", () => {
  it("kód vymění za relaci právě jednou (get_current vrací poslední odkaz opakovaně)", async () => {
    nastavOkno(true);
    await zpracujOdkazyTauri(["jobi://prihlaseni?code=kod-jedna-123"]);
    await zpracujOdkazyTauri(["jobi://prihlaseni?code=kod-jedna-123"]);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("kod-jedna-123");
  });

  it("chyba z odkazu i z výměny kódu skončí na přihlašovací obrazovce", async () => {
    nastavOkno(true);
    await zpracujOdkazyTauri(["jobi://prihlaseni?error=access_denied"]);
    expect(vezmiChybuOAuth()).toBe("Přihlášení bylo zrušeno.");
    auth.exchangeCodeForSession.mockResolvedValue({ data: null, error: { message: "invalid flow state, no valid flow state found" } });
    await zpracujOdkazyTauri(["jobi://prihlaseni?code=kod-dva-4567"]);
    expect(vezmiChybuOAuth()).toMatch(/nepodařilo dokončit/);
  });

  it("cizí odkazy nezpracuje", async () => {
    nastavOkno(true);
    await zpracujOdkazyTauri(["jobi://neco?code=kod-tri-89012", "https://appjobi.com/?code=kod-tri-89012"]);
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });
});

describe("poskytovatelZapnuty", () => {
  it("čte external.google z /auth/v1/settings", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ external: { google: true, apple: false } }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await poskytovatelZapnuty("google")).toBe(true);
    expect(await poskytovatelZapnuty("apple")).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("https://projekt.supabase.co/auth/v1/settings");
  });
});

describe("2FA po přihlášení přes Google", () => {
  /** JWT jen pro čtení `aal` (podpis klient neověřuje). */
  const token = (aal: string) => `x.${Buffer.from(JSON.stringify({ aal, amr: [{ method: "oauth" }] })).toString("base64url")}.y`;
  const uzivatel = (faktory: { status: string }[]) => ({ factors: faktory }) as never;

  it("relace z Google (aal1) u účtu s ověřovací aplikací chce kód", () => {
    expect(urovenZRelace({ access_token: token("aal1"), user: uzivatel([{ status: "verified" }]) })).toEqual({ chceKod: true, overeno: false });
  });
  it("po kódu (aal2) pustí dál", () => {
    expect(urovenZRelace({ access_token: token("aal2"), user: uzivatel([{ status: "verified" }]) })).toEqual({ chceKod: false, overeno: true });
  });
  it("účet bez 2FA kód nechce", () => {
    expect(urovenZRelace({ access_token: token("aal1"), user: uzivatel([]) })).toEqual({ chceKod: false, overeno: false });
  });
});
