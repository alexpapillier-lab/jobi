import { describe, expect, it } from "vitest";
import { popisZakazkySms, rozdelSmsProChat } from "./chatSms";
import type { SmsPrehledRadek } from "./smsPrehled";

const r = (id: string, posledni_at: string | null, neprectene = 0, extra: Partial<SmsPrehledRadek> = {}): SmsPrehledRadek => ({
  id,
  customer_phone: "+420600000000",
  customer_name: null,
  ticket_id: null,
  updated_at: "2026-12-01T10:00:00Z",
  archived: false,
  zobrazene_jmeno: null,
  customer_id: null,
  ticket_code: null,
  ticket_status: null,
  ticket_zarizeni: null,
  posledni_text: null,
  posledni_smer: null,
  posledni_at,
  posledni_stav: null,
  posledni_chyba: null,
  neprectene,
  ...extra,
});

describe("rozdelSmsProChat", () => {
  it("nepřečtené odpovědi jsou nahoře, obě skupiny od nejnovější", () => {
    const s = rozdelSmsProChat([
      r("a", "2026-12-09T10:00:00Z"),
      r("b", "2026-12-08T10:00:00Z", 2),
      r("c", "2026-12-10T08:00:00Z"),
      r("d", "2026-12-10T09:00:00Z", 1),
    ]);
    expect(s.nove.map((x) => x.id)).toEqual(["d", "b"]);
    expect(s.ostatni.map((x) => x.id)).toEqual(["c", "a"]);
  });

  it("bez poslední zprávy řadí podle updated_at", () => {
    const s = rozdelSmsProChat([r("a", null, 0, { updated_at: "2026-12-10T12:00:00Z" }), r("b", "2026-12-10T11:00:00Z")]);
    expect(s.ostatni.map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("popisZakazkySms", () => {
  it("kód a zařízení", () => {
    expect(popisZakazkySms({ ticket_id: "t", ticket_code: "SN26000123", ticket_zarizeni: "iPhone 13" })).toBe("#SN26000123 · iPhone 13");
  });
  it("bez zakázky", () => {
    expect(popisZakazkySms({ ticket_id: null, ticket_code: null, ticket_zarizeni: null })).toBe("Bez zakázky");
  });
});
