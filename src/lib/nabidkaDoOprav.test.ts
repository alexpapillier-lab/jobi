import { describe, expect, it } from "vitest";
import { opravyZNabidky } from "./nabidkaDoOprav";
import type { PerformedRepair } from "../components/orders/types";

const ODESLANO = "2026-12-10T10:00:00Z";
const prace: PerformedRepair = {
  id: "a", name: "Diagnostika", type: "hourly", hodiny: 1, sazba: 800, price: 800, technik: "Eva", technikUserId: "ucet-1",
  zMereni: true, pridalUserId: "ucet-2", pridanoAt: "2026-12-10T08:00:00Z", nabidnuto: true,
};
const polozka = { id: "a", name: "Diagnostika", type: "hourly" as const, hodiny: 1, sazba: 800, price: 700, technik: "Eva" };

describe("schválená nabídka → provedené opravy", () => {
  it("položka ze zakázky si nechá údaje servisu a vezme schválenou cenu", () => {
    expect(opravyZNabidky([polozka], [prace], ODESLANO)).toEqual([{ ...prace, price: 700 }]);
  });
  it("účet se nepřenese k jinému jménu", () => {
    expect(opravyZNabidky([{ ...polozka, technik: "Petr" }], [prace], ODESLANO)[0].technikUserId).toBeUndefined();
  });
  it("oprava přidaná po odeslání nabídky zůstane, starší mimo nabídku ne", () => {
    const pozdeji: PerformedRepair = { id: "b", name: "Sklíčko", type: "manual", price: 200, pridanoAt: "2026-12-11T08:00:00Z" };
    const drive: PerformedRepair = { id: "c", name: "Čištění", type: "manual", price: 300, pridanoAt: "2026-12-09T08:00:00Z" };
    const bezCasu: PerformedRepair = { id: "d", name: "Stará", type: "manual", price: 100 };
    expect(opravyZNabidky([polozka], [prace, pozdeji, drive, bezCasu], ODESLANO).map((r) => r.id)).toEqual(["a", "b"]);
    expect(opravyZNabidky([polozka], [prace, pozdeji], undefined).map((r) => r.id)).toEqual(["a"]);
  });
  it("nová položka nabídky se přidá bez cizích údajů", () => {
    expect(opravyZNabidky([{ id: "n", name: "Baterie", price: 900 }], [prace], ODESLANO)).toEqual([expect.objectContaining({ id: "n", name: "Baterie", type: "manual", price: 900 })]);
  });
});
