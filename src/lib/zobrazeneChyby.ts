/**
 * Zápis chyb, které aplikace ukázala člověku.
 *
 * Do přehledu chyb (Owner → Chyby) se dřív dostalo jen to, co aplikaci
 * shodilo, a místa, kde někdo `logError` zavolal ručně. Chyba, kterou
 * aplikace zachytila a jen vypsala („Nepodařilo se uložit…“, chyba PINu,
 * chyba přihlášení), po sobě nenechala stopu. Proto se hlásí odsud –
 * z pomocníků, přes které text chyby jde na obrazovku (textChyby,
 * textChybyFunkce, prelozAuthChybu).
 *
 * Zápis řeší `logError`: čištění osobních údajů, 10 zápisů za minutu,
 * stejná chyba nejvýš jednou za 5 minut, a bez platného přihlášení
 * veřejná funkce error-log-anon. Načítá se líně, ať pomocníci textu nemají
 * při načtení závislost na klientovi Supabase (a ať nevznikne kruh importů).
 */

/** Kde v aplikaci: jen cesta, bez dotazu a kotvy (ty můžou nést e-mail nebo token). */
function misto(): string | null {
  try {
    return typeof window !== "undefined" ? window.location.pathname.slice(0, 80) : null;
  } catch {
    return null;
  }
}

function kodChyby(error: unknown): string | null {
  if (error && typeof error === "object") {
    const o = error as { code?: unknown; status?: unknown };
    if (typeof o.code === "string" && o.code) return o.code.slice(0, 40);
    if (typeof o.status === "number") return String(o.status);
  }
  return null;
}

export function ohlasZobrazenouChybu(error: unknown, text: string, oblast: "ui" | "auth" = "ui"): void {
  if (typeof window === "undefined") return;
  // Jednotkové testy chyby vyvolávají schválně.
  if (import.meta.env.MODE === "test") return;
  if (!text || !text.trim()) return;
  const kod = kodChyby(error);
  void import("./errorLog")
    .then(({ logError }) =>
      logError({
        code: `${oblast}.zobrazena_chyba`,
        error: text,
        source: misto() ?? undefined,
        context: { misto: misto(), ...(kod ? { kod } : {}) },
      }),
    )
    .catch(() => undefined);
}
