import { describe, expect, it } from "vitest";
import type { StavBrany } from "./smsIphone";
import { platnostTestFlightu, varovaniTestFlightu, zaznamyTestFlightu } from "./smsTestFlight";

const ted = Date.parse("2027-03-10T12:00:00Z");
const za = (dni: number) => new Date(ted + dni * 86_400_000).toISOString();
const brana = (x: Partial<StavBrany> = {}): StavBrany => ({ branch_id: null, cislo: "+420601000091", sparovano: true, zarizeni: "iPhone", naposledy_at: null, pripraveno: true, online: true, ceka: 0, ...x });

describe("platnost zkušební verze Jobi SMS", () => {
  it("varuje 14 dní předem, naléhavě 3 dny předem a po vypršení", () => {
    expect([20, 14.1, 13.9, 3, 0.1, -1].map((d) => platnostTestFlightu(za(d), ted)?.stav)).toEqual(["ok", "ok", "brzy", "nalehave", "nalehave", "vyprselo"]);
    expect(varovaniTestFlightu(za(20), ted)).toBeNull();
    expect(varovaniTestFlightu(za(5), ted)).toContain("platí přibližně do 15.\u00a03.\u00a02027");
    expect(varovaniTestFlightu(za(-1), ted)).toContain("vypršela 9.\u00a03.\u00a02027");
  });
  it("bez data (starší aplikace nebo server) nic netvrdí", () => {
    for (const d of [undefined, null, "", "nesmysl"]) expect(platnostTestFlightu(d, ted)).toBeNull();
    expect(zaznamyTestFlightu([brana()], () => undefined, ted)).toEqual([]);
  });
  it("zvonek: záznam za každou pobočku, nový v každém stupni a jen u spárovaného telefonu", () => {
    const nazev = (id: string) => (id === "p" ? "Praha" : undefined);
    const [z] = zaznamyTestFlightu([brana({ branch_id: "p", testflight_do: za(10) })], nazev, ted);
    expect(z).toMatchObject({ zprava: "Aktualizujte Jobi SMS v iPhonu pobočky Praha", druh: "info", pod: expect.stringContaining("Nová pozvánka není potřeba.") });
    const ids = [10, 9, 2, -1].map((d) => zaznamyTestFlightu([brana({ branch_id: "p", testflight_do: za(10) })], nazev, ted + (10 - d) * 86_400_000)[0].id);
    expect(ids[0]).toBe(ids[1]);
    expect(new Set(ids).size).toBe(3);
    expect(zaznamyTestFlightu([brana({ sparovano: false, testflight_do: za(1) }), brana({ testflight_do: za(30) })], nazev, ted)).toEqual([]);
  });
});
