/**
 * Stav čekající pozvánky v Týmu (src/lib/pozvanky.ts).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./supabaseClient", () => ({ supabase: null }));
import { jeKonecnaChybaPrijeti, nazevRolePozvanky, stavPozvanky, type Pozvanka } from "./pozvanky";

const TED = new Date("2026-12-09T10:00:00Z");
const za = (dny: number) => new Date(TED.getTime() + dny * 86_400_000).toISOString();
const zaklad: Pozvanka = { id: "1", email: "a@b.cz", role: "member", created_at: za(-1), expires_at: za(13), email_stav: "odeslano", email_odeslan_at: za(-1), pocet_odeslani: 1 };

describe("stavPozvanky", () => {
  it("čerstvá pozvánka čeká a řekne, kdy vyprší", () => {
    const s = stavPozvanky(zaklad, TED);
    expect(s.stitek).toBe("Čeká na přijetí");
    expect(s.popis).toContain("E-mail odešel včera");
    expect(s.popis).toContain("Vyprší za 13 dní");
  });

  it("pár dní před koncem upozorní", () => {
    expect(stavPozvanky({ ...zaklad, expires_at: za(1.5) }, TED).stitek).toBe("Brzy vyprší");
    expect(stavPozvanky({ ...zaklad, expires_at: za(1.5) }, TED).popis).toContain("Vyprší zítra");
  });

  it("propadlá pozvánka nabídne poslat znovu", () => {
    const s = stavPozvanky({ ...zaklad, expires_at: za(-2) }, TED);
    expect(s.vyprsela).toBe(true);
    expect(s.stitek).toBe("Vypršela");
    expect(s.popis).toContain("Pošlete ji znovu");
  });

  it("neodeslaný e-mail má přednost před „čeká“", () => {
    const s = stavPozvanky({ ...zaklad, email_stav: "neodeslano", email_odeslan_at: null }, TED);
    expect(s.stitek).toBe("E-mail neodešel");
    expect(s.emailNeodesel).toBe(true);
    expect(s.popis).toContain("zkopírujte odkaz");
  });

  it("starší pozvánka bez stavu e-mailu se ukáže bez věty o odeslání", () => {
    const s = stavPozvanky({ ...zaklad, email_stav: null, email_odeslan_at: null }, TED);
    expect(s.stitek).toBe("Čeká na přijetí");
    expect(s.popis).not.toContain("E-mail odešel");
  });

  it("počet odeslání se ukáže až od druhého", () => {
    expect(stavPozvanky({ ...zaklad, pocet_odeslani: 3 }, TED).popis).toContain("(3×)");
  });
});

describe("drobnosti", () => {
  it("role se jmenují jako v Týmu", () => {
    expect(nazevRolePozvanky("admin")).toBe("Administrátor");
    expect(nazevRolePozvanky("member")).toBe("Člen");
  });
  it("konečné chyby přijetí se neopakují, síť ano", () => {
    for (const k of ["invite_not_found", "invite_used", "invite_expired", "email_mismatch", "members_limit"]) expect(jeKonecnaChybaPrijeti(k)).toBe(true);
    expect(jeKonecnaChybaPrijeti(null)).toBe(false);
    expect(jeKonecnaChybaPrijeti("server_error")).toBe(false);
  });
});
