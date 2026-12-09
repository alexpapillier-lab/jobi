import { describe, expect, it } from "vitest";
import { rozeberChybuOAuthWeb, textChybyOAuth } from "./chybaOAuth";

describe("rozeberChybuOAuthWeb", () => {
  it("chyba v query: text a adresa bez chybových parametrů", () => {
    const r = rozeberChybuOAuthWeb("https://appjobi.com/servis/?error=access_denied&error_description=User+denied&x=1");
    expect(r).toEqual({ chyba: "Přihlášení bylo zrušeno.", cistaAdresa: "/servis/?x=1" });
  });
  it("chyba v hash", () => {
    const r = rozeberChybuOAuthWeb("https://appjobi.com/servis/#error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked");
    expect(r?.chyba).toMatch(/už propojený/);
    expect(r?.cistaAdresa).toBe("/servis/");
  });
  it("bez chyby a návrat z ověření e-mailu nechá být", () => {
    expect(rozeberChybuOAuthWeb("https://appjobi.com/servis/?code=abc")).toBeNull();
    expect(rozeberChybuOAuthWeb("https://appjobi.com/servis/?overeno=1&error=access_denied")).toBeNull();
  });
});

describe("textChybyOAuth", () => {
  it("neznámá chyba má obecný text bez technických detailů", () => {
    expect(textChybyOAuth("unexpected_failure", "Database error saving new user")).toMatch(/nepodařilo dokončit/);
  });
  it("e-mail už existuje → přihlásit se heslem a propojit", () => {
    expect(textChybyOAuth("email_exists", null)).toMatch(/Přihlaste se heslem/);
  });
});
