/**
 * Frekvenční limity na uživatele (tabulka limity_uzivatelu, funkce
 * limit_zapocitej v migraci 20261231120000_limity_uzivatelu.sql).
 *
 * Edge funkce běží jako service_role, takže si limit musí hlídat samy.
 * Každé okno se započítá zvlášť; odmítnuté volání se nezapočítá.
 * Při chybě databáze se nepouští dál (fail closed, 503) – drahá akce
 * počká, nic se nerozbije.
 */

// deno-lint-ignore no-explicit-any
type Rpc = { rpc: (...args: any[]) => any };

export type OknoLimitu = { okno_s: number; max: number; hlaska: string };

export type VysledekLimitu = { ok: true } | { ok: false; status: 429 | 503; error: string; retryAfter?: number };

export async function zapocitejLimity(
  svc: Rpc,
  userId: string,
  akce: string,
  okna: OknoLimitu[],
): Promise<VysledekLimitu> {
  // Od nejdelšího okna: kdo vyčerpal denní limit, nespotřebuje si zbytečně
  // i minutový.
  const serazena = [...okna].sort((a, b) => b.okno_s - a.okno_s);
  for (const o of serazena) {
    const { data, error } = await svc.rpc("limit_zapocitej", {
      p_user: userId,
      p_akce: akce,
      p_okno_s: o.okno_s,
      p_max: o.max,
    });
    if (error) {
      return { ok: false, status: 503, error: "Nepodařilo se ověřit limit. Zkuste to prosím za chvíli znovu." };
    }
    if (data !== true) return { ok: false, status: 429, error: o.hlaska, retryAfter: o.okno_s };
  }
  return { ok: true };
}

/** Limity generování PDF (document-pdf) – každé volání platí čas prohlížeče v Cloudflare. */
export const LIMITY_PDF: OknoLimitu[] = [
  {
    okno_s: 60,
    max: 30,
    hlaska: "Za poslední minutu jste vytvořili příliš mnoho PDF (nejvýš 30 za minutu). Chvíli počkejte, nebo dokument uložte přes tiskový dialog.",
  },
  {
    okno_s: 24 * 3600,
    max: 400,
    hlaska: "Dnes jste vytvořili příliš mnoho PDF na serveru (nejvýš 400 za den). Dokument uložte přes tiskový dialog.",
  },
];

/** Zakládání servisů (service-create): nejvýš jeden za 10 minut. */
export const LIMITY_ZALOZENI_SERVISU: OknoLimitu[] = [
  {
    okno_s: 600,
    max: 1,
    hlaska: "Servis jste založili před chvílí. Další můžete založit nejdřív za 10 minut.",
  },
];
