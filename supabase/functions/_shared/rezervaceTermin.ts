/**
 * Kontrola termínu z rezervačního formuláře proti otevírací době servisu.
 *
 * Formulář na webu servisu dřív nabízel jakýkoli den včetně zavřených
 * (neděle, svátek nebo den, kdy servis nepracuje) a server termín bral,
 * pokud nebyl v minulosti. Servis pak dostal rezervaci na neděli v 9:00
 * a zákazník e-mail, že ji „máme“. Otevírací doba je v pražském čase,
 * takže se termín přepočítá do Europe/Prague bez ohledu na to, odkud
 * zákazník formulář odeslal.
 *
 * Bez závislostí, aby ji šlo spustit ve vitestu i v edge funkci.
 */

export type OteviraciDoba = {
  /** 1 = pondělí … 7 = neděle. */
  dny: number[];
  /** "HH:MM" */
  od: string;
  do: string;
};

const minuty = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map((x) => Number(x));
  return h * 60 + m;
};

/** Den v týdnu (1–7) a minuta dne termínu v pražském čase. */
export function prazskyDenACas(d: Date): { den: number; minuta: number; datum: string } {
  const casti = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Prague",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const v = (typ: string) => casti.find((p) => p.type === typ)?.value ?? "";
  const den = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(v("weekday")) + 1;
  return { den, minuta: Number(v("hour")) * 60 + Number(v("minute")), datum: `${v("year")}-${v("month")}-${v("day")}` };
}

/**
 * Vrátí důvod odmítnutí (text pro zákazníka), nebo null, když termín sedí.
 * Nesmyslné nastavení (žádný otevřený den, „od“ po „do“) termín neblokuje –
 * na to upozorňuje Nastavení, zákazník za to nemůže.
 */
export function chybaTerminu(d: Date, n: OteviraciDoba): string | null {
  const { den, minuta } = prazskyDenACas(d);
  if (n.dny.length > 0 && !n.dny.includes(den)) return "V tento den máme zavřeno, vyberte prosím jiný den.";
  const od = minuty(n.od);
  const doo = minuty(n.do);
  if (od < doo && (minuta < od || minuta > doo)) return `Vyberte prosím čas v otevírací době (${n.od}–${n.do}).`;
  return null;
}
