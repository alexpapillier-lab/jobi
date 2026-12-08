/**
 * Pomocné funkce pro integrační test rlsAnon.test.ts. Jsou zvlášť, aby se
 * daly otestovat běžným `npm test` bez sítě (rlsAnonKlasifikace.test.ts).
 */

export type AnonVerdict = {
  /**
   * empty   – 200 a prázdné pole: API odpovědělo, RLS nic nepustilo (OK)
   * denied  – 401/403 s kódem 42501: anon nemá GRANT, API zamítlo (OK)
   * leak    – 200 a neprázdné pole: anonym vidí data (ÚNIK)
   * missing – 404 PGRST205: tabulka v API neexistuje (nenasazená/zrušená)
   * badKey  – 401 bez 42501: neplatný nebo vypnutý API klíč (CHYBA)
   * unreachable – cokoli jiného, včetně chyby sítě (CHYBA)
   */
  kind: "empty" | "denied" | "leak" | "missing" | "badKey" | "unreachable";
  detail?: string;
};

export function classifyAnonResponse(status: number, body: string): AnonVerdict {
  let parsed: unknown = undefined;
  try {
    parsed = JSON.parse(body);
  } catch {
    // není JSON – nejspíš HTML chybová stránka nebo cizí server
  }

  if (status === 200 && Array.isArray(parsed)) {
    return parsed.length > 0 ? { kind: "leak" } : { kind: "empty" };
  }

  const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as { code?: unknown; message?: unknown })
    : null;
  const code = typeof obj?.code === "string" ? obj.code : undefined;
  const message = typeof obj?.message === "string" ? obj.message : undefined;
  const detail = `HTTP ${status}${code ? ` ${code}` : ""}${message ? `: ${message.slice(0, 80)}` : ""}`;

  if ((status === 401 || status === 403) && code === "42501") return { kind: "denied", detail };
  if (status === 404 && code === "PGRST205") return { kind: "missing", detail };
  if (status === 401) return { kind: "badKey", detail };
  return { kind: "unreachable", detail: obj ? detail : `HTTP ${status}, odpověď není JSON PostgRESTu` };
}

/**
 * Tabulky ze `public`, které po proběhnutí všech migrací (v daném pořadí)
 * existují: `create table` přidá, pozdější `drop table` odebere.
 * Komentáře se vynechají („…vznikla v create table bez jména“ není tabulka).
 */
export function tablesFromSql(migrations: string[]): string[] {
  const found = new Set<string>();
  const re =
    /\b(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\b(?!\.)/gi;
  for (const raw of migrations) {
    const sql = raw
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/--[^\n]*/g, " ")
      .replace(/"/g, "");
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql))) {
      const name = m[2].toLowerCase();
      if (m[1].toLowerCase() === "create") found.add(name);
      else found.delete(name);
    }
  }
  return [...found].sort();
}
