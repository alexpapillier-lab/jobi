import { describe, expect, it } from "vitest";
import {
  casVSeznamu,
  chybiFunkce,
  filtrujPrehled,
  inicialy,
  nactiNeprecteneCelkem,
  nactiSmsPrehled,
  nahledZpravy,
  nazevDne,
  posledniNedorucena,
  stavSmsText,
  telefonCitelne,
  telefonKratce,
  type KlientPrehledu,
  type SmsPrehledRadek,
} from "./smsPrehled";
import { hlaskaPrilisDlouha } from "./smsNahled";
import { popisStavuSms } from "../../supabase/functions/_shared/smsDorucenky";
import { hlaskaPrilisDlouha as hlaskaServeru, type RozborSms } from "../../supabase/functions/_shared/sms";
import { nastavSlovnikProTest } from "../i18n/preklad";
import en from "../i18n/en.json";

const radek = (r: Partial<SmsPrehledRadek>): SmsPrehledRadek => ({
  id: "k1",
  customer_phone: "+420700000101",
  customer_name: null,
  ticket_id: null,
  updated_at: "2026-12-10T10:00:00Z",
  archived: false,
  zobrazene_jmeno: null,
  customer_id: null,
  ticket_code: null,
  ticket_status: null,
  ticket_zarizeni: null,
  posledni_text: null,
  posledni_smer: null,
  posledni_at: null,
  posledni_stav: null,
  posledni_chyba: null,
  neprectene: 0,
  ...r,
});

describe("casVSeznamu", () => {
  const ted = new Date(2026, 11, 10, 15, 0); // čtvrtek 10. 12. 2026
  it("dnes čas, včera slovo, v týdnu den, letos datum, jinak s rokem", () => {
    expect(casVSeznamu(new Date(2026, 11, 10, 9, 5).toISOString(), ted)).toBe("09:05");
    expect(casVSeznamu(new Date(2026, 11, 9, 23, 0).toISOString(), ted)).toBe("včera");
    expect(casVSeznamu(new Date(2026, 11, 7, 12, 0).toISOString(), ted)).toBe("Po");
    expect(casVSeznamu(new Date(2026, 10, 2, 12, 0).toISOString(), ted)).toBe("2. 11.");
    expect(casVSeznamu(new Date(2025, 10, 2, 12, 0).toISOString(), ted)).toBe("2. 11. 2025");
    expect(casVSeznamu(null, ted)).toBe("");
  });
});

describe("nahledZpravy", () => {
  it("odchozí s „Vy:“, víc mezer v jednu, dlouhá se zkrátí", () => {
    expect(nahledZpravy({ posledni_text: "Hotovo\n\nmůžete  přijít", posledni_smer: "outbound" })).toBe("Vy: Hotovo můžete přijít");
    expect(nahledZpravy({ posledni_text: "x".repeat(200), posledni_smer: "inbound" }, 10)).toBe(`${"x".repeat(9)}…`);
    expect(nahledZpravy({ posledni_text: null, posledni_smer: null })).toBe("");
    expect(nahledZpravy({ posledni_text: "Zmeškaný hovor", posledni_smer: "inbound", posledni_druh: "hovor" })).toBe("Zmeškaný hovor");
    expect(nahledZpravy({ posledni_text: "Zmeškaný hovor", posledni_smer: "inbound", posledni_druh: "sms" }, 5)).toBe("Zmeš…");
  });
});

describe("posledniNedorucena", () => {
  it("jen odchozí s nedoručeným nebo zrušeným stavem", () => {
    expect(posledniNedorucena({ posledni_smer: "outbound", posledni_stav: "undelivered", posledni_chyba: "30003" })).toBe(true);
    expect(posledniNedorucena({ posledni_smer: "outbound", posledni_stav: "delivered", posledni_chyba: null })).toBe(false);
    expect(posledniNedorucena({ posledni_smer: "inbound", posledni_stav: "failed", posledni_chyba: null })).toBe(false);
  });
});

describe("filtrujPrehled", () => {
  const radky = [
    radek({ id: "a", zobrazene_jmeno: "Jana Králová", ticket_code: "Z-2041", posledni_text: "Můžu si telefon vyzvednout?" }),
    radek({ id: "b", zobrazene_jmeno: "Tomáš Malý", customer_phone: "+420700000202", ticket_zarizeni: "iPhone 13" }),
  ];
  it("jméno bez diakritiky, kód zakázky, zařízení, text zprávy", () => {
    expect(filtrujPrehled(radky, "kralova").map((r) => r.id)).toEqual(["a"]);
    expect(filtrujPrehled(radky, "z-2041").map((r) => r.id)).toEqual(["a"]);
    expect(filtrujPrehled(radky, "iphone").map((r) => r.id)).toEqual(["b"]);
    expect(filtrujPrehled(radky, "vyzvednout").map((r) => r.id)).toEqual(["a"]);
  });
  it("telefon i s mezerami a bez předvolby; více slov = všechna", () => {
    expect(filtrujPrehled(radky, "700 000 202").map((r) => r.id)).toEqual(["b"]);
    expect(filtrujPrehled(radky, "jana 2041").map((r) => r.id)).toEqual(["a"]);
    expect(filtrujPrehled(radky, "jana malý")).toEqual([]);
    expect(filtrujPrehled(radky, "  ")).toHaveLength(2);
  });
});

