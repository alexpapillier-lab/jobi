/**
 * „Odesláno do fronty“ neznamená „vytištěno“.
 *
 * JobiDocs čte stav úlohy z fronty systému (jobidocs/api/printJob.ts) a Jobi
 * podle něj řekne, jestli papír vyjel (lib/tiskDokumentu.ts → sledujTisk).
 */
import { describe, it, expect } from "vitest";
import { cisloUlohy, platneCisloUlohy, stavTiskoveUlohy, stavZVypisu, tiskarnaUlohy } from "../../jobidocs/api/printJob";
import { SLEDOVANI_TISKU_MS, nazevTiskarny, sledujTisk, type StavTiskoveUlohy } from "./tiskDokumentu";

const BEZI = "printer DOLNI is idle.  enabled since Fri Oct 23 13:52:29 2026";
const STOJI = "printer DOLNI disabled since Fri Oct 23 13:52:29 2026 -\n\tThe printer is not responding.";
const FRONTA = "DOLNI-41 obsluha 1024 Tue Dec 22 10:00:00 2026\nDOLNI-42 obsluha 20480 Tue Dec 22 10:00:05 2026\n";

describe("číslo tiskové úlohy", () => {
  it("vytáhne ho z výstupu lp", () => {
    expect(cisloUlohy("request id is DOLNI-42 (1 file(s))")).toBe("DOLNI-42");
    expect(cisloUlohy("request id is EPSON_XP-6000_Series-7 (1 file(s))")).toBe("EPSON_XP-6000_Series-7");
    expect(cisloUlohy("")).toBeNull();
    expect(cisloUlohy("lp: Error - no default destination available.")).toBeNull();
  });

  it("název fronty může obsahovat pomlčky", () => {
    expect(tiskarnaUlohy("EPSON_XP-6000_Series-7")).toBe("EPSON_XP-6000_Series");
  });

  it("do systémového příkazu pustí jen název fronty s číslem", () => {
    for (const ok of ["DOLNI-42", "EPSON_XP-6000_Series-7", "Brother.DCP-1"]) expect(platneCisloUlohy(ok), ok).toBe(true);
    for (const ne of ["-o-1", "DOLNI", "DOLNI-42; rm -rf /", "a b-1", "", null, 42, "../x-1", "x".repeat(300) + "-1"]) expect(platneCisloUlohy(ne), String(ne)).toBe(false);
  });
});

describe("stav úlohy z fronty systému", () => {
  it("úloha ve frontě běžící tiskárny se tiskne", () => {
    expect(stavZVypisu("DOLNI-42", FRONTA, "", BEZI)).toEqual({ stav: "tiskne_se", tiskarna: "DOLNI" });
  });

  it("dokončená úloha je hotová", () => {
    expect(stavZVypisu("DOLNI-42", "", FRONTA, BEZI)).toEqual({ stav: "hotovo", tiskarna: "DOLNI" });
  });

  it("úloha ve frontě pozastavené tiskárny je chyba s důvodem", () => {
    expect(stavZVypisu("DOLNI-42", FRONTA, "", STOJI)).toEqual({ stav: "chyba", tiskarna: "DOLNI", duvod: "tiskárna není připojená nebo je vypnutá" });
    expect(stavZVypisu("DOLNI-42", FRONTA, "", "printer DOLNI disabled since Fri -\n\tPaused").duvod).toBe("tiskárna je pozastavená");
    expect(stavZVypisu("DOLNI-42", FRONTA, "", "printer DOLNI now printing DOLNI-42.  enabled since Fri -\n\tmedia-empty-error").duvod).toBe("došel papír");
  });

  it("cizí úloha se stejným začátkem čísla se nepočítá", () => {
    expect(stavZVypisu("DOLNI-4", FRONTA, "", BEZI).stav).toBe("neznamy");
  });

  it("na Windows a s neplatným číslem se stav nezjišťuje", async () => {
    const spust = async () => {
      throw new Error("příkaz se nesmí spustit");
    };
    expect(await stavTiskoveUlohy("DOLNI-42", spust, "win32")).toEqual({ stav: "neznamy", tiskarna: "DOLNI" });
    expect(await stavTiskoveUlohy("-o-1", spust, "darwin")).toEqual({ stav: "neznamy" });
  });

  it("ptá se jen na frontu té úlohy", async () => {
    const volani: string[][] = [];
    const s = await stavTiskoveUlohy("DOLNI-42", async (_p, a) => (volani.push(a), a.includes("completed") ? FRONTA : a[0] === "-p" ? BEZI : ""), "darwin");
    expect(s.stav).toBe("hotovo");
    expect(volani).toEqual([["-W", "not-completed", "-o", "DOLNI"], ["-W", "completed", "-o", "DOLNI"], ["-p", "DOLNI"]]);
  });
});

describe("hláška po tisku", () => {
  async function prubeh(stavy: StavTiskoveUlohy[], tiskarna = "DOLNI") {
    const hlasky: Array<{ text: string; druh: string }> = [];
    let cekano = 0;
    let i = 0;
    await sledujTisk("DOLNI-42", tiskarna, {
      stavTisku: async () => stavy[Math.min(i++, stavy.length - 1)],
      pockej: async (ms) => void (cekano += ms),
      hlaska: (text, druh) => void hlasky.push({ text, druh }),
    });
    return { hlasky, cekano };
  }

  it("vytištěno → řekne kde", async () => {
    const { hlasky } = await prubeh([{ stav: "tiskne_se", tiskarna: "DOLNI" }, { stav: "hotovo", tiskarna: "DOLNI" }]);
    expect(hlasky).toEqual([{ text: "Vytištěno na tiskárně DOLNI", druh: "success" }]);
  });

  it("tiskárna stojí → chyba s důvodem a s tím, co bude s dokladem", async () => {
    const { hlasky } = await prubeh([{ stav: "chyba", tiskarna: "DOLNI", duvod: "došel papír" }]);
    expect(hlasky[0].druh).toBe("error");
    expect(hlasky[0].text).toContain("Nevytištěno: došel papír (na tiskárně DOLNI)");
    expect(hlasky[0].text).toContain("čeká ve frontě");
  });

  it("starší JobiDocs (stav neznámý) → dosavadní hláška", async () => {
    expect((await prubeh([{ stav: "neznamy" }])).hlasky).toEqual([{ text: "Úloha odeslána do fronty", druh: "success" }]);
  });

  it("úloha visí ve frontě → po stanovené době upozorní, netvrdí úspěch", async () => {
    const { hlasky, cekano } = await prubeh([{ stav: "tiskne_se", tiskarna: "DOLNI" }]);
    expect(hlasky).toHaveLength(1);
    expect(hlasky[0].druh).toBe("info");
    expect(hlasky[0].text).toContain("pořád čeká ve frontě na tiskárně DOLNI");
    expect(cekano).toBeGreaterThanOrEqual(SLEDOVANI_TISKU_MS);
    expect(cekano).toBeLessThan(SLEDOVANI_TISKU_MS + 5000);
  });

  it("název fronty čitelně", () => {
    expect(nazevTiskarny("EPSON_XP_6000_Series")).toBe("tiskárně EPSON XP 6000 Series");
    expect(nazevTiskarny("default")).toBe("výchozí tiskárně");
    expect(nazevTiskarny(undefined)).toBe("výchozí tiskárně");
  });
});
