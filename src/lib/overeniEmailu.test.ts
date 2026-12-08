import { describe, expect, it } from "vitest";
import { adresaAplikace, rozeberNavratZOvereni } from "./overeniEmailu";

describe("rozeberNavratZOvereni", () => {
  it("ověřený e-mail s PKCE kódem: hláška a kód z adresy pryč", () => {
    const r = rozeberNavratZOvereni("https://appjobi.com/servis/?overeno=1&code=abc123");
    expect(r.navrat).toEqual({ stav: "overeno" });
    expect(r.cistaAdresa).toBe("/servis/");
  });

  it("tokeny v # se zahodí", () => {
    const r = rozeberNavratZOvereni("https://appjobi.com/servis/?overeno=1#access_token=x&refresh_token=y&type=signup");
    expect(r.navrat).toEqual({ stav: "overeno" });
    expect(r.cistaAdresa).toBe("/servis/");
  });

  it("vypršelý odkaz je chyba s lidským textem", () => {
    const r = rozeberNavratZOvereni(
      "https://appjobi.com/servis/?overeno=1#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired",
    );
    expect(r.navrat?.stav).toBe("chyba");
    expect(r.navrat?.stav === "chyba" && r.navrat.zprava).toMatch(/neplatí/);
    expect(r.cistaAdresa).toBe("/servis/");
  });

  it("chyba v query", () => {
    const r = rozeberNavratZOvereni("https://appjobi.com/servis/?overeno=1&error=server_error&error_description=boom");
    expect(r.navrat?.stav).toBe("chyba");
  });

  it("ostatní parametry zůstanou", () => {
    const r = rozeberNavratZOvereni("https://appjobi.com/servis/?overeno=1&code=abc&registrace=1");
    expect(r.cistaAdresa).toBe("/servis/?registrace=1");
  });

  it("bez overeno=1 (Apple, obnova hesla) se nic nemění", () => {
    expect(rozeberNavratZOvereni("https://appjobi.com/servis/?code=abc")).toEqual({ navrat: null, cistaAdresa: null });
    expect(rozeberNavratZOvereni("https://appjobi.com/servis/#access_token=x")).toEqual({ navrat: null, cistaAdresa: null });
    expect(rozeberNavratZOvereni("nesmysl")).toEqual({ navrat: null, cistaAdresa: null });
  });
});

describe("adresaAplikace", () => {
  it("web: původ stránky + BASE_URL", () => {
    const a = adresaAplikace({ overeno: "1" }, { protocol: "https:", origin: "https://appjobi.com" });
    expect(a.startsWith("https://appjobi.com/")).toBe(true);
    expect(new URL(a).searchParams.get("overeno")).toBe("1");
  });

  it("desktop (tauri:) dostane webovou adresu", () => {
    expect(adresaAplikace({ overeno: "1" }, { protocol: "tauri:", origin: "tauri://localhost" })).toBe("https://appjobi.com/servis/?overeno=1");
  });
});
