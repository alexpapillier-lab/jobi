/**
 * Platnost a zneplatnění odkazu do zákaznického portálu
 * (migrace 20270105090000_portal_platnost_a_rozhodnuti.sql).
 *
 * Databázovou část (trigger, RPC, ochrana rozhodnutí) testuje
 * supabase/tests/portal_platnost_a_rozhodnuti.sql. Tady je klient a pár
 * pojistek nad zdrojákem migrace, které se v SQL testu hlídají špatně.
 *
 * Bez sítě: klient Supabase je podvržený a jen zaznamenává volání RPC.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const volani: Array<{ fn: string; args: unknown }> = [];
let odpoved: { data: unknown; error: unknown } = { data: null, error: null };

vi.mock("./supabaseClient", () => ({
  supabase: {
    rpc: async (fn: string, args: unknown) => {
      volani.push({ fn, args });
      return odpoved;
    },
  },
}));

const { odkazPortaluVyprsel, mapPortalTicketFields, revokePortalToken, PORTAL_TICKET_COLUMNS, PORTAL_EVENT_LABELS } = await import("./portal");

const MIGRACE = readFileSync(
  join(__dirname, "..", "..", "supabase", "migrations", "20270105090000_portal_platnost_a_rozhodnuti.sql"),
  "utf8",
);

beforeEach(() => {
  volani.length = 0;
  odpoved = { data: null, error: null };
});

describe("odkazPortaluVyprsel", () => {
  const ted = new Date("2027-01-10T12:00:00.000Z");
  it("bez data platí (otevřená zakázka)", () => {
    expect(odkazPortaluVyprsel(undefined, ted)).toBe(false);
  });
  it("datum v minulosti = vypršel, v budoucnu = platí", () => {
    expect(odkazPortaluVyprsel("2027-01-10T11:59:59.000Z", ted)).toBe(true);
    expect(odkazPortaluVyprsel("2027-04-10T12:00:00.000Z", ted)).toBe(false);
  });
  it("nesmysl v datu odkaz nezavře", () => {
    expect(odkazPortaluVyprsel("není datum", ted)).toBe(false);
  });
});

describe("portálová pole zakázky", () => {
  it("načítá se i platnost odkazu", () => {
    expect(PORTAL_TICKET_COLUMNS).toContain("portal_token_expires_at");
    expect(mapPortalTicketFields({ portal_token_expires_at: "2027-04-01T10:00:00.000Z" }).portalTokenExpiresAt)
      .toBe("2027-04-01T10:00:00.000Z");
    // Znovu otevřená zakázka: platnost zmizí a nesmí zůstat stará hodnota.
    const pole = mapPortalTicketFields({ portal_token_expires_at: null });
    expect("portalTokenExpiresAt" in pole).toBe(true);
    expect(pole.portalTokenExpiresAt).toBeUndefined();
  });
  it("událost zneplatnění má popis", () => {
    expect(PORTAL_EVENT_LABELS.link_revoked).toMatch(/zneplatněn/);
  });
});

describe("revokePortalToken", () => {
  it("volá RPC portal_zneplatnit_odkaz a vrátí nový token", async () => {
    odpoved = { data: "novy-token", error: null };
    await expect(revokePortalToken("t-1")).resolves.toBe("novy-token");
    expect(volani).toEqual([{ fn: "portal_zneplatnit_odkaz", args: { p_ticket_id: "t-1" } }]);
  });
  it("chybu serveru (chybějící oprávnění) předá dál", async () => {
    odpoved = { data: null, error: { message: "Odkaz může zneplatnit jen člen s oprávněním upravovat zakázky." } };
    await expect(revokePortalToken("t-1")).rejects.toMatchObject({ message: /oprávněním/ });
  });
});

describe("pojistky v migraci", () => {
  /* BEFORE triggery běží podle abecedy. Kdyby trigger platnosti běžel před
     kontrolou oprávnění, viděla by kontrola změnu platnosti a technikovi,
     který smí jen přepínat stav, by uzavření zakázky odmítla. */
  it("trigger platnosti běží až po kontrole oprávnění a po datu uzavření", () => {
    const nazev = MIGRACE.match(/create trigger (trg_tickets_portal_platnost)/)?.[1];
    expect(nazev).toBe("trg_tickets_portal_platnost");
    expect(nazev! > "trg_enforce_ticket_basic_update_permissions").toBe(true);
    expect(nazev! > "trg_tickets_completed_at").toBe(true);
  });
  it("doplnění starých zakázek nechá aspoň 30 dní", () => {
    expect(MIGRACE).toMatch(/greatest\([\s\S]*now\(\) \+ interval '30 days'\)/);
    expect(MIGRACE).toMatch(/alter table public\.tickets disable trigger user;[\s\S]*alter table public\.tickets enable trigger user;/);
  });
  it("servis smí do událostí zapsat jen link_sent a quote_sent", () => {
    expect(MIGRACE).toMatch(/type in \('link_sent', 'quote_sent'\)/);
  });
  it("platnost odkazu do historie zakázky nejde", () => {
    expect(MIGRACE).toMatch(/c_skip constant text\[\] := array\[[\s\S]*'portal_token_expires_at'[\s\S]*\];/);
  });
});
