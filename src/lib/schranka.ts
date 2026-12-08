/**
 * Jediné místo, kde aplikace zapisuje do schránky.
 *
 * navigator.clipboard.writeText umí selhat: stránka bez oprávnění, okno bez
 * fokusu, starší WebView, chybějící API. Přímé volání bez ošetření bylo
 * neošetřenou výjimkou (E2E průzkumník, run 48057457676 a 48072781927).
 * Tahle funkce nikdy nevyhodí ani neodmítne – vrátí, jestli se to povedlo.
 *
 * Přímé volání navigator.clipboard.writeText jinde v src/ hlídá test
 * src/lib/schranka.test.ts.
 */
export async function zkopirovat(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Zkusí se náhradní cesta níž.
  }
  // Starší WebView nebo stránka bez oprávnění ke schránce.
  try {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
