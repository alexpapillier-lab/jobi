import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Kontrola „Dostupnost zvenčí“ (.github/workflows/uptime.yml, krok a) pozná
 * živou titulní stránku podle značky v těle odpovědi. 7. 12. 2026 přestala
 * značka „Jobi“ sedět (web přešel na „jobi“) a hlídač posílal falešné alerty.
 *
 * Tenhle test drží značku a web pohromadě: kdo změní web/index.html tak, že
 * značka zmizí, dozví se to v CI hned – ne z falešného alertu o půlnoci.
 */
const koren = join(__dirname, "..", "..");

function znackaZWorkflow(): string {
  const yml = readFileSync(join(koren, ".github", "workflows", "uptime.yml"), "utf8");
  const radek = yml.split("\n").find((r) => r.includes('"Web appjobi.com"') && r.includes("--obsahuje"));
  if (!radek) throw new Error("V uptime.yml chybí kontrola webu s --obsahuje");
  const m = radek.match(/--obsahuje\s+'([^']+)'/) ?? radek.match(/--obsahuje\s+"([^"]+)"/) ?? radek.match(/--obsahuje\s+(\S+)/);
  return m![1];
}

describe("značka dostupnosti titulní stránky", () => {
  const znacka = znackaZWorkflow();
  const titulni = readFileSync(join(koren, "web", "index.html"), "utf8");

  it("titulní stránka značku obsahuje (doslova, jako grep -F)", () => {
    expect(titulni.includes(znacka), `web/index.html neobsahuje „${znacka}“`).toBe(true);
  });

  it("chybová stránka 404 ji neobsahuje – kontrola pozná rozbité směrování", () => {
    const stranka404 = readFileSync(join(koren, "web", "404.html"), "utf8");
    expect(stranka404.includes(znacka)).toBe(false);
  });

  it("značka je víc než jedno slovo, které se může změnit s textem", () => {
    expect(znacka.length).toBeGreaterThan(20);
  });
});
