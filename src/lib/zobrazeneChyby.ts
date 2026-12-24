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

/** Kdy naposledy šla chyba do zápisu přes pomocníky textu – viz ohlasChybovyToast. */
let posledniZapis = 0;

export function ohlasZobrazenouChybu(error: unknown, text: string, oblast: "ui" | "auth" = "ui"): void {
  if (typeof window === "undefined") return;
  if (!text || !text.trim()) return;
  posledniZapis = Date.now();
  // Jednotkové testy chyby vyvolávají schválně.
  if (import.meta.env.MODE === "test") return;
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

/**
 * Selhání, ne výzva k doplnění („Vyplňte jméno“, „Vyberte pobočku“) – ta je
 * běžnou součástí práce a do přehledu chyb nepatří. Anglická slova patří
 * k hláškám v angličtině (src/i18n/en.json).
 */
const SELHANI = /chyba|nepodařil|selhal|server nevrátil|nelze se připojit|\berror\b|\bfailed\b|could ?n[o']t|did ?n[o']t|cannot connect/i;

/**
 * Text toastu pro zápis, nebo null, když se zapsat nemá.
 *
 * Toasty píše každá stránka po svém a mohou obsahovat název od člověka
 * („Nepodařilo se smazat zákazníka „Jan Novák““). Obsah uvozovek se proto
 * vynechá; e-maily, telefony a IMEI maskuje až logError.
 */
export function textToastuKZapisu(zprava: string): string | null {
  if (!SELHANI.test(zprava)) return null;
  return zprava.replace(/„[^“”"]*[“”"]/g, "„…“").replace(/“[^“”"]*”/g, "“…”").replace(/"[^"]*"/g, '"…"').trim() || null;
}

/** Jak dlouho po zápisu přes pomocníky textu se toast bere jako tatáž chyba. */
const STEJNA_CHYBA_MS = 1000;

/**
 * Chybový toast. Většina stránek skládá text sama, mimo pomocníky výš – bez
 * tohohle by „Chyba při změně statusu“ nebo „Chyba při vytváření zakázky“
 * viděl jen člověk u počítače.
 */
export function ohlasChybovyToast(zprava: string): void {
  // Text prošel pomocníkem (normalizeError…) a je zapsaný v původním znění.
  if (Date.now() - posledniZapis < STEJNA_CHYBA_MS) return;
  const text = textToastuKZapisu(zprava);
  if (text) ohlasZobrazenouChybu(null, text);
}
