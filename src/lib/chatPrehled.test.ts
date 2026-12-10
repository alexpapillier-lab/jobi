import { describe, it, expect, vi } from "vitest";
import {
  casVPrehledu,
  hraniceNeprectenych,
  jeNovyDen,
  mapujPrehled,
  nahledPosledni,
  neprecteneZPrehledu,
  popisekDne,
  posledniVlastniUpravitelna,
  prehledPoZprave,
  zminujeMe,
  type ZpravaChatu,
} from "./chat";
import { maUpozornit } from "./chatUpozorneni";

vi.mock("./supabaseClient", () => ({ supabase: null }));

const JA = "u-ja";

function zprava(c: Partial<ZpravaChatu> & { id: string }): ZpravaChatu {
  return {
    serviceId: "s1",
    branchId: null,
    recipientId: null,
    senderId: "u-cizi",
    text: "ahoj",
    mentions: [],
    attachments: [],
    pinned: false,
    createdAt: "2026-12-09T10:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    reakce: [],
    ...c,
  };
}

describe("přehled konverzací", () => {
  it("rozbalí odpověď chat_prehled a zahodí neplatné kanály", () => {
    const p = mapujPrehled({
      servis: { neprectene: 2, zminky: 1, posledni: { id: "m1", sender_id: "u2", text: "Ahoj", priloh: 0, created_at: "2026-12-09T10:00:00Z", smazana: false } },
      "dm:u3": { neprectene: 0, zminky: 0, posledni: null },
      "cizi:x": { neprectene: 5 },
    });
    expect(Object.keys(p).sort()).toEqual(["dm:u3", "servis"]);
    expect(p.servis.posledni?.senderId).toBe("u2");
    expect(p["dm:u3"].posledni).toBeNull();
    expect(neprecteneZPrehledu(p)).toEqual({ servis: 2 });
    expect(mapujPrehled(null)).toEqual({});
    expect(mapujPrehled([1, 2])).toEqual({});
  });

  it("nová cizí zpráva přičte nepřečtenou a zmínku, přečtená ne", () => {
    const z = zprava({ id: "m2", mentions: [{ typ: "clen", id: JA, popis: "Já" }], createdAt: "2026-12-09T11:00:00.000Z" });
    const a = prehledPoZprave({}, "servis", z, { userId: JA, prectena: false });
    expect(a.servis).toMatchObject({ neprectene: 1, zminky: 1 });
    expect(a.servis.posledni?.id).toBe("m2");
    const b = prehledPoZprave({}, "servis", z, { userId: JA, prectena: true });
    expect(b.servis).toMatchObject({ neprectene: 0, zminky: 0 });
    const vlastni = prehledPoZprave({}, "servis", zprava({ id: "m3", senderId: JA }), { userId: JA, prectena: false });
    expect(vlastni.servis.neprectene).toBe(0);
  });

  it("starší zpráva (např. úprava) nepřepíše novější poslední zprávu", () => {
    const novejsi = prehledPoZprave({}, "servis", zprava({ id: "m9", createdAt: "2026-12-09T12:00:00.000Z" }), { userId: JA, prectena: true });
    const po = prehledPoZprave(novejsi, "servis", zprava({ id: "m1", createdAt: "2026-12-09T08:00:00.000Z" }), { userId: JA, prectena: true });
    expect(po.servis.posledni?.id).toBe("m9");
  });

  it("náhled poslední zprávy", () => {
    const jmeno = (id: string) => (id === "u2" ? "Petra Malá" : "Kolega");
    const p = { id: "m", senderId: "u2", text: "Hotovo\n  dnes", priloh: 0, createdAt: "2026-12-09T10:00:00Z", smazana: false };
    expect(nahledPosledni(p, { userId: JA, jmeno, jeDm: false })).toBe("Petra: Hotovo dnes");
    expect(nahledPosledni(p, { userId: JA, jmeno, jeDm: true })).toBe("Hotovo dnes");
    expect(nahledPosledni({ ...p, senderId: JA }, { userId: JA, jmeno, jeDm: false })).toBe("Ty: Hotovo dnes");
    expect(nahledPosledni({ ...p, text: "", priloh: 1 }, { userId: JA, jmeno, jeDm: true })).toBe("📎 Příloha");
    expect(nahledPosledni({ ...p, smazana: true }, { userId: JA, jmeno, jeDm: false })).toBe("Zpráva smazána");
    expect(nahledPosledni(null, { userId: JA, jmeno, jeDm: false })).toBe("Zatím žádné zprávy");
  });

  it("čas v přehledu", () => {
    const ted = new Date(2026, 11, 10, 15, 0);
    expect(casVPrehledu(new Date(2026, 11, 10, 9, 5).toISOString(), ted)).toBe("9:05");
    expect(casVPrehledu(new Date(2026, 11, 9, 9, 5).toISOString(), ted)).toBe("Včera");
    expect(casVPrehledu(new Date(2026, 11, 7, 9, 5).toISOString(), ted)).toBe("po");
    expect(casVPrehledu(new Date(2026, 10, 2, 9, 5).toISOString(), ted)).toBe("2. 11.");
  });
});

