/**
 * Jobi admin: pravomoci pozvaných lidí v edge funkcích.
 *
 * Rozhoduje databáze – funkce `admin_smi(pravomoc)` (migrace
 * 20270210100000_admin_lide_pravomoci.sql): vlastník (root owner) smí vše,
 * pozvaný jen zaškrtnuté pravomoci a jen dokud je aktivní; platí i pravidlo
 * dvoufázového ověření. Volá se klientem s tokenem uživatele, takže edge
 * funkce nerozhoduje sama a odebrání přístupu platí hned.
 *
 * Chyba dotazu = nesmí (fail closed). Dokud migrace není nasazená, RPC
 * neexistuje a odpověď je „ne“ – vlastníka funkce dál poznají podle
 * ROOT_OWNER_ID, takže pořadí nasazení (migrace → funkce) nic nerozbije.
 */

// deno-lint-ignore no-explicit-any
type Klient = { rpc: (fn: string, args?: Record<string, unknown>) => any };

import type { AdminPravomoc } from "./adminMail.ts";
export type { AdminPravomoc };

/** Je to účet vlastníka Jobi (ROOT_OWNER_ID)? */
export function jeVlastnik(userId: string | null | undefined): boolean {
  const root = Deno.env.get("ROOT_OWNER_ID")?.trim().toLowerCase();
  return !!root && !!userId && userId.toLowerCase() === root;
}

/** Smí přihlášený uživatel (klient s jeho tokenem) tuhle pravomoc? */
export async function adminSmi(userClient: Klient, pravomoc: AdminPravomoc): Promise<boolean> {
  try {
    const { data, error } = await userClient.rpc("admin_smi", { p_pravomoc: pravomoc });
    return !error && data === true;
  } catch {
    return false;
  }
}

/**
 * Zapíše citlivou akci do záznamu pod jménem toho, kdo ji dělá. Vrací false,
 * když se zápis nepovedl – volající pak akci NEPROVEDE (bez záznamu žádný zásah).
 */
export async function adminZaznam(
  userClient: Klient,
  akce: string,
  o: { serviceId?: string | null; detail?: Record<string, unknown> | null; denne?: boolean } = {},
): Promise<boolean> {
  try {
    const { error } = await userClient.rpc("admin_audit_akce", {
      p_akce: akce,
      p_service_id: o.serviceId ?? null,
      p_detail: o.detail ?? null,
      p_denne: o.denne === true,
    });
    if (error) console.error("[admin] záznam akce se nezapsal:", akce, error.message);
    return !error;
  } catch (e) {
    console.error("[admin] záznam akce – výjimka:", akce, e instanceof Error ? e.message : String(e));
    return false;
  }
}
