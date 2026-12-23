import { describe, expect, it } from "vitest";
import { duvodNeexportuFirmy } from "../../supabase/functions/_shared/ucetnictvi";

/**
 * Propojení s účetnictvím je jedno na servis a patří hlavní firmě. Faktura
 * další firmy (víc IČO) do něj nesmí – vznikla by pod IČO hlavní firmy.
 */
describe("faktura další firmy do účetnictví hlavní firmy", () => {
  it("faktura hlavní firmy jde odeslat (servis bez dalších firem beze změny)", () => {
    expect(duvodNeexportuFirmy(null, null, "iDoklad")).toBeNull();
    expect(duvodNeexportuFirmy(undefined, "cokoli", "Fakturoid")).toBeNull();
  });

  it("faktura další firmy se neodešle a hláška říká proč a co dál", () => {
    const d = duvodNeexportuFirmy("fa000000-0000-0000-0000-000000000001", "Jablečná opravna s.r.o.", "iDoklad");
    expect(d).toContain("„Jablečná opravna s.r.o.“");
    expect(d).toContain("iDokladem");
    expect(d).toContain("hlavní firmě");
    expect(d).toContain("exportem pro účetní");
  });

  it("bez názvu firmy (firma nejde načíst) se faktura stejně neodešle", () => {
    const d = duvodNeexportuFirmy("fa000000-0000-0000-0000-000000000001", null, "Fakturoid");
    expect(d).toContain("další firmu servisu");
    expect(d).toContain("Fakturoidem");
  });
});
