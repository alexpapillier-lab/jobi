import { describe, expect, it } from "vitest";
import { popisAutoraSms, smsDoHistorie } from "./smsAutor";

describe("kdo poslal SMS", () => {
  const jmena = { a: "Arman", b: "" };
  it.each([
    [{ poslal: "a", poslal_jak: "clovek" }, "Arman"],
    [{ poslal: "b", poslal_jak: "clovek" }, "Kolega bez přezdívky"],
    [{ poslal: "ja", poslal_jak: "clovek" }, "Vy"],
    [{ poslal: null, poslal_jak: "clovek" }, "Kolega bez přezdívky"],
    [{ poslal_jak: "automaticky" }, "Automaticky"],
    [{ poslal_jak: "telefon", poslal_telefon: "Brno" }, "Z telefonu Brno"],
    [{ poslal_jak: "telefon", poslal_telefon: null }, "Z telefonu"],
    [{ poslal: null, poslal_jak: null }, null],
    [{}, null],
  ])("%j = %s", (m, cekam) => expect(popisAutoraSms(m, jmena, "ja")).toBe(cekam));

  it("majitel aplikace se ostatním neukáže, ani když jeho jméno přijde", () => {
    const m = { poslal: "root", poslal_jak: "clovek" };
    expect(popisAutoraSms(m, { root: "Majitel" }, "ja", "root")).toBe("Systém");
    expect(popisAutoraSms(m, {}, "ja", "root")).toBe("Systém");
    expect(popisAutoraSms(m, { root: "Majitel" }, "root", "root")).toBe("Majitel");
  });

  it("v historii je text, autor a u nedoručené i stav", () => {
    const r = { id: "1", body: "Hotovo.", sent_at: "2026-12-30T08:00:00Z", chyba_kod: null, poslal: "a", poslal_jak: "clovek", poslal_telefon: null };
    const [ok, ne] = smsDoHistorie([{ ...r, status: "delivered" }, { ...r, id: "2", status: "undelivered" }]);
    expect(ok).toMatchObject({ id: "sms-1", action: "sms", changed_by: "a", details: { titulek: "SMS zákazníkovi", popis: "Hotovo." } });
    expect(String(ne.details.titulek)).toMatch(/^SMS zákazníkovi · .*[Nn]edoručen/);
  });
});
