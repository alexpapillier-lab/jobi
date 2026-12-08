/**
 * Rozepsaný interní komentář k zakázce v prohlížeči (localStorage).
 *
 * Komentář se ukládá až tlačítkem / Enterem. Dřív žil rozepsaný text jen
 * v paměti, takže po zavření detailu nebo obnovení stránky beze stopy
 * zmizel – obsluha si myslela, že komentář napsala (8. 12. 2026, iSwap).
 * Klíč obsahuje servis i zakázku; prázdný text klíč maže.
 */
const PREFIX = "jobi:koncept-komentare:";

function klic(serviceId: string, ticketId: string): string {
  return `${PREFIX}${serviceId}:${ticketId}`;
}

export function nactiKoncept(serviceId: string, ticketId: string): string {
  try {
    return localStorage.getItem(klic(serviceId, ticketId)) ?? "";
  } catch {
    return "";
  }
}

export function ulozKoncept(serviceId: string, ticketId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(klic(serviceId, ticketId), text);
    else localStorage.removeItem(klic(serviceId, ticketId));
  } catch {
    /* privátní okno nebo plné úložiště – zůstane aspoň v paměti */
  }
}
