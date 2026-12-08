import { describe, it, expect } from "vitest";
import { classifyAnonResponse, tablesFromSql } from "./rlsAnonKlasifikace";

describe("classifyAnonResponse", () => {
  it("prázdné pole = API odpovědělo, nic nevrátilo", () => {
    expect(classifyAnonResponse(200, "[]").kind).toBe("empty");
  });

  it("neprázdné pole = únik", () => {
    expect(classifyAnonResponse(200, '[{"id":1}]').kind).toBe("leak");
  });

  it("42501 bez GRANTu = zamítnuto, v pořádku", () => {
    const body = '{"code":"42501","message":"permission denied for table tickets"}';
    expect(classifyAnonResponse(401, body).kind).toBe("denied");
    expect(classifyAnonResponse(403, body).kind).toBe("denied");
  });

  it("neplatný klíč = chyba klíče, ne zamítnutí", () => {
    const body = '{"message":"Invalid API key","hint":"Double check your Supabase `anon` or `service_role` API key."}';
    expect(classifyAnonResponse(401, body)).toMatchObject({ kind: "badKey" });
  });

  it("neexistující tabulka = missing", () => {
    expect(classifyAnonResponse(404, '{"code":"PGRST205","message":"Could not find the table"}').kind).toBe("missing");
  });

  it("cokoli jiného = nedovolali jsme se", () => {
    expect(classifyAnonResponse(502, "<html>Bad gateway</html>").kind).toBe("unreachable");
    expect(classifyAnonResponse(200, '{"ok":true}').kind).toBe("unreachable");
    expect(classifyAnonResponse(500, '{"code":"XX000","message":"boom"}').kind).toBe("unreachable");
  });
});

describe("tablesFromSql", () => {
  it("bere create, odebírá pozdější drop a ignoruje komentáře a jiná schémata", () => {
    const tables = tablesFromSql([
      'create table public.a (id int);\ncreate table if not exists "b" (id int);',
      "-- vznikla v create table bez jména\n/* create table nic (x int) */\ncreate table storage.c (x int);",
      "drop table if exists public.b;\ncreate table d2 (x int);",
    ]);
    expect(tables).toEqual(["a", "d2"]);
  });
});
