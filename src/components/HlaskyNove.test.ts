import { describe, expect, it } from "vitest";
import { dobaHlasky, rozdelHlasky, NEJVYS_HLASEK } from "./HlaskyNove";

const h = (id: string, type: "success" | "error" | "info" = "success") => ({ id, type });

describe("hlášky nového vzhledu", () => {
  it("chyba a trvalá hláška samy nezmizí, ostatní ano", () => {
    expect(dobaHlasky({ type: "error", duration: 7000 })).toBe(0);
    expect(dobaHlasky({ type: "info", persistent: true, duration: 0 })).toBe(0);
    expect(dobaHlasky({ type: "success", duration: 3000 })).toBe(3000);
    expect(dobaHlasky({ type: "info", duration: 4500 })).toBe(4500);
  });

  it("do tří hlášek je vidět všechno", () => {
    expect(rozdelHlasky([h("a"), h("b"), h("c")], false)).toEqual({ videt: [h("a"), h("b"), h("c")], ceka: 0 });
  });

  it("nad tři se zbytek sbalí a pořadí viditelných zůstává", () => {
    const r = rozdelHlasky([h("a"), h("b"), h("c"), h("d"), h("e")], false);
    expect(r.videt.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(r.ceka).toBe(2);
    expect(r.videt.length).toBe(NEJVYS_HLASEK);
  });

  it("chyba se neschová za úspěchy", () => {
    const r = rozdelHlasky([h("a"), h("b"), h("c"), h("d"), h("chyba", "error")], false);
    expect(r.videt.map((x) => x.id)).toEqual(["a", "b", "chyba"]);
  });

  it("po rozbalení je vidět vše", () => {
    expect(rozdelHlasky([h("a"), h("b"), h("c"), h("d")], true).ceka).toBe(0);
  });
});
