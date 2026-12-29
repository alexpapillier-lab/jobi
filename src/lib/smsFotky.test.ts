import { describe, expect, it, vi } from "vitest";
import { nactiSmsFotky, velikostNahledu, type KlientFotek } from "./smsFotky";

function klient(radky: unknown[], chyba: unknown = null) {
  const podepsat = vi.fn(async (cesty: string[]) => ({ data: cesty.map((path) => ({ path, signedUrl: `https://x/${path}?t` })), error: null }));
  const dotaz: Record<string, unknown> = {};
  for (const f of ["select", "eq", "order"]) dotaz[f] = () => dotaz;
  dotaz.limit = async () => ({ data: chyba ? null : radky, error: chyba });
  return { k: { from: () => dotaz, storage: { from: () => ({ createSignedUrls: podepsat }) } } as unknown as KlientFotek, podepsat };
}
const radek = (id: string, message_id: string) => ({ id, message_id, cesta: `s/${message_id}/${id}.jpg`, sirka: 1600, vyska: 1200 });

describe("nactiSmsFotky", () => {
  it("seskupí fotky podle zprávy od první a podepíše je jen jednou", async () => {
    const { k, podepsat } = klient([radek("f3", "m2"), radek("f2", "m1"), radek("f1", "m1")]);
    const f = await nactiSmsFotky("c", k);
    expect(f?.get("m1")?.map((x) => x.id)).toEqual(["f1", "f2"]);
    expect(f?.get("m2")?.[0].url).toBe("https://x/s/m2/f3.jpg?t");
    await nactiSmsFotky("c", k);
    expect(podepsat).toHaveBeenCalledTimes(1);
  });
  it("výpadek vrátí null, ať se zobrazené fotky nezahodí", async () => {
    expect(await nactiSmsFotky("c", klient([], { message: "x" }).k)).toBeNull();
  });
});

it("náhled drží poměr stran a malou fotku nezvětšuje", () => {
  expect(velikostNahledu(1600, 1200)).toEqual({ width: 240, height: 180 });
  expect(velikostNahledu(100, 80)).toEqual({ width: 100, height: 80 });
});
