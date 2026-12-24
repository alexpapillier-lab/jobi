import { describe, expect, it } from "vitest";
import { srozumitelnaChyba } from "./srozumitelnaChyba";

describe("srozumitelnaChyba", () => {
  it("výpadek připojení ve všech prohlížečích", () => {
    for (const t of ["TypeError: Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource"]) {
      expect(srozumitelnaChyba(`Uložení selhalo: ${t}`)).toBe("Uložení selhalo: nepodařilo se spojit se serverem, zkontrolujte připojení k internetu");
    }
  });
  it("na začátku věty velké písmeno", () => {
    expect(srozumitelnaChyba("Failed to fetch")).toBe("Nepodařilo se spojit se serverem, zkontrolujte připojení k internetu");
    expect(srozumitelnaChyba("Neuloženo. JWT expired")).toBe("Neuloženo. Přihlášení vypršelo, přihlaste se prosím znovu");
  });
  it("hlášky databáze neprozrazují názvy tabulek", () => {
    const vzory = [
      'new row violates row-level security policy for table "tickets"',
      'new row violates row-level security policy "x" (USING expression) for table "tickets"',
      "permission denied for table tickets",
      'duplicate key value violates unique constraint "tickets_code_key"',
      'update or delete on table "tickets" violates foreign key constraint "tickets_fk" on table "tickets"',
      'null value in column "tickets_name" of relation "tickets" violates not-null constraint',
      'new row for relation "tickets" violates check constraint "tickets_check"',
      'invalid input syntax for type uuid: "tickets"',
      "canceling statement due to statement timeout",
    ];
    for (const v of vzory) {
      const s = srozumitelnaChyba(`Chyba: ${v}`);
      expect(s, v).not.toMatch(/tickets|violates|denied|timeout|syntax|"/);
      expect(s).toMatch(/^Chyba: [a-zčďěňřšťůžáéíóúý]/);
    }
  });
  it("odpovědi serverových funkcí", () => {
    expect(srozumitelnaChyba("Unauthorized")).toBe("Přihlášení vypršelo, přihlaste se prosím znovu");
    expect(srozumitelnaChyba("Missing required fields: serviceId, userId")).toBe("Chybí povinný údaj");
    expect(srozumitelnaChyba("SMS neodešla: Internal error")).toBe("SMS neodešla: na serveru se něco pokazilo, zkuste to prosím znovu");
    expect(srozumitelnaChyba("Only owner can change another owner's role")).toBe("Roli majitele může měnit jen majitel servisu");
  });
  it("českou hlášku nemění", () => {
    const s = "Zakázku se nepodařilo uložit. Zkuste to znovu (kód 42).";
    expect(srozumitelnaChyba(s)).toBe(s);
  });
});
