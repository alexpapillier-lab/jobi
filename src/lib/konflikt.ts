/**
 * Konflikt souběhu z SQL funkcí (zastaralá verze, otisk, náhled…).
 *
 * Funkce ho hlásí kódem PT409, PostgREST z něj udělá HTTP 409 s hláškou.
 * Dřív to byl 40001 (serialization_failure) – ten ale PostgREST opakuje
 * donekonečna a odpověď nepřijde (migrace 20270125120000_konflikt_pt409).
 */
export function jeKonflikt(e: { code?: string | null; status?: number | null } | null | undefined): boolean {
  return !!e && (e.code === "PT409" || e.status === 409);
}
