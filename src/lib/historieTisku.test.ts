/**
 * Naposledy tištěné doklady v JobiDocs (jobidocs/api/printHistory.ts).
 * Hotová PDF nesou údaje zákazníků – drží se jich málo a jen krátce.
 */
import { describe, it, expect } from "vitest";
import { HistorieTisku, MAX_TISKU_V_HISTORII, PLATNOST_TISKU_MS } from "../../jobidocs/api/printHistory";

const PDF = Buffer.from("%PDF-1.4 test");
const tisk = (n: number, serviceId = "s1") => ({ serviceId, docType: "zakazkovy_list", number: `Z-${n}`, printer: "DOLNI", copies: 1, ok: true });

describe("historie tisku", () => {
  it("drží nejvýš stanovený počet, nejnovější první", () => {
    let cas = Date.UTC(2026, 11, 24, 8, 0, 0);
    const h = new HistorieTisku(() => (cas += 1000));
    for (let i = 1; i <= MAX_TISKU_V_HISTORII + 5; i++) h.pridej(tisk(i), PDF);
    const s = h.seznam("s1");
    expect(s).toHaveLength(MAX_TISKU_V_HISTORII);
    expect(s[0].number).toBe(`Z-${MAX_TISKU_V_HISTORII + 5}`);
    expect(new Set(s.map((z) => z.id)).size).toBe(s.length);
  });

  it("starý tisk se zahodí i s PDF", () => {
    let cas = Date.UTC(2026, 11, 24, 8, 0, 0);
    const h = new HistorieTisku(() => cas);
    const z = h.pridej(tisk(1), PDF);
    cas += PLATNOST_TISKU_MS - 1000;
    expect(h.najdi(z.id, "s1")?.pdf).toEqual(PDF);
    cas += 2000;
    expect(h.najdi(z.id, "s1")).toBeNull();
    expect(h.seznam("s1")).toEqual([]);
  });

  it("seznam nikdy neobsahuje PDF a servisy se nemíchají", () => {
    const h = new HistorieTisku();
    const a = h.pridej(tisk(1, "s1"), PDF);
    h.pridej(tisk(2, "s2"), PDF);
    expect(h.seznam("s1")).toHaveLength(1);
    expect(h.seznam("s1")[0]).not.toHaveProperty("pdf");
    expect(a).not.toHaveProperty("pdf");
    expect(h.najdi(a.id, "s2")).toBeNull();
  });

  it("výsledek opakování se zapíše k záznamu", () => {
    const h = new HistorieTisku();
    const z = h.pridej({ ...tisk(1), ok: false, error: "bez papíru" }, PDF);
    h.oznac(z.id, true);
    expect(h.seznam("s1")[0]).toMatchObject({ ok: true, error: undefined });
  });
});
