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