describe("telefon a iniciály", () => {
  it("formáty", () => {
    expect(telefonKratce("+420700000101")).toBe("700 000 101");
    expect(telefonCitelne("+420700000101")).toBe("+420 700 000 101");
    expect(inicialy("Jana Králová")).toBe("JK");
    expect(inicialy("Eva")).toBe("E");
    expect(inicialy("700 000 101")).toBe("#");
    expect(inicialy(null)).toBe("#");
  });
});

/** Falešný klient: zapisuje dotazy a vrací připravená data. */
function falesnyKlient(rpc: { data?: unknown; error?: unknown }, tabulky: Record<string, unknown[]> = {}) {
  const dotazy: { tabulka: string; inDelka?: number }[] = [];
  const klient: KlientPrehledu = {
    rpc: async () => ({ data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (tabulka: string) => {
      const zaznam: { tabulka: string; inDelka?: number } = { tabulka };
      dotazy.push(zaznam);
      const q: Record<string, unknown> = {};
      const ret = () => q;
      Object.assign(q, {
        select: ret, eq: ret, is: ret, order: ret,
        in: (_s: string, h: unknown[]) => { zaznam.inDelka = h.length; return q; },
        then: (res: (v: unknown) => unknown) => res({ data: tabulky[tabulka] ?? [], error: null, count: (tabulky[tabulka] ?? []).length }),
      });
      return q;
    },
  };
  return { klient, dotazy };
}

describe("nactiSmsPrehled", () => {
  it("bere data z RPC a počet převede na číslo", async () => {
    const { klient, dotazy } = falesnyKlient({ data: [radek({ neprectene: "2" as unknown as number })] });
    const r = await nactiSmsPrehled(klient, "s", false);
    expect(r[0].neprectene).toBe(2);
    expect(dotazy).toHaveLength(0);
  });

  it("bez RPC v databázi načte postaru po dávkách max. 100 id", async () => {
    const konv = Array.from({ length: 250 }, (_, i) => ({ id: `k${i}`, customer_phone: `+420700000${String(i).padStart(3, "0")}`, customer_name: null, ticket_id: null, updated_at: "", archived: false }));
    const { klient, dotazy } = falesnyKlient(
      { error: { code: "PGRST202", message: "Could not find the function public.sms_prehled" } },
      { sms_conversations: konv, sms_messages: [{ conversation_id: "k3" }, { conversation_id: "k3" }] },
    );
    const r = await nactiSmsPrehled(klient, "s", false);
    expect(r).toHaveLength(250);
    expect(Math.max(...dotazy.map((d) => d.inDelka ?? 0))).toBeLessThanOrEqual(100);
    // falešný klient vrátí stejné řádky pro každou dávku → 3 dávky × 2
    expect(r.find((x) => x.id === "k3")?.neprectene).toBe(6);
  });

  it("jinou chybu RPC nepřekryje zálohou", async () => {
    const { klient } = falesnyKlient({ error: { code: "42501", message: "permission denied" } });
    await expect(nactiSmsPrehled(klient, "s", false)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("nactiNeprecteneCelkem", () => {
  it("z RPC", async () => {
    const { klient } = falesnyKlient({ data: 7 });
    expect(await nactiNeprecteneCelkem(klient, "s")).toBe(7);
  });
  it("rozpozná chybějící funkci", () => {
    expect(chybiFunkce({ code: "42883" })).toBe(true);
    expect(chybiFunkce({ code: "42501" })).toBe(false);
    expect(chybiFunkce(null)).toBe(false);
  });
});

describe("nazevDne", () => {
  const ted = new Date(2026, 11, 10, 15, 0);
  it("dnes, včera, v týdnu den s datem, jinak datum", () => {
    expect(nazevDne(new Date(2026, 11, 10, 0, 5).toISOString(), ted)).toBe("Dnes");
    expect(nazevDne(new Date(2026, 11, 9, 23, 59).toISOString(), ted)).toBe("Včera");
    expect(nazevDne(new Date(2026, 11, 7, 8, 0).toISOString(), ted)).toBe("Po 7. 12.");
    expect(nazevDne(new Date(2026, 10, 20, 8, 0).toISOString(), ted)).toBe("20. 11.");
    expect(nazevDne(new Date(2025, 10, 20, 8, 0).toISOString(), ted)).toBe("20. 11. 2025");
  });
});

describe("texty společné se serverem", () => {
  const stavy: [string | null, string | null][] = [["delivered", null], ["undelivered", "30003"], ["failed", "99999"], ["failed", null], ["canceled", null], ["sent", null], [null, null]];
  it("česky říkají přesně totéž co server", () => {
    for (const [stav, kod] of stavy) expect(stavSmsText(stav, kod)).toEqual(popisStavuSms(stav, kod));
    const r = { znaku: 1721 } as RozborSms;
    expect(hlaskaPrilisDlouha(r)).toBe(hlaskaServeru(r));
  });
  it("anglicky je přeložený i neznámý kód chyby", () => {
    nastavSlovnikProTest(en);
    try {
      expect(stavSmsText("failed", "99999").vysvetleni).toBe("The network didn’t deliver the message (code 99999).");
      for (const [stav, kod] of stavy) expect(stavSmsText(stav, kod).vysvetleni).not.toBe(popisStavuSms(stav, kod).vysvetleni);
    } finally {
      nastavSlovnikProTest(null);
    }
  });
});
