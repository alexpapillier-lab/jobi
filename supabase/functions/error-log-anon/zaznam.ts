/**
 * Očištění chyby od nepřihlášeného volajícího (viz index.ts). Čisté funkce,
 * ať jdou otestovat bez sítě.
 */

const MAX_HLASKA = 500;
const MAX_STACK = 2000;
const MAX_KRATKE = 80;

/** Stejná pravidla jako src/lib/errorLog.ts – klient čistí, server znovu. */
export function vycisti(vstup: string, max: number): string {
  return vstup
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b\d{12,}\b/g, "[imei]")
    .replace(/\+?\d[\d ]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "[telefon]" : m))
    .slice(0, max);
}

function kratky(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = vycisti(v.trim(), MAX_KRATKE);
  return t || null;
}

/** Technická pole kontextu, která smějí do logu. */
const POVOLENY_KONTEXT = ["zapis_odmitnut", "session_id", "misto", "status", "kod", "automat", "dev"] as const;

export type Zaznam = {
  service_id: null;
  user_id: null;
  code: string;
  message: string;
  stack: string | null;
  source: string | null;
  context: Record<string, string | number | boolean>;
  app_version: string | null;
  platform: string | null;
};

export function pripravZaznam(telo: unknown): Zaznam | null {
  if (!telo || typeof telo !== "object") return null;
  const t = telo as Record<string, unknown>;
  const kod = typeof t.code === "string" ? t.code.trim().replace(/[^a-z0-9_.-]/gi, "").slice(0, 60) : "";
  const hlaska = typeof t.message === "string" ? vycisti(t.message.trim(), MAX_HLASKA) : "";
  if (!kod || !hlaska) return null;

  const context: Record<string, string | number | boolean> = { anonymni: true };
  const k = t.context && typeof t.context === "object" ? (t.context as Record<string, unknown>) : {};
  for (const pole of POVOLENY_KONTEXT) {
    const v = k[pole];
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) context[pole] = v;
    else if (typeof v === "string") context[pole] = vycisti(v, MAX_KRATKE);
  }
  const platforma = kratky(t.platform);

  return {
    service_id: null,
    user_id: null,
    code: `anon.${kod.replace(/^anon\./, "")}`,
    message: hlaska,
    stack: typeof t.stack === "string" && t.stack.trim() ? vycisti(t.stack, MAX_STACK) : null,
    source: kratky(t.source),
    context,
    app_version: kratky(t.app_version),
    platform: platforma && /^(macos|windows|web|ios|android|linux)$/.test(platforma) ? platforma : null,
  };
}
