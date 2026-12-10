/**
 * Smí uživatel poslat SMS k zakázce? Stejné pravidlo jako RLS zakázek
 * (politika „tickets_jen_vlastni_pobocka“): člen omezený na pobočky vidí
 * zakázku své pobočky, zakázku, která na jeho pobočce fyzicky leží
 * (location_branch_id), a zakázky bez pobočky. Majitel a admin vidí vše.
 *
 * sms-send běží pod service_role, takže RLS za uživatele nikdo neuplatní –
 * bez téhle kontroly poslal technik z Brna SMS k pražské zakázce (nebo do
 * její konverzace) jen tím, že znal id nebo telefon.
 *
 * Rozhodnutí dělá databázová funkce `zakazka_viditelna_podle_mista`, tedy
 * přesně ta, kterou používá RLS, zavolaná klientem s JWT uživatele
 * (auth.uid() je on). Řádek zakázky se čte servisním klientem jen kvůli
 * pobočkám; zakázka jiného servisu je vždy „ne“.
 *
 * Bez Deno API, aby to šlo testovat z vitest (src/lib/smsPristupZakazky.test.ts).
 */

type Odpoved<T> = PromiseLike<{ data: T | null; error: unknown }>;

export type KlientZakazek = {
  from: (tabulka: string) => {
    select: (sloupce: string) => {
      eq: (sloupec: string, hodnota: string) => { maybeSingle: () => Odpoved<RadekZakazky> };
    };
  };
};
export type KlientUzivatele = {
  rpc: (fn: string, args: Record<string, unknown>) => Odpoved<unknown>;
};

type RadekZakazky = { service_id: string; branch_id: string | null; location_branch_id: string | null };

/** "ano" = smí; "ne" = nesmí (403); "chyba" = nepodařilo se ověřit (neposílat, 503). */
export type PristupKZakazce = "ano" | "ne" | "chyba";

export async function smiPsatKZakazce(
  svc: KlientZakazek,
  uzivatel: KlientUzivatele,
  serviceId: string,
  ticketId: string,
): Promise<PristupKZakazce> {
  const { data: t, error } = await svc
    .from("tickets")
    .select("service_id, branch_id, location_branch_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (error) return "chyba";
  if (!t || t.service_id !== serviceId) return "ne";
  const { data: smi, error: chyba } = await uzivatel.rpc("zakazka_viditelna_podle_mista", {
    p_service_id: serviceId,
    p_branch_id: t.branch_id,
    p_location_branch_id: t.location_branch_id,
  });
  if (chyba) return "chyba";
  return smi === true ? "ano" : "ne";
}

/** Zakázky, které je u odeslání potřeba ověřit: z požadavku a ta, ke které už je konverzace. */
export function zakazkyKOvereni(zPozadavku: string | null, zKonverzace: string | null): string[] {
  return [...new Set([zPozadavku, zKonverzace].filter((x): x is string => !!x))];
}

export const HLASKA_CIZI_POBOCKA = "Zakázka patří pobočce, ke které nemáte přístup. SMS k ní nejde poslat.";
