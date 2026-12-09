/**
 * Rychlé odpovědi v SMS chatu.
 *
 * Hlídá hlavně tři věci:
 * - rychlá odpověď se NIKDY neodešle sama: v chatu se jen vloží do pole
 *   a edge funkce automations-run pravidla „manual“ nespouští,
 * - šablony se spravují na jednom místě (pravidla automatizací), žádná
 *   paralelní tabulka,
 * - proměnné se dosadí stejně jako u automatické SMS a co doplnit nejde,
 *   uživatel uvidí („[Celková cena]“), místo tiché díry ve větě.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  dniOd,
  dosaditDoOdpovedi,
  formatAdresa,
  nahledSablony,
  promenneProSablonu,
  rychleOdpovediZPravidel,
  vlozitText,
  zkratit,
} from "./rychleOdpovedi";
import { SPECIAL_TRIGGERS, TEMPLATE_VARIABLES, TRIGGER_LABELS, describeRule, isQuickReplyRule, type AutomationRule } from "./automations";
import { draftConditions, draftToRulePayload, emptyQuickReplyDraft, quickReplyPresetDraft, validateDraft, QUICK_REPLY_PRESETS } from "../pages/Settings/Automations/helpers";

const KOREN = join(__dirname, "..", "..");
const cti = (cesta: string) => readFileSync(join(KOREN, cesta), "utf8");

function pravidlo(p: Omit<Partial<AutomationRule>, "trigger" | "action"> & { trigger: unknown; action: unknown }): AutomationRule {
  return { id: p.id ?? "r", service_id: "s", name: p.name ?? "", active: p.active ?? true, sort_order: p.sort_order ?? 0, conditions: {}, ...p } as AutomationRule;
}

const SERVIS = { nazev: "Servis Novák", telefon: "+420 777 000 111", adresa: "Dlouhá 12, 110 00 Praha" };

describe("nabídka rychlých odpovědí z pravidel", () => {
  const pravidla = [
    pravidlo({ id: "auto", name: "Hotovo", sort_order: 0, trigger: { type: "status_change", status_key: "done" }, action: { type: "sms", template: "Zakázka {{code}} je hotová." }, active: false }),
    pravidlo({ id: "r2", name: "Adresa", sort_order: 5, trigger: { type: "manual" }, action: { type: "sms", template: "Jsme na {{service_address}}." } }),
    pravidlo({ id: "r1", name: "Cena", sort_order: 2, trigger: { type: "manual" }, action: { type: "sms", template: "Oprava stojí {{total_price}} Kč." } }),
    pravidlo({ id: "vyp", name: "Vypnutá", sort_order: 1, trigger: { type: "manual" }, action: { type: "sms", template: "x" }, active: false }),
    pravidlo({ id: "mail", trigger: { type: "status_change", status_key: "done" }, action: { type: "email", subject: "a", body: "b" } }),
    pravidlo({ id: "rec", trigger: { type: "ticket_issued", after_hours: 24 }, action: { type: "review_request", review_url: "https://g.page/r/x/review", template: "Hodnoťte nás: {{review_url}}", email_subject: "", email_body: "" } }),
  ];
  const nabidka = rychleOdpovediZPravidel(pravidla);

  it("nejdřív zapnuté rychlé odpovědi v pořadí z Nastavení", () => {
    expect(nabidka.filter((o) => o.zdroj === "rucni").map((o) => o.id)).toEqual(["r1", "r2"]);
    expect(nabidka[0].id).toBe("r1");
  });

  it("vypnutá rychlá odpověď se nenabízí", () => {
    expect(nabidka.some((o) => o.id === "vyp")).toBe(false);
  });

  it("texty automatických SMS jsou v nabídce i u vypnutého pravidla, e-maily ne", () => {
    expect(nabidka.filter((o) => o.zdroj === "automatizace").map((o) => o.id)).toEqual(["auto"]);
    expect(nabidka.some((o) => o.id === "mail")).toBe(false);
  });

  it("žádost o recenzi má odkaz rovnou dosazený", () => {
    const r = nabidka.find((o) => o.zdroj === "recenze");
    expect(r?.text).toBe("Hodnoťte nás: https://g.page/r/x/review");
  });

  it("bez názvu se použije začátek textu", () => {
    const [o] = rychleOdpovediZPravidel([pravidlo({ trigger: { type: "manual" }, action: { type: "sms", template: "Dobrý den, vaše zařízení je připravené k vyzvednutí na pobočce." } })]);
    expect(o.nazev).toBe(zkratit("Dobrý den, vaše zařízení je připravené k vyzvednutí na pobočce."));
    expect(o.nazev.length).toBeLessThanOrEqual(40);
  });
});

describe("dosazení proměnných", () => {
  const zakazka = {
    code: "SN26000012",
    customer_name: "Jan Novák",
    device_brand: "Apple",
    device_model: "iPhone 13",
    status: "done",
    performed_repairs: [{ name: "Displej", price: 2000 }, { name: "Baterie", price: 490.5 }],
    discount_type: null,
    discount_value: null,
    status_changed_at: "2026-12-01T10:00:00Z",
  };

  it("číslo zakázky, zařízení, cena, stav, název a adresa servisu", () => {
    const v = promenneProSablonu({ zakazka, stavLabel: "Hotovo", servis: SERVIS });
    const { text, chybi } = dosaditDoOdpovedi(
      "Zakázka {{code}} ({{device_label}}) je ve stavu {{status}}, cena {{total_price}} Kč. {{service_name}}, {{service_address}}",
      v,
    );
    expect(text).toBe("Zakázka SN26000012 (Apple iPhone 13) je ve stavu Hotovo, cena 2 490,50 Kč. Servis Novák, Dlouhá 12, 110 00 Praha");
    expect(chybi).toEqual([]);
  });

  it("sleva se započítá stejně jako na dokladu", () => {
    const v = promenneProSablonu({ zakazka: { ...zakazka, discount_type: "percentage", discount_value: 10 }, servis: SERVIS });
    expect(v.total_price).toBe("2 241,45");
  });

  it("chybějící údaj se ukáže jako [popisek], ne prázdné místo", () => {
    const v = promenneProSablonu({ zakazka: null, servis: { ...SERVIS, adresa: "" } });
    const { text, chybi } = dosaditDoOdpovedi("Zakázka {{code}} stojí {{total_price}} Kč. {{service_address}}", v);
    expect(text).toBe("Zakázka [Číslo zakázky] stojí [Celková cena] Kč. [Adresa servisu]");
    expect(chybi).toEqual(["[Číslo zakázky]", "[Celková cena]", "[Adresa servisu]"]);
  });

  it("náhled v nabídce ukazuje čitelné popisky místo {{…}}", () => {
    expect(nahledSablony("Zakázka {{code}} je tu {{days}} dní")).toBe("Zakázka [Číslo zakázky] je tu [Počet dní] dní");
  });

  it("stejné chybějící místo se hlásí jen jednou", () => {
    const { chybi } = dosaditDoOdpovedi("{{code}} {{code}}", {});
    expect(chybi).toEqual(["[Číslo zakázky]"]);
  });

  it("dny ve stavu podle status_changed_at", () => {
    expect(dniOd("2026-12-01T10:00:00Z", new Date("2026-12-04T09:00:00Z"))).toBe("2");
    expect(dniOd(null)).toBe("");
  });

  it("každá proměnná z editoru má v chatu hodnotu", () => {
    const v = promenneProSablonu({ zakazka, servis: SERVIS });
    for (const p of TEMPLATE_VARIABLES) expect(Object.keys(v)).toContain(p.key);
  });

  it("adresa: ulice, PSČ a město; prázdné části vynechá", () => {
    expect(formatAdresa({ street: "Dlouhá 12", city: "Praha", zip: "110 00" })).toBe("Dlouhá 12, 110 00 Praha");
    expect(formatAdresa({ street: "", city: "Plzeň", zip: null })).toBe("Plzeň");
    expect(formatAdresa({})).toBe("");
  });
});

describe("vložení do pole zprávy", () => {
  it("do prázdného pole", () => {
    expect(vlozitText("", "Ahoj", 0, 0)).toEqual({ text: "Ahoj", kurzor: 4 });
  });
  it("za rozepsaný text s mezerou, nic nepřepíše", () => {
    expect(vlozitText("Dobrý den,", "zakázka je hotová.", 10, 10)).toEqual({ text: "Dobrý den, zakázka je hotová.", kurzor: 29 });
  });
  it("označený text nahradí", () => {
    expect(vlozitText("A XX B", "Y", 2, 4).text).toBe("A Y B");
  });
});

describe("správa na jednom místě (Automatizace)", () => {
  it("rychlá odpověď je pravidlo se spouštěčem manual a akcí SMS, bez podmínek", () => {
    const d = { ...emptyQuickReplyDraft("new"), name: "Test", smsTemplate: "Ahoj {{code}}" };
    expect(validateDraft(d)).toEqual([]);
    expect(draftToRulePayload(d)).toEqual({ trigger: { type: "manual" }, action: { type: "sms", template: "Ahoj {{code}}" }, conditions: {} });
    expect(draftConditions(d)).toEqual({});
  });

  it("rychlá odpověď nemůže být jiná akce než SMS", () => {
    const d = { ...emptyQuickReplyDraft("new"), actionType: "set_status" as const };
    expect(validateDraft(d)).toContain("Rychlá odpověď může být jen SMS.");
  });

  it("hotové šablony používají jen známé proměnné", () => {
    const zname = new Set(TEMPLATE_VARIABLES.map((v) => v.key));
    for (const p of QUICK_REPLY_PRESETS) {
      for (const m of p.text.matchAll(/\{\{(\w+)\}\}/g)) expect(zname.has(m[1]), `${p.id}: ${m[1]}`).toBe(true);
      expect(quickReplyPresetDraft(p.id, "x").smsTemplate).toBe(p.text);
    }
  });

  it("v obecném editoru pravidel se „manual“ nenabízí a popis je jasný", () => {
    expect(SPECIAL_TRIGGERS.has("manual")).toBe(true);
    expect(TRIGGER_LABELS.manual).toMatch(/ručně/);
    const r = pravidlo({ trigger: { type: "manual" }, action: { type: "sms", template: "x" } });
    expect(isQuickReplyRule(r)).toBe(true);
    expect(describeRule(r, (k) => k)).toBe("Rychlá odpověď v SMS chatu");
  });

  it("žádná nová tabulka šablon – čte se automation_rules", () => {
    const lib = cti("src/lib/rychleOdpovedi.ts");
    expect(lib).not.toMatch(/from\("sms_templates|from\("quick_replies|from\("rychle_odpovedi/);
    expect(cti("src/components/SmsRychleOdpovedi.tsx")).toContain("loadRules(serviceId)");
  });
});

describe("nic se neodešle samo", () => {
  it("nabídka v chatu jen vkládá text, neodesílá", () => {
    const menu = cti("src/components/SmsRychleOdpovedi.tsx");
    expect(menu).not.toMatch(/sms-send|supabaseFetch|fetch\(/);
    const chat = cti("src/components/SmsChat.tsx");
    const vlozeni = chat.slice(chat.indexOf("<SmsRychleOdpovedi"), chat.indexOf("<textarea"));
    expect(vlozeni).toContain("setInput(");
    expect(vlozeni).not.toContain("sendMessage");
  });

  it("migrace povolí „manual“ a nesmaže ani nezmění žádná data", () => {
    const m = cti("supabase/migrations/20261230110000_rychle_odpovedi_sms.sql");
    expect(m).toMatch(/'ticket_issued', 'manual'\)/);
    expect(m).not.toMatch(/^\s*(delete|update|truncate|insert)\b/im);
  });

  it("edge funkce vybírá pravidla jen podle svých spouštěčů, „manual“ nikde nespouští", () => {
    const fn = cti("supabase/functions/automations-run/index.ts");
    expect(fn).not.toMatch(/trigger\.type === "manual"/);
    // Všechny běhy filtrují konkrétní spouštěč; žádný neprochází všechna pravidla bez filtru.
    for (const m of fn.matchAll(/for \(const rule of ([^)]+)\)/g)) {
      expect(m[1], m[0]).toMatch(/filter|rules$/);
    }
    expect(fn).toContain('r.trigger.type === "status_change" && r.trigger.status_key === statusKey');
    expect(fn).toContain('r.trigger.type === "ticket_created"');
    // Plán po vydání zakládá databáze jen pro ticket_issued.
    expect(cti("supabase/migrations/20260927140000_zadost_o_recenzi.sql")).toContain("ar.trigger->>'type' = 'ticket_issued'");
  });

  it("edge funkce dosazuje adresu servisu jako aplikace", () => {
    const fn = cti("supabase/functions/automations-run/index.ts");
    expect(fn).toMatch(/service_address: \(ticket\.branch_id && ctx\.branches\.get\(ticket\.branch_id\)\?\.address\) \|\| ctx\.serviceAddress/);
  });

  it("Zakázky už neposílají SMS z klienta podle staré tabulky sms_automations", () => {
    const hook = cti("src/pages/Orders/hooks/useAutomations.ts");
    expect(hook).not.toMatch(/from\("sms_automations"\)/);
    expect(hook).not.toContain("sms-send");
    expect(hook).not.toContain("legacySmsAutomation(");
  });
});
