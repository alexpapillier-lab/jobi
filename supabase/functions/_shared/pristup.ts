/**
 * Smí servis používat placené funkce?
 *
 * Edge funkce běží jako service_role a databázová pravidla (RLS) je
 * nezastaví. Kontrola modulu (`has_entitlement(…, 'sms')`) sama nestačí:
 * ruční nárok na SMS bez konce platnosti přežije konec předplatného
 * i vypnutí servisu. Proto se před každou placenou operací ptáme
 * `servis_zamceni_duvod` – stejné pravidlo jako v databázi:
 * servis existuje, je zapnutý, má platný přístup a je v limitu tarifu.
 *
 * Při chybě dotazu se nepouští dál (fail closed) – placená operace
 * počká, data se nemění.
 */

// Volně typovaný klient: funkce si ho tvoří různě (createClient s typy i bez).
// deno-lint-ignore no-explicit-any
type Rpc = { rpc: (...args: any[]) => any };

export type Zamceni = { zamceno: false } | { zamceno: true; duvod: string; chyba?: boolean };

/**
 * `userId` (volitelně): přihlášený člen. Pozastavený člen (servis nad
 * limitem tarifu, vlastník ho nevybral mezi aktivní) nesmí nic, i když
 * servis jinak funguje.
 */
export async function zamceniServisu(
  svc: Rpc,
  serviceId: string,
  userId?: string,
  volby: { bezLimitu?: boolean } = {},
): Promise<Zamceni> {
  // bezLimitu: veřejné čtení (ceník, sklad) servisu nad limitem členů/poboček
  // jde dál – stačí zapnutý servis a platný přístup.
  const { data, error } = await svc.rpc("servis_zamceni_duvod", volby.bezLimitu
    ? { p_service_id: serviceId, p_bez_limitu: true }
    : { p_service_id: serviceId });
  if (error) {
    return { zamceno: true, duvod: "Nepodařilo se ověřit předplatné servisu. Zkuste to prosím znovu.", chyba: true };
  }
  if (typeof data === "string" && data.length > 0) return { zamceno: true, duvod: data };
  if (userId) {
    const { data: poz, error: chyba } = await svc.rpc("clen_je_pozastaveny", { p_service_id: serviceId, p_user_id: userId });
    if (chyba) {
      return { zamceno: true, duvod: "Nepodařilo se ověřit členství. Zkuste to prosím znovu.", chyba: true };
    }
    if (poz === true) {
      return { zamceno: true, duvod: "Váš účet je v tomto servisu pozastavený (servis je nad limitem tarifu)." };
    }
  }
  return { zamceno: false };
}

/** HTTP status pro zamčený servis: 503 při chybě ověření, jinak 403 (jako chybějící modul). */
export function statusZamceni(z: Zamceni): number {
  return z.zamceno && z.chyba ? 503 : 403;
}

/**
 * Jen pozastavení člena (bez kontroly předplatného). Pro kroky, které servisu
 * nad limitem pomáhají zpátky do limitu – zrušení pozvánky, odebrání člena.
 * Při chybě vrací true (fail closed).
 */
export async function clenJePozastaveny(svc: Rpc, serviceId: string, userId: string): Promise<boolean> {
  const { data, error } = await svc.rpc("clen_je_pozastaveny", { p_service_id: serviceId, p_user_id: userId });
  if (error) return true;
  return data === true;
}

/* ───────────────────── Dvoufázové ověření (MFA) ───────────────────── */

/**
 * Kdo má zapnuté dvoufázové ověření (ověřený TOTP faktor), smí volat
 * uživatelské edge funkce jen s relací `aal2` – tedy po zadání kódu.
 * Relace jen po hesle (`aal1`) projde přihlášením, ale k datům ne.
 * Stejné pravidlo v databázi: public._mfa_splneno() (migrace
 * 20261231230000_mfa_na_serveru.sql).
 *
 * `getUser()` vrací uživatele i s jeho faktory a zároveň ověří podpis
 * tokenu, takže `aal` se z už ověřeného tokenu jen přečte.
 */
type UzivatelSFaktory = { factors?: Array<{ status?: string | null }> | null } | null | undefined;

/** Úroveň ověření (`aal`) z JWT v hlavičce Authorization nebo z holého tokenu. Bez ověření podpisu. */
export function aalZTokenu(hlavickaNeboToken: string | null | undefined): string | null {
  const token = String(hlavickaNeboToken ?? "").replace(/^Bearer\s+/i, "").trim();
  const cast = token.split(".")[1];
  if (!cast) return null;
  try {
    const b64 = cast.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(cast.length / 4) * 4, "=");
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    return typeof json?.aal === "string" ? json.aal : null;
  } catch {
    return null;
  }
}

/** true = uživatel má ověřený faktor, ale relace není aal2 → odmítnout. */
export function mfaChybi(req: Request, user: UzivatelSFaktory): boolean {
  const maFaktor = (user?.factors ?? []).some((f) => f?.status === "verified");
  if (!maFaktor) return false;
  return aalZTokenu(req.headers.get("Authorization") ?? req.headers.get("authorization")) !== "aal2";
}

/**
 * Totéž pro funkce, které token ověřují přes getClaims() a faktory nemají:
 * při `aal` jiném než aal2 se faktory zjistí přes admin API. Chyba dotazu
 * = odmítnout (fail closed).
 */
export async function mfaChybiPodleId(
  // deno-lint-ignore no-explicit-any
  svc: { auth: { admin: { mfa: { listFactors: (p: { userId: string }) => Promise<any> } } } },
  userId: string,
  aal: unknown,
): Promise<boolean> {
  if (aal === "aal2") return false;
  const { data, error } = await svc.auth.admin.mfa.listFactors({ userId });
  if (error) return true;
  // deno-lint-ignore no-explicit-any
  return ((data?.factors ?? []) as any[]).some((f) => f?.status === "verified");
}

export const MFA_CHYBI_HLASKA =
  "Účet má zapnuté dvoufázové ověření. Přihlaste se znovu a zadejte kód z ověřovací aplikace.";

/** 403 s kódem mfa_required. Ne 401 – klient by token jen obnovil a zkusil znovu se stejným výsledkem. */
export function odpovedMfa(cors: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: MFA_CHYBI_HLASKA, code: "mfa_required" }), {
    status: 403,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}
