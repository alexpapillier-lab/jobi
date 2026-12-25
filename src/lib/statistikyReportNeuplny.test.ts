import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const f = readFileSync(join(__dirname, "..", "..", "supabase/functions/statistics-report-send/index.ts"), "utf8");

/** Report s výpadkem v datech odešel se špatnými čísly a zapsal se jako odeslaný, správný už nepřišel. */
it("neúplný report statistik se neodešle", () => {
  for (const zdroj of ["services", "service_settings", "service_statuses", "branches", "warranty_claims", "tickets", "statistiky_clenove"]) {
    expect(f, zdroj).toContain(`throw new Error(\`${zdroj}: `);
  }
  expect(f.indexOf("await sestavReport(svc, r.service_id")).toBeLessThan(f.indexOf("await odeslatEmail(nastaveni.emaily"));
});

it("obsluha neuvidí technickou chybu databáze", () => {
  expect(f).toContain('error: "Report se teď nepodařilo sestavit. Zkuste to prosím za chvíli." }, 500');
});
