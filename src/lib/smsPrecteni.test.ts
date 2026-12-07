/**
 * Přečtení SMS konverzace: zapisuje se JEN příchozí nepřečtené zprávy jedné
 * konverzace a o přečtení se dozví všechny odznaky (menu, seznam zakázek,
 * detail, SMS chaty) – i bez realtime UPDATE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  UDALOST_SMS_PRECTENO,
  chatJeVidet,
  maNeprectenePrichozi,
  naSmsPrecteno,
  oznacKonverzaciPrectenou,
  type KlientPrecteni,
  type SmsPrectenoDetail,
} from "./smsPrecteni";

type Zprava = { id: string; conversation_id: string; direction: "inbound" | "outbound"; read_at: string | null };

/** Malá „databáze“: update se vyhodnotí přesně podle filtrů, které klient poslal. */
function klient(zpravy: Zprava[], chyba: unknown = null) {
  const volani: Array<{ hodnoty: unknown; filtry: Array<[string, unknown]> }> = [];
  const c = {
    from(tabulka: string) {
      expect(tabulka).toBe("sms_messages");
      return {
        update(hodnoty: { read_at: string }) {
          const filtry: Array<[string, unknown]> = [];
          volani.push({ hodnoty, filtry });
          const q = {
            eq(s: string, h: unknown) { filtry.push([s, h]); return q; },
            is(s: string, h: unknown) { filtry.push([`${s} is`, h]); return q; },
            select() {
              if (chyba) return Promise.resolve({ data: null, error: chyba });
              const zasah = zpravy.filter((z) =>
                filtry.every(([s, h]) => (s.endsWith(" is") ? z[s.slice(0, -3) as keyof Zprava] === h : z[s as keyof Zprava] === h))
              );
              for (const z of zasah) z.read_at = hodnoty.read_at;
              return Promise.resolve({ data: zasah.map((z) => ({ id: z.id })), error: null });
            },
          };
          return q;
        },
      };
    },
  };
  return { client: c as unknown as KlientPrecteni, volani };
}

let okno: EventTarget;
beforeEach(() => {
  okno = new EventTarget();
  vi.stubGlobal("window", okno);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("označení konverzace jako přečtené", () => {
  const data = (): Zprava[] => [
    { id: "a1", conversation_id: "A", direction: "inbound", read_at: null },
    { id: "a2", conversation_id: "A", direction: "inbound", read_at: "2026-12-01T10:00:00Z" },
    { id: "a3", conversation_id: "A", direction: "outbound", read_at: null },
    { id: "b1", conversation_id: "B", direction: "inbound", read_at: null },
  ];

  it("označí jen příchozí nepřečtené zprávy otevřené konverzace", async () => {
    const zpravy = data();
    const { client, volani } = klient(zpravy);
    const r = await oznacKonverzaciPrectenou(client, "A", new Date("2026-12-07T15:00:00Z"));
    expect(r).toEqual({ ok: true, pocet: 1 });
    expect(volani[0].filtry).toEqual([["conversation_id", "A"], ["direction", "inbound"], ["read_at is", null]]);
    expect(zpravy.find((z) => z.id === "a1")?.read_at).toBe("2026-12-07T15:00:00.000Z");
    // Už přečtená zpráva si ponechá původní čas, odchozí se nemění.
    expect(zpravy.find((z) => z.id === "a2")?.read_at).toBe("2026-12-01T10:00:00Z");
    expect(zpravy.find((z) => z.id === "a3")?.read_at).toBe(null);
  });

  it("otevření jedné konverzace neoznačí ostatní", async () => {
    const zpravy = data();
    await oznacKonverzaciPrectenou(klient(zpravy).client, "A");
    expect(zpravy.find((z) => z.id === "b1")?.read_at).toBe(null);
  });

  it("ohlásí přečtení všem odznakům (i když nebylo co označit)", async () => {
    const prijato: SmsPrectenoDetail[] = [];
    const odhlas = naSmsPrecteno((d) => prijato.push(d));
    const zpravy = data();
    await oznacKonverzaciPrectenou(klient(zpravy).client, "A");
    await oznacKonverzaciPrectenou(klient(zpravy).client, "A");
    expect(prijato).toEqual([{ conversationId: "A", pocet: 1 }, { conversationId: "A", pocet: 0 }]);
    odhlas();
    await oznacKonverzaciPrectenou(klient(zpravy).client, "B");
    expect(prijato).toHaveLength(2);
  });

  it("při chybě zápisu nic neohlásí – odznak nesmí zhasnout, když DB nic nezapsala", async () => {
    const prijato: SmsPrectenoDetail[] = [];
    const odhlas = naSmsPrecteno((d) => prijato.push(d));
    const r = await oznacKonverzaciPrectenou(klient(data(), { message: "RLS" }).client, "A");
    expect(r.ok).toBe(false);
    expect(prijato).toHaveLength(0);
    odhlas();
  });

  it("událost má stálé jméno (poslouchá ji víc míst aplikace)", () => {
    expect(UDALOST_SMS_PRECTENO).toBe("jobi:sms-precteno");
  });
});

describe("kdy otevřený chat označí novou zprávu", () => {
  it("jen když je okno vidět", () => {
    expect(chatJeVidet({ visibilityState: "visible" })).toBe(true);
    expect(chatJeVidet({ visibilityState: "hidden" })).toBe(false);
    expect(chatJeVidet(undefined)).toBe(true);
  });
  it("pozná nepřečtenou příchozí zprávu v seznamu", () => {
    expect(maNeprectenePrichozi([{ direction: "inbound", read_at: null }])).toBe(true);
    expect(maNeprectenePrichozi([{ direction: "inbound", read_at: "x" }, { direction: "outbound", read_at: null }])).toBe(false);
  });
});

describe("pojistky ve zdrojácích: všechny odznaky se přepočítají", () => {
  const zdroj = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
  it("chat označuje přes sdílenou funkci, i zprávu, která přijde do otevřeného chatu", () => {
    const s = zdroj("components/SmsChat.tsx");
    expect(s).toContain("oznacKonverzaciPrectenou(");
    expect(s).not.toMatch(/update\(\{\s*read_at/);
    // Realtime INSERT příchozí zprávy do otevřeného chatu → označit.
    expect(s).toMatch(/row\.direction === "inbound"[^\n]*oznacPrectene|oznacPrectene\(conversationId\)/);
    expect(s).toContain("visibilitychange");
  });
  it.each([
    ["hooks/useGlobalSmsUnreadCount.ts"],
    ["pages/Orders/hooks/useSmsNeprecteneDetailu.ts"],
    ["pages/Orders/hooks/useSmsNeprecteneSeznamu.ts"],
    ["pages/SmsChatsPage.tsx"],
  ])("%s poslouchá přečtení", (p) => {
    expect(zdroj(p)).toContain("naSmsPrecteno(");
  });
  it("detail i SMS chaty reagují na novou příchozí SMS (realtime INSERT)", () => {
    for (const p of ["pages/Orders/hooks/useSmsNeprecteneDetailu.ts", "pages/SmsChatsPage.tsx"]) {
      expect(zdroj(p), p).toMatch(/event: "INSERT", schema: "public", table: "sms_messages"/);
    }
  });
});
