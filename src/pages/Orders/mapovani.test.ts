import { describe, expect, it } from "vitest";
import { mapSupabaseTicketToTicketEx } from "./mapovani";

describe("zakázka bez jména zákazníka", () => {
  it("nedostane vymyšlené jméno, které by se uložilo a vytisklo", () => {
    expect(mapSupabaseTicketToTicketEx({ id: "z1", customer_name: null }).customerName).toBe("");
    expect(mapSupabaseTicketToTicketEx({ id: "z1", customer_name: "Eva" }).customerName).toBe("Eva");
  });
});
