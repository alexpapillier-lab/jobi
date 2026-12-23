import { describe, expect, it } from "vitest";
import { umistiBublinu } from "./umisteniBubliny";

const okno = { width: 1200, height: 800 };
const b = { width: 340, height: 180 };

describe("umístění bubliny průvodce", () => {
  it("bez prvku sedí dole uprostřed a nemá šipku", () => {
    const u = umistiBublinu(null, b, okno);
    expect(u.strana).toBe("volne");
    expect(u.x).toBe(430);
    expect(u.y).toBe(800 - 180 - 28);
  });

  it("dá se pod prvek a šipka míří na jeho střed", () => {
    const u = umistiBublinu({ x: 500, y: 100, width: 100, height: 40 }, b, okno);
    expect(u).toMatchObject({ strana: "pod", y: 154, x: 380 });
    expect(u.x + u.sipka).toBe(550);
  });

  it("u spodního okraje jde nad prvek", () => {
    const u = umistiBublinu({ x: 500, y: 700, width: 100, height: 40 }, b, okno);
    expect(u.strana).toBe("nad");
    expect(u.y).toBe(700 - 14 - 180);
  });

  it("u pravého okraje zůstane v okně a šipka se drží od rohu", () => {
    const u = umistiBublinu({ x: 1150, y: 100, width: 40, height: 40 }, b, okno);
    expect(u.x).toBe(1200 - 340 - 12);
    expect(u.sipka).toBe(340 - 22);
  });

  it("vysoký prvek přes celou výšku dostane bublinu vedle", () => {
    expect(umistiBublinu({ x: 0, y: 0, width: 220, height: 800 }, b, okno).strana).toBe("vpravo");
    expect(umistiBublinu({ x: 980, y: 0, width: 220, height: 800 }, b, okno).strana).toBe("vlevo");
  });

  it("prvek přes celé okno: bublina volně dole", () => {
    expect(umistiBublinu({ x: 0, y: 0, width: 1200, height: 800 }, b, okno).strana).toBe("volne");
  });

  it("na úzkém telefonu se bublina nedostane mimo okno", () => {
    const u = umistiBublinu({ x: 300, y: 300, width: 60, height: 40 }, { width: 366, height: 200 }, { width: 390, height: 844 });
    expect(u.x).toBe(12);
    expect(u.x + 366).toBeLessThanOrEqual(390 - 12);
  });
});
