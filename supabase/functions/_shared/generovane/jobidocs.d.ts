/**
 * Typy k vygenerovanému balíčku jobidocs.js (scripts/sbal-jobidocs.mjs).
 * Záměrně volné – plné typy jsou v jobidocs/core/types.ts, ale ty jsou mimo
 * supabase/functions (nasazení edge funkcí bere jen tuhle složku).
 */
// deno-lint-ignore no-explicit-any
type Volne = any;

export type DokumentySablon = Volne;

export function documentsFromConfig(config: unknown): DokumentySablon;
export function normalizeDocuments(raw: unknown): DokumentySablon;
export function templateFor(docs: DokumentySablon, docType: string): Volne;
export function renderDocument(input: {
  template: Volne;
  data: Volne;
  brand: Volne;
  theme: Volne;
  options: { mode: "print" | "editor"; browserPrint?: boolean };
}): string;
