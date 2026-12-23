/**
 * Jobi admin: pravomoci pozvaných lidí v edge funkcích.
 *
 * Rozhoduje databáze – funkce `admin_smi(pravomoc)` (migrace
 * 20270210100000_admin_lide_pravomoci.sql): vlastník (root owner) smí vše,
 * pozvaný jen zaškrtnuté pravomoci, jen dokud je aktivní a jen s relací po
 * dvoufázovém ověření. Volá se klientem s tokenem uživatele, takže edge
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

/** Akce, které smí server zapsat do záznamu (stejný výčet hlídá databáze). */
export type AdminAkce = "kontakty_zobrazeni" | "narok_udelen" | "narok_odebran";

/**
 * Zapíše citlivou akci do záznamu pod jménem toho, kdo ji dělá. Zapisuje SERVER
 * (klient se service klíčem, funkce admin_audit_server) – z prohlížeče do záznamu
 * nezapíše nikdo, takže pozvaný nemůže podvrhnout cizí akci. Vrací false, když se
 * zápis nepovedl – volající pak akci NEPROVEDE (bez záznamu žádný zásah).
 * „kontakty_zobrazeni“ se zapisuje nejvýš jednou za den a člověka.
 */
export async function adminZaznam(
  svc: Klient,
  userId: string,
  akce: AdminAkce,
  o: { serviceId?: string | null; detail?: Record<string, unknown> | null } = {},
): Promise<boolean> {
  try {
    const { error } = await svc.rpc("admin_audit_server", {
      p_kdo: userId,
      p_akce: akce,
      p_service_id: o.serviceId ?? null,
      p_detail: o.detail ?? null,
    });
    if (error) console.error("[admin] záznam akce se nezapsal:", akce, error.message);
    return !error;
  } catch (e) {
    console.error("[admin] záznam akce – výjimka:", akce, e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * Smí pozvaný s pravomocí „tarify“ změnit tento nárok? Vrací důvod odmítnutí, nebo null.
 * Vlastník smí vše. Pozvaný nesmí:
 *  – modul „access“ (udělit bez platnosti i odebrat = odemknout nebo zamknout zákazníka),
 *  – nároky servisu, jehož je sám členem.
 */
export function narokOdmitnut(o: { vlastnik: boolean; modul: string; clenServisu: boolean }): string | null {
  if (o.vlastnik) return null;
  if (o.modul === "access") return "Přístup servisu do aplikace mění jen vlastník.";
  if (o.clenServisu) return "U servisu, jehož jste členem, nároky měnit nesmíte.";
  return null;
}

type StavNaroku = { active?: boolean | null; valid_until?: string | null; quota?: number | null } | null | undefined;

/** Co se o změně nároku zapíše do záznamu: modul, nová platnost a počet, a stav před změnou. */
export function detailNaroku(modul: string, po: { platnost: string | null; kvota: number | null } | null, pred: StavNaroku): Record<string, unknown> {
  return {
    modul,
    ...(po ? { platnost: po.platnost, kvota: po.kvota } : {}),
    puvodni: pred ? { aktivni: pred.active === true, platnost: pred.valid_until ?? null, kvota: pred.quota ?? null } : null,
  };
}

const JEN_VLASTNIK_SNIZUJE = "Snížit nebo zrušit počet (členové, pobočky, SMS) smí jen vlastník – servis by to mohlo zamknout.";

/**
 * Pozvaný s „tarify“ nesmí u modulů počítaných na kusy nic snížit: zrušit nárok,
 * snížit počet (ani z „bez omezení“ na číslo), zkrátit platnost, ani nastavit
 * počet pod to, kolik servis právě využívá. Jinak by snížením zamkl cizí servis.
 * Vrací důvod odmítnutí, nebo null. Vlastník smí vše.
 */
export function kvotaOdmitnuta(o: {
  vlastnik: boolean; kvotovy: boolean; akce: "grant" | "revoke";
  nova: number | null; novaPlatnost: string | null; puvodni: StavNaroku; vyuziti: number | null; ted?: Date;
}): string | null {
  if (o.vlastnik || !o.kvotovy) return null;
  if (o.akce === "revoke") return JEN_VLASTNIK_SNIZUJE;
  const ted = (o.ted ?? new Date()).getTime();
  const cas = (d: string | null | undefined) => (d ? new Date(d).getTime() : null);
  const stara = cas(o.puvodni?.valid_until);
  const plati = !!o.puvodni && o.puvodni.active === true && (stara === null || (Number.isFinite(stara) && stara > ted));
  if (plati) {
    const puvodniPocet = o.puvodni?.quota ?? null;
    if (o.nova !== null && (puvodniPocet === null || o.nova < puvodniPocet)) return JEN_VLASTNIK_SNIZUJE;
    const novaDo = cas(o.novaPlatnost);
    if (novaDo !== null && (stara === null || !Number.isFinite(novaDo) || novaDo < stara)) return JEN_VLASTNIK_SNIZUJE;
  }
  if (o.nova !== null && o.vyuziti !== null && o.nova < o.vyuziti) {
    return `Servis teď využívá ${o.vyuziti}. Nižší počet smí nastavit jen vlastník.`;
  }
  return null;
}
