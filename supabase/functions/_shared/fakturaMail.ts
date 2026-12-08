/**
 * Faktura e-mailem: text a předmět se skládají tady na serveru.
 *
 * Dřív je posílal klient a funkce je jen přeposlala – přihlášený člen
 * servisu tak měl odesílač libovolného textu z domény jobi (bezpečnostní
 * audit 8. 12. 2026, nález V2). Teď se z dokladu bere jen číslo, druh
 * a název dodavatele; nic, co by šlo napsat volně.
 *
 * Čisté funkce bez sítě – testuje je vitest (src/lib/fakturaMail.test.ts).
 */

export type DruhDokladu = "invoice" | "proforma" | "credit_note";

export function druhDokladu(kind: unknown): DruhDokladu {
  return kind === "proforma" || kind === "credit_note" ? kind : "invoice";
}

const NAZEV: Record<DruhDokladu, string> = { invoice: "Faktura", proforma: "Zálohová faktura", credit_note: "Dobropis" };
const AKUZATIV: Record<DruhDokladu, string> = { invoice: "fakturu", proforma: "zálohovou fakturu", credit_note: "dobropis" };

/** Jeden řádek, bez řídicích znaků, zkrácený – jde do předmětu a podpisu. */
function radek(s: unknown, max: number): string {
  // eslint-disable-next-line no-control-regex -- řídicí znaky se právě odstraňují
  return String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function nazevDokladu(druh: DruhDokladu): string {
  return NAZEV[druh];
}

export function predmetFaktury(druh: DruhDokladu, cislo: unknown, dodavatel: unknown): string {
  const c = radek(cislo, 40);
  const d = radek(dodavatel, 80);
  return `${NAZEV[druh]} ${c}${d ? ` – ${d}` : ""}`.trim();
}

export function textFaktury(druh: DruhDokladu, cislo: unknown, dodavatel: unknown): string {
  const c = radek(cislo, 40);
  const d = radek(dodavatel, 80);
  return `Dobrý den,\n\nv příloze zasíláme ${AKUZATIV[druh]} č. ${c}.\n\nS pozdravem${d ? `\n${d}` : ""}`;
}

/** Odpověď faktura_email_povol (migrace 20261229140000) → HTTP status a hláška pro obsluhu. */
export function odmitnutiFaktury(r: unknown): { status: number; error: string; code: string } | null {
  const o = (r ?? {}) as Record<string, unknown>;
  if (o.ok === true) return null;
  const strop = typeof o.strop === "number" ? o.strop : null;
  switch (o.duvod) {
    case "nenalezeno":
      return { status: 404, error: "Faktura nenalezena.", code: "nenalezeno" };
    case "adresa":
      return {
        status: 400,
        code: "adresa",
        error: "Fakturu lze poslat jen na e-mail zákazníka z dokladu nebo zakázky. Jinou adresu je potřeba výslovně potvrdit.",
      };
    case "limit_jina_adresa":
      return {
        status: 429,
        code: "limit_jina_adresa",
        error: `Na jiné adresy než zákazníkovi lze poslat nejvýš ${strop ?? "pár"} faktur denně. Další půjdou zítra, nebo se ozvěte podpoře jobi.`,
      };
    case "limit":
      return {
        status: 429,
        code: "limit",
        error: o.zkusebni === true
          ? `Ve zkušebním období lze poslat nejvýš ${strop ?? "pár"} faktur e-mailem denně. Další půjdou zítra.`
          : `Servis dnes dosáhl limitu ${strop ?? ""} faktur e-mailem. Další půjdou zítra, nebo se ozvěte podpoře jobi.`.replace("  ", " "),
      };
    default:
      return { status: 503, code: "chyba", error: "Fakturu teď nejde odeslat. Zkuste to prosím za chvíli." };
  }
}

/**
 * Je zadaná adresa jiná než e-mail zákazníka na dokladu? Pak ji musí obsluha
 * potvrdit (aplikace) a server ji započítá do nižšího limitu. Server navíc
 * uzná i e-mail z karty zákazníka a ze zakázky – to aplikace neví, proto
 * se v ní zeptá i na ně.
 */
export function jinaNezZakaznik(zadana: string, zakaznik: string | null | undefined): boolean {
  const a = zadana.trim().toLowerCase();
  const b = (zakaznik ?? "").trim().toLowerCase();
  return !b || a !== b;
}
