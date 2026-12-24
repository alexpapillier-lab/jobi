import { ohlasZobrazenouChybu } from "../lib/zobrazeneChyby";
import { tr } from "../i18n/preklad";

function getErrorCode(error: unknown): string | undefined {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return undefined;
}

/**
 * Text chyby. Supabase vrací obyčejný objekt `{ code, message, details, hint }`,
 * ne instanci Error – `String(err)` z něj udělá „[object Object]“ a přesně to
 * uživatel viděl místo hlášky, proč se něco neuložilo.
 */
export function textChyby(error: unknown): string {
  const text = textChybyBezZapisu(error);
  ohlasZobrazenouChybu(error, text);
  return text;
}

/** Text chyby bez zápisu do přehledu chyb – pro samotný zápis a interní porovnávání. */
export function textChybyBezZapisu(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const o = error as Record<string, unknown>;
    const casti = [o.message, o.details, o.hint].filter((x): x is string => typeof x === "string" && x.trim() !== "");
    if (casti.length > 0) return casti.join(" ");
  }
  return String(error);
}

export function normalizeError(error: unknown): string {
  if (!error) return tr("Neznámá chyba");

  const errorMessage = textChyby(error);
  const errorCode = getErrorCode(error);
  
  // Servis bez předplatného, nad limitem tarifu nebo pozastavený člen (zápisová brána v DB).
  // bez-prekladu: hláška z databáze, podle které se pozná
  if (errorMessage.includes("Servis je jen pro čtení")) {
    return tr("Servis je jen pro čtení – předplatné skončilo, servis je nad limitem tarifu, nebo je váš účet pozastavený.");
  }

  // Permission errors
  if (errorMessage.includes("Not authorized") || errorMessage.includes("permission") || errorCode === "PGRST301") {
    return tr("Nemáte oprávnění k této akci");
  }
  
  // Supabase project restoring / maintenance (503, 502)
  if (
    /503|502|unavailable|maintenance|restoring/i.test(errorMessage)
  ) {
    return tr("Cloud je dočasně nedostupný (pravděpodobně probíhá obnova projektu). Zkuste to za několik minut.");
  }
  
  // Edge Function unreachable (Tauri desktop / network / functions not deployed)
  if (/failed to send a request to the edge function|edge function/i.test(errorMessage)) {
    return tr("Nelze volat cloudovou funkci (tým). Zkontrolujte připojení k internetu a že je projekt Supabase dostupný. V desktopové aplikaci zkuste restartovat.");
  }

  // Network / connection errors
  if (
    /fetch|network|failed to fetch|load failed|timeout|connection|err_connection/i.test(errorMessage)
  ) {
    return tr("Nelze se připojit k cloudu. Zkontrolujte připojení k internetu a zkuste to znovu.");
  }
  
  // Supabase specific
  if (errorCode === "PGRST116") {
    return tr("Položka nebyla nalezena");
  }
  
  return errorMessage || tr("Došlo k neočekávané chybě.");
}

/** Pro hlášku „e-mail nebyl odeslán“ u pozvánky: při Resend 403 (jen na svůj e-mail) vrátí srozumitelný návod. */
export function formatInviteEmailReason(reason: string): string {
  if (!reason) return tr("E-mail se nepodařilo odeslat.");
  const r = reason.toLowerCase();
  if (
    (r.includes("403") || r.includes("validation_error")) &&
    (r.includes("your own email") || r.includes("verify a domain") || r.includes("only send"))
  ) {
    return tr("S adresou onboarding@resend.dev můžeš posílat jen na svůj e-mail. Aby šly pozvánky i ostatním: v Resend ověř doménu a v Supabase (Edge Functions → Secrets) nastav RESEND_FROM_EMAIL, např. Jobi <noreply@tvoje-domena.cz>.");
  }
  return reason;
}

