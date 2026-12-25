/**
 * „Kdykoliv během otevírací doby“: zákazník vybral jen den. Čas otevření
 * uložený v preferred_at se nikde nesmí ukázat jako skutečný termín.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mailServisuHtml, mailZakaznikoviHtml, type RezervaceMail } from "../../supabase/functions/_shared/bookingMail";
import { htmlOznameni, smsOznameni, terminSlovy } from "../../supabase/functions/_shared/rezervaceOznameni";
import { htmlPripominky, htmlZmenyServisu, muzeZmenit, smsPripominky } from "../../supabase/functions/_shared/rezervaceServis";
import { mapujRezervaciDnes, seradSekce } from "./dnes";
import { casTerminu, dokonceniZRezervace, intervalRezervace, kolizeRezervaci, popisHistorie, popisTerminu, poznamkaZRezervace, type Rezervace } from "./rezervace";
import { seradOtevrene } from "../pages/Calendar/Rezervace";
import { casPolozky, rozdelOsu, skupinyAgendy, type CalendarItem } from "../pages/Calendar/model";

const zdroj = (p: string) => readFileSync(p, "utf8");
const servis = { name: "Servis", email: "s@example.com", telefon: "777 111 222", adresa: "Hlavní 1, Plzeň" };
// Pondělí 14. 12. 2026, 9:00 v Praze = čas otevření.
const OTEVRENO = "2026-12-14T08:00:00.000Z";
const HODINA = /\b0?9:00/;
let n = 0;
const rez = (o: Partial<Rezervace> = {}): Rezervace => ({
  id: `r${++n}`, service_id: "s", status: "new", customer_name: "Zákazník Testový", customer_phone: "777000000", customer_email: null,
  device_label: "iPhone 13", repair_name: null, repair_id: null, repair_ids: null, model_name: null, price_estimate: null, duration_min: 45,
  note: null, preferred_at: OTEVRENO, ticket_id: null, created_at: "2026-12-10T08:00:00Z", ...o,
});
const kdykoliv = (o: Partial<Rezervace> = {}) => rez({ preferred_kdykoliv: true, ...o });
const mistne = (den: number, h: number) => new Date(2026, 11, den, h).toISOString();

describe("e-maily a SMS", () => {
  const mail: RezervaceMail = {
    customer_name: "Zákazník", customer_phone: "777000000", customer_email: "z@example.com", device_label: "iPhone", repair_name: null,
    model_name: null, price_estimate: null, preferred_at: OTEVRENO, note: null, odkaz_zmeny: "https://appjobi.com/rezervace/?t=x",
  };
  const r = { preferred_at: OTEVRENO, model_name: null, repair_name: null, oprava_z_ceniku: false };

  it("den zůstane, hodina otevření nikde", () => {
    const ano = { ...mail, preferred_kdykoliv: true }, r2 = { ...r, preferred_kdykoliv: true };
    for (const t of [
      mailServisuHtml(ano), mailZakaznikoviHtml(servis, ano), htmlOznameni("potvrzeno", servis, r2), htmlOznameni("presunuto", servis, r2),
      htmlOznameni("zruseno", servis, r2), smsOznameni("potvrzeno", servis, r2), smsOznameni("zruseno", servis, r2),
      htmlPripominky(servis, r2, null), smsPripominky(servis, OTEVRENO, true),
      htmlZmenyServisu({ at: OTEVRENO, kdo: "zakaznik", akce: "zrusil", z: OTEVRENO, na: null, z_kdykoliv: true }, mail),
    ]) {
      expect(t).toMatch(/14\. ?(12\.|prosince)/);
      expect(t).toContain("kdykoliv");
      expect(t).not.toMatch(HODINA);
    }
  });

  it("konkrétní čas se píše jako dosud, i bez nového údaje", () => {
    for (const k of [undefined, false, null]) {
      expect(mailServisuHtml({ ...mail, preferred_kdykoliv: k })).toMatch(HODINA);
      expect(mailZakaznikoviHtml(servis, { ...mail, preferred_kdykoliv: k })).toMatch(HODINA);
      expect(smsOznameni("potvrzeno", servis, { ...r, preferred_kdykoliv: k })).toMatch(HODINA);
      expect(terminSlovy(OTEVRENO, k)).toMatch(/^pondělí 14\. prosince 2026 v 0?9:00$/);
    }
    expect(mailZakaznikoviHtml(servis, mail)).toContain("nejpozději hodinu před termínem");
  });
});

describe("změna zákazníkem", () => {
  const r = { status: "new", preferred_at: OTEVRENO, created_at: "2026-12-10T08:00:00Z", historie: [] };
  const v = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 14, h - 1, m)); // pražský čas

  it("„kdykoliv“ jde změnit do hodiny před zavřením, konkrétní čas do hodiny před ním", () => {
    expect(muzeZmenit({ ...r, preferred_kdykoliv: true }, v(12), "17:00").ok).toBe(true);
    expect(muzeZmenit({ ...r, preferred_kdykoliv: true }, v(16, 1), "17:00").ok).toBe(false);
    expect(muzeZmenit(r, v(7, 59), "17:00").ok).toBe(true);
    expect(muzeZmenit(r, v(8, 1), "17:00").ok).toBe(false);
  });

  it("nový konkrétní čas volbu zruší a stránka zákazníka ji zná", () => {
    const f = zdroj("supabase/functions/rezervace-zakaznik/index.ts");
    expect(f).toContain("zmena.preferred_kdykoliv = false");
    expect(f).toContain("!r.preferred_kdykoliv && new Date(r.preferred_at)");
    expect(zdroj("web/rezervace/rezervace.js")).toContain("terminText(r.termin, r.kdykoliv)");
  });

  it("historie změny neukáže hodinu", () => {
    const z = popisHistorie({ at: "2026-12-11T08:00:00Z", kdo: "zakaznik", akce: "presunul", z: mistne(14, 9), na: mistne(15, 14), z_kdykoliv: true });
    expect(z).toMatch(/z po 14\. 12\. kdykoliv na/);
    expect(z).toContain("14:00");
  });
});

describe("aplikace", () => {
  it("popis: den a „kdykoliv“, bez hodiny", () => {
    expect(popisTerminu(kdykoliv({ preferred_at: mistne(14, 9) }))).toBe("po 14. 12. kdykoliv");
    expect(popisTerminu(rez({ preferred_at: mistne(14, 9) }))).toContain("09:00");
    expect(popisTerminu(kdykoliv({ preferred_at: null }))).toBe("kdykoliv");
  });

  it("nekoliduje s návštěvou v čase otevření, dvě konkrétní ano", () => {
    const a = rez(), b = rez(), k = kdykoliv();
    expect(intervalRezervace(k)).toBeNull();
    const kolize = kolizeRezervaci([a, b, k]);
    expect(kolize.get(a.id)).toEqual([b.id]);
    expect(kolize.has(k.id)).toBe(false);
  });

  it("řadí se ke svému dni za konkrétní časy a „minul“ až po jeho konci", () => {
    const k = kdykoliv({ preferred_at: mistne(14, 9) });
    const odpoledne = rez({ preferred_at: mistne(14, 15) }), dalsi = rez({ preferred_at: mistne(15, 9) }), bez = rez({ preferred_at: null });
    expect(seradOtevrene([bez, dalsi, k, odpoledne]).map((x) => x.id)).toEqual([odpoledne.id, k.id, dalsi.id, bez.id]);
    expect(casTerminu(k)!).toBeGreaterThan(new Date(mistne(14, 23)).getTime());
    expect(casTerminu(k)!).toBeLessThan(new Date(mistne(15, 0)).getTime());
    const s = seradSekce({ po_terminu: [], dnes_termin: [], ceka_dil: [], ceka_zakaznik: [], k_prevzeti: [], moje: [], rezervaceNove: [], rezervace: [k, odpoledne].map((x) => mapujRezervaciDnes(x)) });
    expect(s.rezervace.map((x) => [x.id, x.kdykoliv])).toEqual([[odpoledne.id, false], [k.id, true]]);
  });

  it("zakázka z rezervace: žádné vymyšlené dokončení, den v poznámce", () => {
    expect(dokonceniZRezervace(kdykoliv())).toBeUndefined();
    expect(dokonceniZRezervace(rez())).toBe("2026-12-14T08:45:00.000Z");
    expect(poznamkaZRezervace(kdykoliv({ note: "Zazvoňte" }))).toBe("Objednán na po 14. 12. 2026 kdykoliv · Z rezervace: Zazvoňte");
    expect(poznamkaZRezervace(rez({ note: "Zazvoňte" }))).toBe("Z rezervace: Zazvoňte");
  });

  it("kalendář: odpoledne je pořád dnešní, ne po termínu, a čas je „kdykoliv“", () => {
    const konec = new Date(casTerminu(kdykoliv({ preferred_at: mistne(14, 9) }))!);
    const p: CalendarItem = {
      type: "booking", id: "k", code: "Rezervace", deviceLabel: "iPhone", issue: "—", customerName: "Z", createdAt: new Date(2026, 11, 14),
      expectedAt: konec, completedAt: null, statusKey: null, statusLabel: "Nová", isFinal: false, isClaim: false, isBooking: true, konec, celyDen: true,
    };
    const ted = new Date(2026, 11, 14, 14);
    expect(skupinyAgendy([p], ted).map((g) => g.key)).toEqual(["today"]);
    expect([...rozdelOsu([p], ted).podleDne.keys()]).toEqual(["2026-12-14"]);
    expect(casPolozky(p, konec)).toBe("kdykoliv");
    expect(casPolozky({ ...p, celyDen: false }, new Date(2026, 11, 14, 9))).toBe("09:00–23:59");
  });
});

describe("zápis a čtení volby", () => {
  const booking = zdroj("supabase/functions/public-booking/index.ts");

  it("formulář volbu posílá zvlášť a server ji ukládá jen s termínem", () => {
    expect(booking).toContain("preferred_any_time: !!preferred && !casSel.vstup.value");
    expect(booking).toContain("const kdykoliv = preferred !== null && telo.preferred_any_time === true;");
    expect(booking).toContain("preferred_kdykoliv: kdykoliv");
    // Oprava volby do deseti minut není opakované odeslání téhož.
    expect(booking).toContain('stejna.eq("preferred_kdykoliv", kdykoliv)');
  });

  it("volbu čtou všechny funkce, které zákazníkovi píšou termín", () => {
    for (const f of ["rezervace-oznameni", "rezervace-pripominka", "rezervace-zakaznik"]) {
      expect(zdroj(`supabase/functions/${f}/index.ts`), f).toContain("preferred_at, preferred_kdykoliv,");
    }
  });

  it("přesun ze starší aplikace (jen preferred_at) volbu zruší v databázi", () => {
    const m = zdroj("supabase/migrations/20270225120000_rezervace_kdykoliv.sql");
    expect(m).toContain("preferred_kdykoliv boolean not null default false");
    expect(m).toMatch(/when \(old\.preferred_kdykoliv and new\.preferred_at is distinct from old\.preferred_at\)/);
  });
});
