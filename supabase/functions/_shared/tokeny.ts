/**
 * Tokeny veřejného API – tvar, hash a rozsahy.
 *
 * Ukládá se jen SHA-256 otisk. Samotný token vidí uživatel jednou při
 * vytvoření; kdyby se dal přečíst z databáze, byl by únik databáze rovnou
 * přístupem k zápisu.
 *
 * Bez Deno API (crypto.subtle je i v prohlížeči), aby to šlo testovat
 * z vitest – viz src/lib/tokeny.test.ts.
 */

export const ROZSAHY = [
  "catalog:read",
  "catalog:write",
  "inventory:read",
  "inventory:write",
  // Příjem objednávek oprav z webu (POST/GET /v1/orders). Patří k modulu
  // veřejného API ceníku – objednávka vybírá model a opravu z ceníku.
  "orders",
  // Faktury přes API (GET/POST /v1/invoices). Potřebují doplněk API
  // (api_catalog) A Fakturaci (invoices) – viz modulyProRozsah.
  "invoices:read",
  "invoices:write",
] as const;

export type Rozsah = (typeof ROZSAHY)[number];

/** Prefix je schválně viditelný – ať se pozná v logu, co se povalilo. */
export const PREFIX = "jobi_";

export function jeRozsah(x: unknown): x is Rozsah {
  return typeof x === "string" && (ROZSAHY as readonly string[]).includes(x);
}

/** Zahodí neznámé rozsahy a duplicity, pořadí drží podle ROZSAHY. */
export function ocistiRozsahy(vstup: unknown): Rozsah[] {
  const pole = Array.isArray(vstup) ? vstup : [];
  return ROZSAHY.filter((r) => pole.includes(r));
}

/**
 * Nový token. 32 bajtů z crypto.getRandomValues – Math.random() se na
 * tajemství nepoužívá, je předvídatelný.
 */
export function novyToken(): string {
  const bajty = new Uint8Array(32);
  crypto.getRandomValues(bajty);
  const hex = [...bajty].map((b) => b.toString(16).padStart(2, "0")).join("");
  return PREFIX + hex;
}

export async function otisk(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Co se smí ukázat v UI: „jobi_1a2b…9f8e“, ať se token pozná v seznamu. */
export function nahled(token: string): string {
  const telo = token.slice(PREFIX.length);
  return `${PREFIX}${telo.slice(0, 4)}…${telo.slice(-4)}`;
}

/** Hlavní modul API, který musí mít servis zapnutý, aby rozsah něco znamenal. */
export function modulProRozsah(r: Rozsah): ModulApi {
  if (r === "orders" || r.startsWith("invoices")) return "api_catalog";
  return r.startsWith("catalog") ? "api_catalog" : "api_inventory";
}

/**
 * Všechny moduly, které rozsah potřebuje. Faktury přes API jsou součástí
 * doplňku API, ale bez Fakturace (modul `invoices`) nedávají smysl – obojí
 * se kontroluje při vydání tokenu i u každého požadavku.
 */
export function modulyProRozsah(r: Rozsah): Modul[] {
  return r.startsWith("invoices") ? [modulProRozsah(r), "invoices"] : [modulProRozsah(r)];
}

export type ModulApi = "api_catalog" | "api_inventory";
export type Modul = ModulApi | "invoices";

/**
 * Jak se modul jmenuje směrem ven. Chyba z API má říct, co si servis nemá
 * zaplacené, ne jen vypsat klíč z databáze.
 */
export const NAZEV_MODULU: Record<Modul, string> = {
  api_catalog: "Veřejné API – ceník",
  api_inventory: "Veřejné API – sklad",
  invoices: "Fakturace",
};
