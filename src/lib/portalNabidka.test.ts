/**
 * Zrušení nabídky nesmí smazat rozhodnutí zákazníka.
 *
 * Reprodukce chyby: technik má otevřenou zakázku (karta se obnovuje jednou
 * za minutu), zákazník v portálu nabídku schválí a technik vzápětí klikne
 * „Zrušit nabídku“. Dřív UPDATE neměl podmínku na stav, takže přepsal
 * `approved` na `none` a vymazal čas i otisk schválení (IP, prohlížeč).
 *
 * Bez sítě: klient Supabase je podvržený a jen zaznamenává, jak vypadal dotaz.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Dotaz = { tabulka: string; zmena: Record<string, unknown> | null; filtry: Array<[string, unknown]> };
const dotazy: Dotaz[] = [];
let odpoved: { data: unknown; error: unknown } = { data: null, error: null };

vi.mock("./supabaseClient", () => {
  const klient = {
    from(tabulka: string) {
      const d: Dotaz = { tabulka, zmena: null, filtry: [] };
      dotazy.push(d);
      const q = {
        update(zmena: Record<string, unknown>) { d.zmena = zmena; return q; },
        eq(sloupec: string, hodnota: unknown) { d.filtry.push([sloupec, hodnota]); return q; },
        select() { return q; },
        maybeSingle: async () => odpoved,
        single: async () => odpoved,
      };
      return q;
    },
  };
  return { supabase: klient, supabaseUrl: "https://test.invalid", supabaseFetch: () => { throw new Error("síť ne"); } };
});

import { cancelQuote, NabidkaUzRozhodnuta } from "./portal";

beforeEach(() => {
  dotazy.length = 0;
  odpoved = { data: null, error: null };
});

describe("cancelQuote", () => {
  it("ruší jen nabídku, která pořád čeká na zákazníka", async () => {
    odpoved = { data: { quote_status: "none" }, error: null };
    const vysledek = await cancelQuote("t1");
    expect(vysledek.quoteStatus).toBe("none");
    expect(dotazy[0].filtry).toContainEqual(["id", "t1"]);
    expect(dotazy[0].filtry).toContainEqual(["quote_status", "sent"]);
  });

  it("když zákazník mezitím rozhodl, nic nepřepíše a řekne to", async () => {
    // Podmíněný UPDATE, který nechytil žádný řádek: data null, error null.
    odpoved = { data: null, error: null };
    await expect(cancelQuote("t1")).rejects.toBeInstanceOf(NabidkaUzRozhodnuta);
  });

  it("chybu databáze nepřebalí na „zákazník rozhodl“", async () => {
    odpoved = { data: null, error: { message: "spojení" } };
    await expect(cancelQuote("t1")).rejects.toEqual({ message: "spojení" });
  });
});
