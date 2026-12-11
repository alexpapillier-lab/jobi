/**
 * Deno: skládání SMS s doplňky (podpis, dovětek STOP) – tatáž funkce, jakou
 * volají edge funkce. Vitest varianta: src/lib/smsDoplnky.test.ts.
 *   deno test supabase/functions/_shared/smsDoplnky_test.ts
 */
import { assertEquals } from "jsr:@std/assert@1";
import { DOVETEK_STOP, doplnkySmsZConfigu, rozborSms } from "./sms.ts";

const NAZEV = "Servis Novák";
const TEXT = "Zakázka je hotová.";

Deno.test("výchozí stav: podpis i dovětek jako dřív", () => {
  assertEquals(rozborSms(TEXT, NAZEV, true, { doplnky: doplnkySmsZConfigu({}) }).text, `Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
});

Deno.test("vypnuto: servisní zpráva bez podpisu a bez STOP", () => {
  const doplnky = doplnkySmsZConfigu({ smsDoplnky: { podpis: false, stop: false } });
  assertEquals(rozborSms(TEXT, NAZEV, true, { doplnky, ucel: "servisni" }).text, "Zakazka je hotova.");
});

Deno.test("vypnuto nejde u marketingu a recenze", () => {
  const doplnky = { podpis: false, stop: false };
  for (const ucel of ["marketing", "recenze"] as const) {
    assertEquals(rozborSms(TEXT, NAZEV, true, { doplnky, ucel }).text, `Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
  }
});

Deno.test("vlastní text podpisu a dovětku", () => {
  const doplnky = { podpisText: "Opravna Pod Mostem", stopText: "Nechcete SMS? Pošlete STOP." };
  const r = rozborSms(TEXT, NAZEV, true, { doplnky });
  assertEquals(r.text, "Zakazka je hotova.\nOpravna Pod Mostem\nNechcete SMS? Poslete STOP.");
  assertEquals(rozborSms(r.text, NAZEV, true, { doplnky }).text, r.text);
});

Deno.test("prázdný vlastní text = výchozí; neplatný dovětek = výchozí", () => {
  assertEquals(rozborSms(TEXT, NAZEV, true, { doplnky: { podpisText: " ", stopText: "" } }).text, `Zakazka je hotova.\n- Servis Novak\n${DOVETEK_STOP}`);
  assertEquals(rozborSms(TEXT, NAZEV, true, { doplnky: { stopText: "Odhlásit se můžete u nás." } }).dovetek, DOVETEK_STOP);
});
