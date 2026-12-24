import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { nazevZarizeniZakazky } from "../../supabase/functions/_shared/zarizeniZakazky.ts";

describe("nazevZarizeniZakazky", () => {
  it("nová zakázka má název jen v title", () => {
    expect(nazevZarizeniZakazky({ title: " iPhone 13 Pro ", device_label: null, device_brand: null, device_model: null })).toBe("iPhone 13 Pro");
  });
  it("starší zakázka a zakázka bez názvu", () => {
    expect(nazevZarizeniZakazky({ title: "Nová zakázka", device_label: "Dyson V15" })).toBe("Dyson V15");
    expect(nazevZarizeniZakazky({ title: null, device_label: " ", device_brand: "Apple", device_model: "iPad" })).toBe("Apple iPad");
    expect(nazevZarizeniZakazky({ title: "Importovaná zakázka" })).toBe("");
  });
});

/**
 * Aplikace ukládá zařízení do `title`. Kdo si ze zakázek vyžádá jen
 * `device_label`, dostane u nových zakázek prázdno – zákazníkovi pak přišla
 * SMS bez názvu zařízení a portál ho neukázal.
 */
describe("dotazy na zakázky čtou název zařízení celý", () => {
  const koren = path.resolve(__dirname, "../..");
  const soubory = (d: string): string[] =>
    fs.readdirSync(path.join(koren, d), { withFileTypes: true }).flatMap((e) => {
      const p = `${d}/${e.name}`;
      if (e.isDirectory()) return soubory(p);
      return /\.tsx?$/.test(e.name) && !/test|database\.types/.test(e.name) ? [p] : [];
    });

  it("výčet sloupců se zařízením zakázky má i title", () => {
    const chybi = [...soubory("src"), ...soubory("supabase/functions")].flatMap((f) => {
      const text = fs.readFileSync(path.join(koren, f), "utf8").replace(/"\s*\+\s*"/g, "");
      const vycty = [...text.matchAll(/["`(]([a-z_0-9, ]*\bdevice_label\b[a-z_0-9, ]*)["`)]/g)].map((m) => m[1]).filter((v) => v.includes(","));
      // Rezervace a reklamace mají vlastní device_label, který se plní.
      return vycty.filter((v) => !/\btitle\b/.test(v) && !/\b(preferred_at|model_name|converted_ticket_id|warranty\w*|original_ticket_id|source_ticket_id)\b/.test(v)).map((v) => `${f}: ${v.trim()}`);
    });
    expect(chybi).toEqual([]);
  });
});
