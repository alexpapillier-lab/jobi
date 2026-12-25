import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** Výpadek databáze při ověření předplatného událost natrvalo zahodil a web se o změně nedozvěděl. */
it("webhook: neověřený nárok se zkusí znovu, zahodí se jen opravdu chybějící", () => {
  const f = readFileSync(join(__dirname, "..", "..", "supabase/functions/api-webhooks/index.ts"), "utf8");
  expect(f).toContain("if (error) ma = null;");
  expect(f).toContain("z.chyba ? null : false");
  expect(f).toContain('if (narok === false) return zahodit("Veřejné API není pro servis aktivní")');
  expect(f).not.toContain("!(await maNarok(");
});
