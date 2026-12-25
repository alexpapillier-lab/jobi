import { expect, it } from "vitest";
import { dniVServisu, posunMesic, type CalendarItem } from "./model";
import { jeOtevreno, nastaveniNavrhuZConfigu } from "../../lib/navrhTerminu";

const den = (d: Date) => [d.getFullYear(), d.getMonth() + 1];
it("z 31. ledna je další měsíc únor, z 31. prosince předchozí listopad", () => {
  expect(den(posunMesic(new Date(2027, 0, 31), 1))).toEqual([2027, 2]);
  expect(den(posunMesic(new Date(2026, 11, 31), -1))).toEqual([2026, 11]);
});
it("dny v servisu přes jarní změnu času", () => {
  const item = { createdAt: new Date(2027, 2, 27, 10), isFinal: false } as CalendarItem;
  expect(dniVServisu(item, new Date(2027, 2, 29, 9))).toBe(2);
});
it("kalendář zná dovolenou i vypnuté svátky z nastavení rezervací", () => {
  const k = (rez: object) => nastaveniNavrhuZConfigu({ rezervace: { dny: [1, 2, 3, 4, 5], ...rez } }).kalendar;
  const dovolena = new Date(2026, 11, 29);
  expect(jeOtevreno(dovolena, k({}))).toBe(true);
  expect(jeOtevreno(dovolena, k({ zavreno: [{ od: "2026-12-28", do: "2026-12-31" }] }))).toBe(false);
  const novyRok = new Date(2027, 0, 1);
  expect(jeOtevreno(novyRok, k({}))).toBe(false);
  expect(jeOtevreno(novyRok, k({ svatky: false }))).toBe(true);
});
