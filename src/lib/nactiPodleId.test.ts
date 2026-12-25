import { expect, it } from "vitest";
import { nactiPodleId } from "./fetchAllPages";

const ids = Array.from({ length: 340 }, (_, i) => `id-${i}`);

it("dlouhý seznam id se rozdělí a nic se neztratí", async () => {
  const velikosti: number[] = [];
  const r = await nactiPodleId<string>([...ids, "id-0"], async (d) => { velikosti.push(d.length); return { data: d, error: null }; });
  expect(velikosti).toEqual([150, 150, 40]);
  expect(r).toEqual({ data: ids, error: null });
});

it("chyba jedné dávky se vrátí a zbytek zůstane; prázdný seznam se neptá", async () => {
  let n = 0;
  const r = await nactiPodleId<string>(ids, async (d) => (++n === 2 ? { data: null, error: "vypadek" } : { data: d, error: null }));
  expect(r.error).toBe("vypadek");
  expect(r.data).toHaveLength(190);
  expect(await nactiPodleId([], async () => { throw new Error("neptat se"); })).toEqual({ data: [], error: null });
});
