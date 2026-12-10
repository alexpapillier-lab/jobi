/**
 * Podmínka automatizací „Jen podle způsobu předání“.
 *
 * Servis iSwap nechce platit SMS „připraveno k vyzvednutí“ u zakázek, které
 * přišly poštou a poštou se vrací. Způsob předání je na zakázce volný text
 * (z Nastavení, z webové objednávky, ručně napsaný), proto se převádí na
 * druh. Chyba tady znamená buď zbytečnou SMS, nebo – horší – zákazníka
 * u pultu, kterému nikdo nedá vědět. Proto nevyplněné a nerozpoznané = osobně.
 *
 * Testuje se sdílený kód ze `supabase/functions/_shared/zpusobPredani.ts`
 * (stejný běží v edge funkci automations-run) a převod v editoru pravidel.
 */
import { describe, it, expect } from "vitest";
import { druhPredani, duvodMimoPredani, normalizujDruhyPredani, predaniPlatiProAkci } from "./automations";
import { predaniZObjednavky } from "../../supabase/functions/_shared/zpusobPredani";
import { draftConditions, emptyDraft, ruleToDraft, validateDraft } from "../pages/Settings/Automations/helpers";
import type { AutomationRule } from "./automations";

describe("druh předání z textu zakázky", () => {
  it.each([
    ["Poštou", "posta"],
    ["Pomocí poštovní zásilky", "posta"],
    ["Poštou – DPD", "posta"],
    ["poštou", "posta"],
    ["POSTOU", "posta"],
    ["Zásilkovna", "posta"],
    ["Balíkovna", "posta"],
    ["PPL", "posta"],
    ["Na poštu", "posta"],
    ["Kurýr", "kuryr"],
    ["Svoz kurýrem", "kuryr"],
    ["Kurýrem DPD", "kuryr"],
    ["Osobně", "osobne"],
    ["Osobně na pobočce", "osobne"],
    ["Osobně – přivezl kurýr firmy", "osobne"],
  ] as const)("„%s“ → %s", (text, druh) => {
    expect(druhPredani(text)).toBe(druh);
  });

  it("nevyplněný způsob předání je osobní", () => {
    expect(druhPredani(null)).toBe("osobne");
    expect(druhPredani(undefined)).toBe("osobne");
    expect(druhPredani("")).toBe("osobne");
    expect(druhPredani("   ")).toBe("osobne");
  });

  it("nerozpoznaný vlastní text je osobní, ne pošta", () => {
    expect(druhPredani("Přes recepci")).toBe("osobne");
    expect(druhPredani("Postupně po částech")).toBe("osobne");
  });
});

describe("vyhodnocení podmínky", () => {
  it("bez nastavené podmínky projde všechno", () => {
    expect(duvodMimoPredani(undefined, "Poštou")).toBeNull();
    expect(duvodMimoPredani([], "Poštou")).toBeNull();
    expect(duvodMimoPredani("osobne", "Poštou")).toBeNull();
  });

  it("jen osobně: pošta a kurýr se přeskočí s čitelným důvodem", () => {
    expect(duvodMimoPredani(["osobne"], "Osobně")).toBeNull();
    expect(duvodMimoPredani(["osobne"], null)).toBeNull();
    expect(duvodMimoPredani(["osobne"], "Poštou – DPD")).toBe(
      "Způsob předání „Poštou – DPD“ (poštou / zásilkou) – pravidlo platí jen pro: osobně",
    );
    expect(duvodMimoPredani(["osobne"], "Kurýr")).toMatch(/„Kurýr“ \(kurýrem\)/);
  });

  it("jen pošta: nevyplněné předání se bere jako osobní a přeskočí se", () => {
    expect(duvodMimoPredani(["posta"], "")).toBe("Způsob předání nevyplněný – pravidlo platí jen pro: poštou / zásilkou");
  });

  it("neznámé hodnoty v uložené podmínce se ignorují", () => {
    expect(normalizujDruhyPredani(["kuryr", "nesmysl", "osobne", 3])).toEqual(["osobne", "kuryr"]);
    expect(duvodMimoPredani(["nesmysl"], "Poštou")).toBeNull();
  });

  it("týká se jen SMS a e-mailu", () => {
    expect(predaniPlatiProAkci("sms")).toBe(true);
    expect(predaniPlatiProAkci("email")).toBe(true);
    for (const a of ["set_status", "add_fee", "notify", "review_request"]) expect(predaniPlatiProAkci(a)).toBe(false);
  });
});

describe("editor pravidla", () => {
  const zakladni = () => ({ ...emptyDraft("ready"), smsTemplate: "Hotovo" });

  it("vypnutá podmínka se neukládá", () => {
    expect(draftConditions(zakladni())).not.toHaveProperty("handoff_kind");
  });

  it("zapnutá podmínka uloží vybrané druhy", () => {
    const d = { ...zakladni(), handoffFilter: true, handoffKinds: ["kuryr", "osobne"] as const };
    expect(draftConditions({ ...d, handoffKinds: [...d.handoffKinds] }).handoff_kind).toEqual(["osobne", "kuryr"]);
  });

  it("u akcí, které zákazníkovi nepíšou, se podmínka neukládá", () => {
    const d = { ...zakladni(), actionType: "notify" as const, notifyMessage: "X", handoffFilter: true };
    expect(draftConditions(d)).not.toHaveProperty("handoff_kind");
  });

  it("zapnutá podmínka bez vybraného druhu nejde uložit", () => {
    expect(validateDraft({ ...zakladni(), handoffFilter: true, handoffKinds: [] })).toContain(
      "Vyberte aspoň jeden způsob předání, nebo podmínku vypněte.",
    );
  });

  it("uložené pravidlo se do editoru načte zpátky", () => {
    const rule: AutomationRule = {
      id: "r", service_id: "s", name: "Připraveno", active: true, sort_order: 0,
      trigger: { type: "status_change", status_key: "ready" },
      action: { type: "sms", template: "Hotovo" },
      conditions: { handoff_kind: ["osobne"] },
    };
    const d = ruleToDraft(rule, "ready");
    expect(d.handoffFilter).toBe(true);
    expect(d.handoffKinds).toEqual(["osobne"]);
    expect(ruleToDraft({ ...rule, conditions: {} }, "ready").handoffFilter).toBe(false);
  });
});

describe("doprava z webové objednávky", () => {
  it("zásilka přepravcem se svozem kurýrem je pošta, ne kurýr", () => {
    expect(druhPredani("Poštou – DPD – svoz kurýrem")).toBe("posta");
    expect(druhPredani("Prostřednictvím kurýra po Praze")).toBe("kuryr");
  });

  it("text dopravy se převede na způsob předání bez zdvojení", () => {
    expect(predaniZObjednavky("")).toBe("");
    expect(predaniZObjednavky("Osobně")).toBe("Osobně");
    expect(predaniZObjednavky("Poštou")).toBe("Poštou");
    expect(predaniZObjednavky("DPD – svoz kurýrem")).toBe("Poštou – DPD – svoz kurýrem");
    expect(predaniZObjednavky("Zásilkovna")).toBe("Poštou – Zásilkovna");
    expect(predaniZObjednavky("Prostřednictvím kurýra po Praze")).toBe("Prostřednictvím kurýra po Praze");
  });
});
