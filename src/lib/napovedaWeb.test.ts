import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOPLNKY } from "./cenik";

/**
 * Veřejná nápověda (web/napoveda.html) do doby, než se bude generovat
 * z docs/napoveda (docs/CENTRUM_NAPOVEDY.md, etapa E1): hlídá, aby v ní
 * nebyly ručně psané ceny a aby dostupnost doplňků seděla s ceníkem.
 */
const html = readFileSync(new URL("../../web/napoveda.html", import.meta.url), "utf8").replace(/&nbsp;/g, " ");

describe("veřejná nápověda", () => {
  it("neobsahuje ručně psané ceny", () => {
    expect(html).not.toMatch(/\d[\d\s]*Kč/);
  });

  it("neobsahuje zastaralé cesty a tarify", () => {
    for (const zastarale of ["Nastavení → Tým</b>", "Firma → Veřejné API", "přístupy → API</b>", "tarifu Oblíbený", "Od tarifu Business jde faktura", "tarifu Enterprise formulář"]) {
      expect(html, zastarale).not.toContain(zastarale);
    }
  });

  it("dostupnost doplňků odpovídá ceníku", () => {
    const vety: Record<string, string> = {
      web: "Jobi Web je v ceně tarifů Business a Enterprise, ke Starteru se dokupuje jako doplněk",
      ucetni: "Účetní integrace je v ceně tarifů Business a Enterprise, ke Starteru se dokupuje jako doplněk",
      api: "Jsou v ceně tarifu Enterprise, k tarifu Business se dokupují jako doplněk",
    };
    for (const d of DOPLNKY) {
      expect(html, d.kod).toContain(vety[d.kod]);
      const vCene = d.vCene.map((t) => t[0].toUpperCase() + t.slice(1));
      const dokoupit = d.dokoupitK.map((t) => t[0].toUpperCase() + t.slice(1));
      for (const t of [...vCene, ...dokoupit]) expect(vety[d.kod], `${d.kod}: ${t}`).toMatch(new RegExp(t.slice(0, 5)));
    }
  });
});
