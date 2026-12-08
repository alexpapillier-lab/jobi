/**
 * Čištění textů provozního centra před zobrazením, kopírováním a exportem.
 *
 * Stejná pravidla jako SQL `_provoz_sanitizuj` (migrace 20261223100000): data
 * z databáze už vyčištěná přicházejí, tohle je druhá pojistka na klientu – hlavně
 * pro diagnostický report, který odchází do schránky nebo souboru.
 * Raději zamaskovat víc než pustit ven token, heslo, e-mail nebo telefon.
 */

const PRAVIDLA: readonly [RegExp, string][] = [
  // JWT (access/refresh token, anon i service klíč Supabase)
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.?[A-Za-z0-9_-]*/g, "[jwt]"],
  // Authorization: Bearer/Basic …
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [token]"],
  // klíč=hodnota / "klíč": "hodnota" u citlivých názvů
  [/((?:password|passwd|pwd|heslo|token|secret|apikey|api_key|api-key|authorization|access_token|refresh_token|client_secret|service_role|private_key)["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, "$1[skryto]"],
  // e-maily
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  // známé prefixy klíčů (Stripe, Resend, GitHub, Slack)
  [/\b(?:sk|pk|rk|whsec|re|ghp|gho|github_pat|xox[abp])_[A-Za-z0-9_]{12,}/g, "[klic]"],
  // dlouhé náhodné řetězce bez prefixu
  [/[A-Za-z0-9_-]{40,}/g, "[klic]"],
  // telefony, IMEI, čísla účtů: 9 a víc číslic (smí být oddělené jednou mezerou)
  [/(?<![A-Za-z0-9]|[0-9A-Fa-f]{4}-)\+?\d(?: ?\d){8,}(?![A-Za-z0-9])/g, "[cislo]"], // poslední blok UUID není telefon
];

/** Vyčistí text; `max` ořízne výsledek (výchozí 500 znaků). */
export function sanitizuj(text: string | null | undefined, max = 500): string {
  if (!text) return "";
  let s = String(text);
  for (const [vzor, nahrada] of PRAVIDLA) s = s.replace(vzor, nahrada);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Vyčistí všechny řetězce v objektu (pro kontext chyby a export). */
export function sanitizujHodnoty<T>(v: T, max = 200): T {
  if (typeof v === "string") return sanitizuj(v, max) as T;
  if (Array.isArray(v)) return v.map((x) => sanitizujHodnoty(x, max)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sanitizujHodnoty(x, max)])) as T;
  return v;
}

/** Zbylo v textu něco, co vypadá jako tajemství nebo kontakt? (pojistka reportu a testů) */
export function obsahujeCitlive(text: string): boolean {
  return /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/.test(text)
    || /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text)
    || /(?<![A-Za-z0-9]|[0-9A-Fa-f]{4}-)\+?\d(?: ?\d){8,}(?![A-Za-z0-9])/.test(text)
    || /\b(?:sk|pk|rk|whsec|ghp)_[A-Za-z0-9_]{12,}/.test(text)
    || /(?:password|heslo|client_secret|api_key|apikey)["']?\s*[:=]\s*["']?(?!\[skryto\])[^\s"',;&}]+/i.test(text);
}
