/**
 * Změna, na kterou člověk nemá právo, z databáze nevrací chybu – jen se
 * nezmění žádný řádek. Bez téhle kontroly by ji aplikace ohlásila jako hotovou.
 * Volá se s řádky z `.select("id")` za update/delete.
 */
import { trText } from "../i18n/preklad";
export const NIC_SE_NEZMENILO = trText("Nic se nezměnilo. Buď k tomu nemáte oprávnění, nebo záznam mezitím smazal někdo jiný. Obnovte stránku.");

export function nicSeNezmenilo(data: unknown): boolean {
  return Array.isArray(data) && data.length === 0;
}
