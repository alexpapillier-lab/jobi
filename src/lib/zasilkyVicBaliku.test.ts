/** Zásilka z víc balíků a dvojí objednání přepravy. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stavVsechBaliku } from "../../supabase/functions/_shared/ppl";

const b = (status: string | null, at: string | null = null, text: string | null = status) => ({ status, text, at });

describe("stav zásilky z víc balíků", () => {
  it("doručeno až po všech balících, s časem posledního", () => {
    expect(stavVsechBaliku([b("delivered", "2026-12-01"), b("in_transit")], 2)).toMatchObject({ status: "in_transit", text: "Doručeno 1 z 2 balíků" });
    expect(stavVsechBaliku([b("delivered", "2026-12-03"), b("delivered", "2026-12-01")], 2)).toMatchObject({ status: "delivered", at: "2026-12-03" });
  });
  it("balík, o kterém dopravce neodpověděl, ještě doručený není", () => {
    expect(stavVsechBaliku([b("delivered", "2026-12-01")], 2)?.status).toBe("in_transit");
  });
  it("jeden balík beze změny", () => {
    for (const s of ["created", "in_transit", "delivered", "cancelled"]) expect(stavVsechBaliku([b(s)], 1)?.status).toBe(s);
    expect(stavVsechBaliku([], 1)).toBeNull();
  });
  it("stornovaný balík nebrání doručení zbytku", () => {
    expect(stavVsechBaliku([b("cancelled"), b("delivered", "2026-12-01")], 2)?.status).toBe("delivered");
    expect(stavVsechBaliku([b("cancelled"), b("cancelled")], 2)?.status).toBe("cancelled");
  });
});

it("DPD: místo se zabere před voláním dopravce", () => {
  const f = readFileSync("supabase/functions/zasilka-dpd/index.ts", "utf8");
  expect(f.indexOf('.from("ticket_shipment_dpd").insert(')).toBeGreaterThan(-1);
  expect(f.indexOf('.from("ticket_shipment_dpd").insert(')).toBeLessThan(f.indexOf('dpdFetch(dpd, "/shipments"'));
});

it("PPL: přerušené založení jde zrušit", () => {
  const f = readFileSync("supabase/functions/zasilka-ppl/index.ts", "utf8");
  const zrusit = f.slice(f.indexOf("async function zrusit("));
  expect(zrusit.indexOf("!o.batch_id")).toBeGreaterThan(-1);
  expect(zrusit.indexOf("!o.batch_id")).toBeLessThan(zrusit.indexOf("ucetPpl("));
});

it("hromadné sledování bere nejdéle nesledované a staré štítky vynechá", () => {
  for (const d of ["dpd", "ppl"]) {
    const f = readFileSync(`supabase/functions/zasilka-${d}/index.ts`, "utf8");
    const vse = f.slice(f.indexOf("async function sledovatVse("), f.indexOf(".limit(200)"));
    expect(vse).toContain('.order("tracking_at", { ascending: true, nullsFirst: true })');
    expect(vse).toContain("created_at.gte.");
  }
});

it("neověřená přeprava u druhého dopravce objednávku zastaví dřív, než se zavolá dopravce", () => {
  for (const [d, chyba, volani] of [["dpd", "if (chybaPpl) throw", 'dpdFetch(dpd, "/shipments"'], ["ppl", "if (chybaDpd) throw", '"/shipment/batch", {']]) {
    const f = readFileSync(`supabase/functions/zasilka-${d}/index.ts`, "utf8");
    const vytvorit = f.slice(f.indexOf("async function vytvorit("));
    expect(vytvorit.indexOf(chyba), d).toBeGreaterThan(-1);
    expect(vytvorit.indexOf(chyba), d).toBeLessThan(vytvorit.indexOf(volani));
  }
});

it("DPD: neuložené zrušení se nevydává za hotové", () => {
  const f = readFileSync("supabase/functions/zasilka-dpd/index.ts", "utf8");
  expect(f.slice(f.indexOf("async function zrusit("))).toContain("Svoz je u DPD zrušený, ale nepodařilo se to uložit.");
});
