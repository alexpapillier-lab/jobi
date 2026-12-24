import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Bez platného přihlášení (prošlý token, přihlašovací obrazovka, PIN) RLS
 * zápis do error_logs nepustí – chyba jde přes veřejnou funkci error-log-anon.
 */
const insert = vi.fn(async (_: Record<string, unknown>): Promise<{ error: unknown }> => ({ error: null }));
const invoke = vi.fn(async () => ({ data: null, error: null }));
let uzivatel: string | null = null;

vi.mock("./supabaseClient", () => ({
  getSupabaseClient: () => ({
    auth: {
      getUser: async () =>
        uzivatel ? { data: { user: { id: uzivatel } }, error: null } : { data: { user: null }, error: { message: "JWT expired" } },
    },
    from: () => ({ insert }),
    functions: { invoke },
  }),
}));

const { logError } = await import("./errorLog");

describe("logError bez přihlášení", () => {
  beforeEach(() => { insert.mockClear(); invoke.mockClear(); });

  it("prošlé přihlášení: zápis přes error-log-anon, ne do tabulky", async () => {
    uzivatel = null;
    await logError({ code: "ui.zobrazena_chyba", error: "JWT expired pro jan@firma.cz", source: "/prihlaseni" });
    expect(insert).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
    const [nazev, volby] = invoke.mock.calls[0] as unknown as [string, { body: Record<string, unknown> }];
    expect(nazev).toBe("error-log-anon");
    expect(volby.body.message).toBe("JWT expired pro [email]");
    expect(volby.body.code).toBe("ui.zobrazena_chyba");
  });

  it("přihlášený zapisuje rovnou do tabulky", async () => {
    uzivatel = "u1";
    await logError({ code: "ui.zobrazena_chyba", error: "Nepodařilo se uložit" });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("servis, kde člověk není členem: zapíše se aspoň bez servisu", async () => {
    uzivatel = "u1";
    insert.mockResolvedValueOnce({ error: { code: "42501" } });
    await logError({ code: "ui.jiny_kod", error: "Něco selhalo", serviceId: "s-cizi" });
    expect(insert.mock.calls.map(([z]) => z.service_id)).toEqual(["s-cizi", null]);
  });

  it("databáze odmítá všechno: chyba se neztratí, jde přes server i s kódem odmítnutí", async () => {
    uzivatel = "u1";
    insert.mockResolvedValue({ error: { code: "42501" } });
    await logError({ code: "ui.odmitnuty_zapis", error: "Něco selhalo", serviceId: "s1" });
    insert.mockResolvedValue({ error: null });
    expect(insert).toHaveBeenCalledTimes(2);
    const [nazev, volby] = invoke.mock.calls[0] as unknown as [string, { body: { context: Record<string, unknown> } }];
    expect(nazev).toBe("error-log-anon");
    expect(volby.body.context.zapis_odmitnut).toBe("42501");
  });
});
