/**
 * Zápis selhání edge funkce do `error_logs`, odkud ho čte `alerts-check`.
 *
 * ZÁMĚRNĚ CHUDÉ: ukládá se jen strojový kód, obecná věta a pár technických
 * údajů z bílé listiny (HTTP status, kód chyby Postgresu, počet). Nikdy text
 * SMS, telefon, e-mail, jméno, token ani částky a čísla faktur – hlášky
 * Postgresu a externích API je často obsahují („Key (phone)=(+420…)“), proto
 * se `error.message` do logu nedává vůbec.
 *
 * Kód má tvar `edge.<funkce>.<co>` (např. `edge.sms-send.twilio`). Podle
 * prefixu `edge.` ho `alerts-check` hlásí už od prvního výskytu, jednou za
 * TICHO_HODIN na funkci – víc e-mailů z jedné poruchy nepřijde.
 *
 * Nikdy nehází: chyba logování nesmí shodit funkci, která zrovna řeší chybu.
 */

// deno-lint-ignore no-explicit-any
type Klient = { from: (t: string) => any };

/** Technické údaje, které smějí do logu. Cokoli jiného se zahodí. */
export type DetailChyby = {
  /** HTTP status odpovědi externí služby / naší odpovědi. */
  status?: number;
  /** Kód chyby Postgresu / PostgRESTu (např. 23505) nebo Twilia (21610). */
  kod?: string | number;
  /** Kolik položek selhalo (např. faktur v dávce). */
  pocet?: number;
  /** Krok funkce, kde se to stalo (pevný řetězec z kódu, ne z dat). */
  krok?: string;
  /** Automatický test / E2E – alerts-check to nehlásí. */
  automat?: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Pevné kódy: písmena, číslice, tečka, pomlčka, podtržítko, max. 40 znaků. */
const BEZPECNY_KOD = /^[A-Za-z0-9._-]{1,40}$/;

export function ocistiDetail(d: DetailChyby | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!d) return out;
  if (Number.isInteger(d.status)) out.status = d.status as number;
  if (Number.isInteger(d.pocet)) out.pocet = d.pocet as number;
  if (typeof d.kod === "number" && Number.isInteger(d.kod)) out.kod = d.kod;
  else if (typeof d.kod === "string" && BEZPECNY_KOD.test(d.kod)) out.kod = d.kod;
  if (typeof d.krok === "string" && BEZPECNY_KOD.test(d.krok)) out.krok = d.krok;
  if (d.automat === true) out.automat = true;
  return out;
}

export async function zapisChybu(
  admin: Klient,
  funkce: string,
  co: string,
  zprava: string,
  opts: { serviceId?: string | null; userId?: string | null; detail?: DetailChyby } = {},
): Promise<void> {
  const code = `edge.${funkce}.${co}`.slice(0, 80);
  const context = ocistiDetail(opts.detail);
  try {
    const { error } = await admin.from("error_logs").insert({
      code,
      // Obecná věta z kódu funkce, nikdy z dat požadavku.
      message: zprava.slice(0, 200),
      source: `edge:${funkce}`,
      service_id: opts.serviceId && UUID.test(opts.serviceId) ? opts.serviceId : null,
      user_id: opts.userId && UUID.test(opts.userId) ? opts.userId : null,
      context,
    });
    // Servis mezitím smazaný (FK) – zapsat aspoň bez servisu.
    if (error && opts.serviceId) {
      await admin.from("error_logs").insert({ code, message: zprava.slice(0, 200), source: `edge:${funkce}`, context });
    }
  } catch {
    /* logování nesmí shodit funkci */
  }
  console.error(`[${funkce}] ${code}`, JSON.stringify(context));
}
