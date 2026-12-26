import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import en from "../i18n/en.json";
import { duvodMimoPredani } from "../../supabase/functions/_shared/zpusobPredani";
import * as jazykModul from "../i18n/jazyk";
import { nastavSlovnikProTest } from "../i18n/preklad";
import { detailBehu, SABLONY_BEHU, VETY_BEHU } from "./prubehAutomatizaci";
import { automatickyNazev, describeRule, nazevPravidla, type AutomationRule } from "./automations";

const anglicky = () => { nastavSlovnikProTest(en as Record<string, string>); vi.spyOn(jazykModul, "jazyk").mockReturnValue("en"); };
afterEach(() => { nastavSlovnikProTest(null); vi.restoreAllMocks(); });

describe("historie automatizací", () => {
  it("všechny věty server opravdu píše", () => {
    const server = ["automations-run/index.ts", "_shared/recenze.ts", "_shared/zpusobPredani.ts"].map((s) => readFileSync(`supabase/functions/${s}`, "utf8")).join("\n");
    for (const v of VETY_BEHU) expect(server, v).toContain(v);
    // U šablon stačí začátek věty před první proměnnou; způsob předání skládá funkce, ta se zkouší níž.
    for (const v of SABLONY_BEHU.filter((x) => !x.startsWith("Způsob předání"))) expect(server, v).toContain(v.split("{")[0].replace(/ $/, ""));
  });
  it("česky se text nemění", () => {
    expect(detailBehu("event:5 Zákazník nemá telefon")).toBe("event:5 Zákazník nemá telefon");
    expect(detailBehu(null)).toBeNull();
  });
  it("anglicky přeloží i vnořené části, neznámý text nechá", () => {
    anglicky();
    expect(detailBehu("event:5 Zákazník nemá telefon")).toBe("event:5 The customer has no phone number");
    expect(detailBehu("Stav „A“ → „B“ – díly odečtené ze skladu (2)")).toBe("Status “A” → “B” – parts taken from stock (2)");
    expect(detailBehu(duvodMimoPredani(["posta"], null))).toBe("No check-in method – the rule is only for: by post / parcel");
    expect(detailBehu(duvodMimoPredani(["osobne", "kuryr"], "Balík"))).toBe("Check-in method “Balík” (by post / parcel) – the rule is only for: in person, by courier");
    expect(detailBehu("Žádost o recenzi – SMS na +420 (SM1)")).toBe("Review request – SMS to +420 (SM1)");
    expect(detailBehu("Twilio: něco")).toBe("Twilio: něco");
  });
});

describe("název doplněný pravidlu bez názvu", () => {
  const pravidlo = (name: string): AutomationRule => ({ id: "1", service_id: "s", name, active: true, sort_order: 0, trigger: { type: "status_change", status_key: "k" }, action: { type: "sms", template: "x" }, conditions: {} });
  it("ukládá se česky a v angličtině se ukáže anglicky; vlastní název zůstane", () => {
    const cesky = "Zakázka se přepne do stavu „k“ → Poslat SMS zákazníkovi";
    anglicky();
    expect(automatickyNazev(pravidlo(""), (k) => k)).toBe(cesky);
    expect(nazevPravidla(pravidlo(cesky), (k) => k)).toBe(describeRule(pravidlo(""), (k) => k));
    expect(nazevPravidla(pravidlo("Moje"), (k) => k)).toBe("Moje");
  });
});
