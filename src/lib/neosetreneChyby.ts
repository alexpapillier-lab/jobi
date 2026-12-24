/**
 * Chyby, které nikdo nezachytil: výjimka v obsluze kliknutí, odmítnutý slib
 * bez catch. ErrorBoundary vidí jen pády při vykreslování, takže tlačítko,
 * které „nic nedělá“, po sobě dřív nenechalo žádnou stopu.
 *
 * Kódy začínají `ui.`, ať je hlídač provozu bere jako chyby u klienta a
 * neposílá kvůli každé e-mail.
 */

/** Hlášky, které neznamenají chybu aplikace. */
const SUM = [
  /ResizeObserver loop/i,
  // Cizí skript (rozšíření prohlížeče): prohlížeč podrobnosti neprozradí.
  /^Script error\.?$/i,
  // Výpadek sítě; co kvůli němu člověk neuložil, hlásí stránka sama.
  /failed to fetch|load failed|networkerror|network request failed/i,
  // Nová verze webu – řeší aktualizaceWebu.
  /dynamically imported module|importing a module script failed|error loading chunk|preload css/i,
  /aborted|AbortError/i,
];

export function jeSum(chyba: unknown, soubor?: string | null): boolean {
  if (chyba == null) return true;
  if (soubor && /^(chrome|moz|safari-web|safari)-extension:/i.test(soubor)) return true;
  const o = chyba as { name?: unknown; message?: unknown; stack?: unknown };
  if (o.name === "AbortError") return true;
  if (typeof o.stack === "string" && /(chrome|moz|safari-web|safari)-extension:/i.test(o.stack)) return true;
  const text = typeof chyba === "string" ? chyba : typeof o.message === "string" ? o.message : "";
  return SUM.some((r) => r.test(text));
}

function zapis(code: string, chyba: unknown): void {
  void import("./errorLog")
    .then(({ logError }) => logError({ code, error: chyba, source: window.location.pathname.slice(0, 80) }))
    .catch(() => undefined);
}

export function zapniZapisNeosetrenychChyb(okno: Window = window): void {
  okno.addEventListener("error", (e) => {
    const chyba = e.error ?? e.message;
    if (chyba && !jeSum(chyba, e.filename)) zapis("ui.neosetrena_vyjimka", chyba);
  });
  okno.addEventListener("unhandledrejection", (e) => {
    if (!jeSum(e.reason)) zapis("ui.neosetreny_slib", e.reason);
  });
}
