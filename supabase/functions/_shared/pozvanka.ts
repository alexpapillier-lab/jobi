/**
 * Kód pozvánky při opakovaném pozvání téhož e-mailu.
 *
 * Pozvánka je v tabulce jedna na dvojici (servis, e-mail) a zapisuje se
 * `upsert`em. Dřív si každé pozvání vygenerovalo nový kód, takže druhé kliknutí
 * na „Pozvat" přepsalo kód z prvního e-mailu a ten přestal platit. Když se
 * kliklo víckrát za sebou (dialog se při odesílání nijak neměnil), dostal
 * pozvaný pět e-mailů a platil jen poslední – ostatní hlásily „Pozvánka
 * nenalezena“.
 *
 * Čekající pozvánka, která ještě neprošla, si proto kód nechává; jen se znovu
 * pošle e-mail a prodlouží platnost. Nový kód dostane jen ten, kdo žádnou
 * použitelnou pozvánku nemá – tedy první pozvání, pozvánka už přijatá
 * (pozvání po odebrání z týmu) nebo propadlá.
 */

export type ExistujiciPozvanka = {
  token: string | null;
  expires_at: string | null;
  accepted_at: string | null;
} | null | undefined;

/**
 * Vrátí kód, který se má použít. `novy` je funkce, která vyrobí čerstvý kód;
 * volá se jen když je potřeba, aby šlo v testu poznat, že se nevolala.
 */
export function kodPozvanky(
  existujici: ExistujiciPozvanka,
  email: string,
  ted: Date,
  novy: () => string,
): { token: string; zachovany: boolean } {
  // Pozvánka bez e-mailu se k žádné jiné nepáruje – sdílený kód by mohl
  // omylem převzít cizí pozvánku.
  const kod = existujici?.token?.trim();
  const platna =
    email.trim() !== "" &&
    !!kod &&
    !existujici?.accepted_at &&
    !!existujici?.expires_at &&
    new Date(existujici.expires_at).getTime() > ted.getTime();
  return platna ? { token: kod!, zachovany: true } : { token: novy(), zachovany: false };
}

// ── Společné věci pro edge funkce pozvánek a jejich e-maily ───────────────

/** Jak dlouho pozvánka platí (od vytvoření i od „Poslat znovu“). */
export const PLATNOST_DNI = 14;

/** Konec platnosti pozvánky vytvořené / znovu poslané v čase `ted`. */
export function konecPlatnosti(ted: Date): Date {
  return new Date(ted.getTime() + PLATNOST_DNI * 86_400_000);
}

/** Role tak, jak ji vidí lidé (stejně jako v Týmu). */
export function nazevRole(role: string | null | undefined): string {
  if (role === "owner") return "vlastník";
  if (role === "admin") return "administrátor";
  return "člen týmu";
}

/** Co role v servisu smí – jedna věta do e-mailu a na stránku přijetí. */
export function popisRole(role: string | null | undefined): string {
  if (role === "owner") return "Jako vlastník budete mít plný přístup včetně nastavení, týmu a předplatného.";
  if (role === "admin") return "Jako administrátor budete moct spravovat zakázky, nastavení servisu i tým.";
  return "Jako člen týmu budete pracovat se zakázkami, zákazníky a skladem podle oprávnění, která vám servis nastaví.";
}

/** Datum česky v pražském čase: „23. 12. 2026“. */
export function datumCesky(d: Date | string): string {
  const datum = typeof d === "string" ? new Date(d) : d;
  return new Intl.DateTimeFormat("cs-CZ", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    timeZone: "Europe/Prague",
  }).format(datum);
}

/** Rozumná e-mailová adresa (bez mezer, jeden zavináč, tečka v doméně). */
export function jeEmail(s: string): boolean {
  const v = s.trim();
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** E-mail do porovnání a uložení: bez mezer kolem, malými písmeny. */
export function normalizujEmail(s: string | null | undefined): string {
  return String(s ?? "").trim().toLowerCase();
}

/**
 * Proč e-mail s pozvánkou neodešel – věta pro správce v Týmu.
 * Do aplikace nikdy nejde odpověď Resendu ani názvy proměnných prostředí.
 */
export function duvodNeodeslani(stav: number | "bez_klice" | "vyjimka", telo = ""): string {
  if (stav === "bez_klice") return "Odesílání e-mailů není na serveru nastavené. Pošlete pozvanému odkaz sami (Kopírovat odkaz).";
  if (stav === 429) {
    return /pojistk/i.test(telo)
      ? "Odesílání e-mailů je teď dočasně pozastavené. Zkuste to později, nebo pošlete odkaz sami."
      : "Za poslední dobu odešlo příliš mnoho e-mailů. Zkuste to za chvíli, nebo pošlete odkaz sami.";
  }
  if (stav === 422 || stav === 400) return "E-mailová adresa nevypadá platně. Zkontrolujte ji, případně pozvánku zrušte a pošlete znovu.";
  return "E-mail se teď nepodařilo odeslat. Zkuste „Poslat znovu“, nebo pošlete odkaz sami.";
}