describe("oddělovače ve vlákně", () => {
  it("popisek dne", () => {
    const ted = new Date(2026, 11, 10, 15, 0);
    expect(popisekDne(new Date(2026, 11, 10, 8, 0).toISOString(), ted)).toBe("Dnes");
    expect(popisekDne(new Date(2026, 11, 9, 8, 0).toISOString(), ted)).toBe("Včera");
    expect(popisekDne(new Date(2026, 11, 7, 8, 0).toISOString(), ted)).toBe("pondělí 7. 12.");
    expect(popisekDne(new Date(2026, 0, 3, 8, 0).toISOString(), ted)).toBe("3. 1.");
    expect(popisekDne(new Date(2025, 0, 3, 8, 0).toISOString(), ted)).toBe("3. 1. 2025");
  });

  it("nový den", () => {
    const a = zprava({ id: "a", createdAt: new Date(2026, 11, 9, 23, 50).toISOString() });
    const b = zprava({ id: "b", createdAt: new Date(2026, 11, 10, 0, 10).toISOString() });
    const c = zprava({ id: "c", createdAt: new Date(2026, 11, 10, 8, 0).toISOString() });
    expect(jeNovyDen(undefined, a)).toBe(true);
    expect(jeNovyDen(a, b)).toBe(true);
    expect(jeNovyDen(b, c)).toBe(false);
  });

  it("čára „Nové zprávy“ nad první nepřečtenou cizí zprávou", () => {
    const zpravy = [
      zprava({ id: "1" }),
      zprava({ id: "2", senderId: JA }),
      zprava({ id: "3" }),
      zprava({ id: "4", deletedAt: "2026-12-09T10:00:00Z" }),
      zprava({ id: "5" }),
    ];
    expect(hraniceNeprectenych(zpravy, 2, JA)).toBe("3");
    expect(hraniceNeprectenych(zpravy, 1, JA)).toBe("5");
    expect(hraniceNeprectenych(zpravy, 10, JA)).toBe("1");
    expect(hraniceNeprectenych(zpravy, 0, JA)).toBeNull();
  });

  it("poslední vlastní zpráva k úpravě", () => {
    const zpravy = [zprava({ id: "1", senderId: JA }), zprava({ id: "2", senderId: JA, deletedAt: "x" }), zprava({ id: "3" }), zprava({ id: "4", senderId: JA, stav: "odesila" })];
    expect(posledniVlastniUpravitelna(zpravy, JA)?.id).toBe("1");
    expect(posledniVlastniUpravitelna([zprava({ id: "x" })], JA)).toBeNull();
  });

  it("zmínka mě", () => {
    expect(zminujeMe(zprava({ id: "1", mentions: [{ typ: "clen", id: JA, popis: "Já" }] }), JA)).toBe(true);
    expect(zminujeMe(zprava({ id: "1", mentions: [{ typ: "zakazka", id: JA, popis: "SN1" }] }), JA)).toBe(false);
    expect(zminujeMe(zprava({ id: "1" }), null)).toBe(false);
  });
});

describe("režim upozornění", () => {
  const zaklad = { jeCizi: true, kanal: "servis", aktivniKanal: "dm:x", panelOtevren: false, oknoMaFokus: true };
  it("vše (výchozí) upozorní na každou cizí zprávu, kterou nečtu", () => {
    expect(maUpozornit(zaklad)).toBe(true);
    expect(maUpozornit({ ...zaklad, rezim: "vse" })).toBe(true);
  });
  it("zmínky: jen soukromé zprávy a zmínky mě", () => {
    expect(maUpozornit({ ...zaklad, rezim: "zminky" })).toBe(false);
    expect(maUpozornit({ ...zaklad, rezim: "zminky", kanal: "dm:u2" })).toBe(true);
    expect(maUpozornit({ ...zaklad, rezim: "zminky", zminujeMe: true })).toBe(true);
  });
  it("nic: nikdy", () => {
    expect(maUpozornit({ ...zaklad, rezim: "nic", zminujeMe: true, kanal: "dm:u2" })).toBe(false);
  });
  it("ztlumený kanál mlčí, zmínka mě projde", () => {
    expect(maUpozornit({ ...zaklad, ztlumeno: true })).toBe(false);
    expect(maUpozornit({ ...zaklad, ztlumeno: true, zminujeMe: true })).toBe(true);
  });
});
