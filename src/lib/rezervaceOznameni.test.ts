import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  htmlOznameni,
  jeOpakovani,
  predmetOznameni,
  smsOznameni,
  stavSediKAkci,
  terminKdy,
  terminNa,
  terminSlovy,
  type ZaznamOznameni,
} from "../../supabase/functions/_shared/rezervaceOznameni";
import { kolizeRezervaci, popisOznameni, type Rezervace } from "./rezervace";

/** Oznámení zákazníkovi o potvrzení / přesunu / zrušení rezervace (B1). */
const servis = { name: "Servis <b>Test</b>", email: "servis@example.com", telefon: "777 111 222", adresa: "Hlavní 1, Plzeň" };
const data = { preferred_at: "2026-12-14T09:00:00Z", model_name: "iPhone 13 <script>", repair_name: "Výměna displeje", oprava_z_ceniku: true };

describe("šablony oznámení", () => {
  it("termín v pražském čase", () => {
    expect(terminSlovy("2026-12-14T09:00:00Z")).toBe("pondělí 14. prosince 2026 v 10:00");
  });

  it("den v týdnu je ve větě ve správném tvaru", () => {
    // 14. 12. 2026 je pondělí
    const den = (d: number) => `2026-12-${d}T09:00:00Z`;
    expect([14, 15, 16, 17, 18, 19, 20].map((d) => terminKdy(den(d)).split(" ").slice(0, 2).join(" ")))
      .toEqual(["v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu", "v neděli"]);
    expect(terminNa(den(16))).toBe("středu 16. prosince 2026 v 10:00");
    expect(htmlOznameni("potvrzeno", servis, { ...data, preferred_at: den(16) })).toContain("Těšíme se na vás ve středu 16. prosince 2026 v 10:00.");
    expect(htmlOznameni("zruseno", servis, { ...data, preferred_at: den(19) })).toContain("vaši rezervaci na sobotu 19. prosince 2026 v 10:00 jsme");
  });

  it("e-mail escapuje data a obsahuje kontakt servisu", () => {
    const html = htmlOznameni("potvrzeno", servis, data);
    expect(html).toContain("potvrzujeme vaši rezervaci");
    expect(html).toContain("iPhone 13 &lt;script&gt;");
    expect(html).toContain("Servis &lt;b&gt;Test&lt;/b&gt;");
    expect(html).toContain("tel. 777 111 222");
    expect(html).not.toContain("<script>");
  });

  it("ručně napsaná oprava (ne z ceníku) se do e-mailu nedostane", () => {
    const html = htmlOznameni("presunuto", servis, { ...data, repair_name: "kup si to na podvod.cz", oprava_z_ceniku: false });
    expect(html).not.toContain("podvod.cz");
    expect(html).toContain("termín vaší rezervace se změnil");
  });

  it("zrušení: omluva, bez tabulky zařízení", () => {
    const html = htmlOznameni("zruseno", servis, data);
    expect(html).toContain("museli zrušit");
    expect(html).not.toContain("Zařízení");
    expect(predmetOznameni("zruseno", servis)).toBe("Servis <b>Test</b>: rezervace zrušena");
  });

  it("SMS je krátká, s názvem servisu a termínem", () => {
    const t = smsOznameni("potvrzeno", servis, data);
    expect(t).toBe("Servis <b>Test</b>: potvrzujeme vaši rezervaci na po 14. 12. v 10:00. Těšíme se na vás.");
    expect(smsOznameni("zruseno", { ...servis, telefon: null }, { ...data, preferred_at: null })).toBe("Servis <b>Test</b>: vaši rezervaci jsme museli zrušit, omlouváme se. Jiný termín domluvíme rádi.");
  });
});

