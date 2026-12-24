import { describe, expect, it } from "vitest";
import type { TicketEx } from "../../Orders";
import { zmenyProFrontu } from "./useOrderActions";

const zaklad = { id: "t1", customerId: "c1", deviceLabel: "Telefon", status: "prijato", requestedRepair: "Displej", performedRepairs: [], diagnosticText: "rozepsaný protokol" } as unknown as TicketEx;
const cely = { title: "Telefon", status: "prijato", notes: "Baterie", customer_id: "c1", performed_repairs: [], diagnostic_text: "rozepsaný protokol", customer_email: null };

describe("co jde z formuláře zakázky do fronty", () => {
  it("jen změněná pole – stav a opravy kolegy zůstanou", () => {
    expect(zmenyProFrontu(cely, zaklad, new Set())).toEqual({ notes: "Baterie" });
  });
  it("rozepsaná diagnostika jde s sebou, i když se od místního základu neliší", () => {
    expect(zmenyProFrontu(cely, zaklad, new Set(["diagnostic_text"]))).toEqual({ notes: "Baterie", diagnostic_text: "rozepsaný protokol" });
  });
  it("sloupce mimo základ (typ zařízení, záruka) se posílají vždy", () => {
    expect(zmenyProFrontu({ ...cely, device_type: "phone" }, zaklad, new Set())).toMatchObject({ device_type: "phone" });
  });
});
