import { describe, expect, it } from "vitest";
import type { Kanal } from "../../lib/chat";
import { vyberLidi } from "./ChatNovaZprava";

const k = (kanal: string, typ: Kanal["typ"], nazev: string) => ({ kanal, typ, nazev }) as Kanal;
const kanaly = [k("servis", "servis", "Servis"), k("dm:2", "dm", "Šárka Nová"), k("pobocka:1", "pobocka", "Brno"), k("dm:1", "dm", "Adam Černý")];

describe("výběr člověka pro novou zprávu", () => {
  it("nabízí jen lidi, podle abecedy", () => {
    expect(vyberLidi(kanaly, "").map((x) => x.nazev)).toEqual(["Adam Černý", "Šárka Nová"]);
  });
  it("hledá bez diakritiky a velikosti písmen", () => {
    expect(vyberLidi(kanaly, "sarka").map((x) => x.kanal)).toEqual(["dm:2"]);
    expect(vyberLidi(kanaly, "CERN").map((x) => x.kanal)).toEqual(["dm:1"]);
    expect(vyberLidi(kanaly, "brno")).toEqual([]);
  });
});