describe("pojistky oznámení", () => {
  it("oznámení musí sedět ke stavu rezervace", () => {
    expect(stavSediKAkci("potvrzeno", "confirmed")).toBe(true);
    expect(stavSediKAkci("potvrzeno", "new")).toBe(false);
    expect(stavSediKAkci("zruseno", "cancelled")).toBe(true);
    expect(stavSediKAkci("zruseno", "confirmed")).toBe(false);
    expect(stavSediKAkci("presunuto", "new")).toBe(true);
    expect(stavSediKAkci("presunuto", "converted")).toBe(false);
  });

  it("stejné oznámení do 2 minut se neposílá znovu", () => {
    const ted = new Date("2026-12-10T10:00:00Z");
    const h: ZaznamOznameni[] = [{ akce: "potvrzeno", at: "2026-12-10T09:59:00Z", termin: "x", email: "odeslano", sms: "nepozadano" }];
    expect(jeOpakovani(h, "potvrzeno", "x", ted)).toBe(true);
    expect(jeOpakovani(h, "potvrzeno", "y", ted)).toBe(false);
    expect(jeOpakovani(h, "zruseno", "x", ted)).toBe(false);
    expect(jeOpakovani(h, "potvrzeno", "x", new Date("2026-12-10T10:05:00Z"))).toBe(false);
  });

  it("edge funkce: členství, stav, pojistka e-mailů, SMS jen přes sms-send", () => {
    const f = readFileSync("supabase/functions/rezervace-oznameni/index.ts", "utf8");
    expect(f).toMatch(/mfaChybi\(req, userRes\.user\)/);
    expect(f).toContain('from("service_memberships")');
    expect(f).toContain("zamceniServisu(svc, r.service_id, userId)");
    expect(f.indexOf("stavSediKAkci(akce, r.status)")).toBeLessThan(f.indexOf("resendFetch("));
    expect(f).toContain('druh: "rezervace"');
    expect(f).toContain("/functions/v1/sms-send");
    expect(f).not.toMatch(/api\.twilio\.com/);
    // Text se od klienta nebere.
    expect(f).not.toMatch(/telo\.(text|body|zprava|subject)/);
  });
});

describe("popisOznameni a kolize", () => {
  const z = (p: Partial<ZaznamOznameni>): ZaznamOznameni => ({ akce: "potvrzeno", at: "2026-12-10T09:00:00Z", termin: null, email: "nepozadano", sms: "nepozadano", ...p });
  it("srozumitelně říká, kudy zákazník zprávu dostal", () => {
    expect(popisOznameni(z({ email: "odeslano", sms: "odeslano" })).text).toMatch(/^Zákazník dostal potvrzení e-mailem a SMS · /);
    expect(popisOznameni(z({ email: "odeslano" })).ok).toBe(true);
    const nic = popisOznameni(z({ sms: "bez_souhlasu", pozn: "SMS neodešla: zákazník nemá souhlas se servisními SMS." }));
    expect(nic.ok).toBe(false);
    expect(nic.text).toContain("nemá souhlas");
    expect(popisOznameni(z({ akce: "zruseno" })).text).toMatch(/zrušení neposílalo/);
  });

  const r = (id: string, at: string | null, status: Rezervace["status"] = "new", duration: number | null = null): Rezervace => ({
    id, service_id: "s", status, customer_name: id, customer_phone: "1", customer_email: null, device_label: "x", repair_name: null,
    repair_id: null, repair_ids: null, model_name: null, price_estimate: null, duration_min: duration, note: null, preferred_at: at,
    ticket_id: null, created_at: "2026-12-01T00:00:00Z",
  });
  it("kolize jen mezi otevřenými rezervacemi s překryvem", () => {
    const k = kolizeRezervaci([
      r("a", "2026-12-14T09:00:00Z", "new", 90),
      r("b", "2026-12-14T10:00:00Z"),
      r("c", "2026-12-14T10:30:00Z", "confirmed"),
      r("d", "2026-12-14T10:00:00Z", "cancelled"),
      r("e", null),
    ]);
    expect(k.get("a")).toEqual(["b"]);
    expect(k.get("b")).toEqual(["a"]);
    expect(k.has("c")).toBe(false);
    expect(k.has("d")).toBe(false);
  });
});
