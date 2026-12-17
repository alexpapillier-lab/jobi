import { describe, expect, it } from "vitest";
import { bezNulyZaPredvolbou } from "../../supabase/functions/_shared/telefon";
import { bezNulyZaPredvolbou as kopieVObjednavkach } from "../../supabase/functions/_shared/objednavky";
import { normalizeE164 } from "../../supabase/functions/_shared/sms";
import { formatPhoneNumber } from "../pages/Orders/formatovani";

const PRIPADY: Array<[string, string]> = [
  ["+421 0905 123 456", "+421 905 123 456"],
  ["+4210905123456", "+421905123456"],
  ["00421 0905 123 456", "00421 905 123 456"],
  ["+420 0777 123 456", "+420 777 123 456"],
  ["+421 905 123 456", "+421 905 123 456"],
  ["0905 123 456", "0905 123 456"],
  ["+421 0", "+421 0"],
  ["+49 0151 1234567", "+49 0151 1234567"],
];

describe("nula za předvolbou", () => {
  it.each(PRIPADY)("%s → %s", (vstup, vystup) => {
    expect(bezNulyZaPredvolbou(vstup)).toBe(vystup);
    expect(kopieVObjednavkach(vstup)).toBe(vystup);
  });

  it("SMS dostane platné číslo", () => {
    expect(normalizeE164("+421 0905 123 456")).toBe("+421905123456");
    expect(normalizeE164("0905 123 456")).toBe("+421905123456");
    expect(normalizeE164("777 123 456")).toBe("+420777123456");
    expect(normalizeE164("0777 123 456")).toBe("+420777123456");
  });

  it("pole telefonu nulu při psaní odstraní", () => {
    expect(formatPhoneNumber("+4210905123456")).toBe("+421 905 123 456");
    expect(formatPhoneNumber("+420 0777 123 456")).toBe("+420 777 123 456");
  });
});
