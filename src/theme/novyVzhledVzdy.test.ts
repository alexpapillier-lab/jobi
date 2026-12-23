import { beforeEach, describe, expect, it, vi } from "vitest";
import { prectiNovyVzhled, vzdyNovyVzhled } from "./novyVzhled";

/* Vlastní soubor: přepínač „napořád“ je stav modulu a nesmí ovlivnit testy v novyVzhled.test.ts. */
describe("nový vzhled napořád (Jobi admin)", () => {
  beforeEach(() => {
    const d = new Map<string, string>([["jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary" } })]]);
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", { getItem: (k: string) => d.get(k) ?? null });
  });
  it("kdo si v aplikaci vrátil starý vzhled, má v adminu po zapnutí stejně nový", () => {
    expect(prectiNovyVzhled()).toBe(false);
    vzdyNovyVzhled();
    expect(prectiNovyVzhled()).toBe(true);
  });
});
