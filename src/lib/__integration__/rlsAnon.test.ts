import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tablesFromSql, classifyAnonResponse, type AnonVerdict } from "./rlsAnonKlasifikace";

/**
 * Ověřuje, že s anon klíčem není zvenčí vidět nic, co vidět nemá.
 *
 * PROČ TENHLE TEST EXISTUJE:
 * 2. 9. 2026 se ukázalo, že tabulky capture_tokens a draft_capture_photos
 * nemají zapnuté RLS. S pouhým anon klíčem – který je vestavěný v každé
 * instalaci aplikace i ve veřejné capture stránce – vracely 22 platných
 * tokenů a veřejné URL fotek zákaznických zařízení. Nikdo si toho půl roku
 * nevšiml, protože to nic nekontrolovalo.
 *
 * Test se dívá na SKUTEČNOU databázi, ne na migrace. Migrace můžou být
 * v pořádku a produkce přesto ne – třeba když se nenasadily.
 *
 * Seznam tabulek se čte z migrací, takže nová tabulka je pokrytá
 * automaticky. Když u ní někdo zapomene RLS, test spadne.
 *
 * CO JE V POŘÁDKU A CO NE (viz rlsAnonKlasifikace.ts):
 * - 200 a prázdné pole = RLS anonymovi nic nepustí,
 * - 401/403 s kódem 42501 = anon na tabulku nemá ani GRANT (od září 2026
 *   většina tabulek, viz audit oprávnění) – API odpovědělo a zamítlo,
 * - 200 a neprázdné pole = ÚNIK,
 * - 401 bez 42501 („Invalid API key“, vypnuté legacy klíče), chyba sítě,
 *   jiný stav = nedovolali jsme se, test nic neověřil → chyba.
 * Do 7. 12. 2026 test bral za „dovolání“ jen odpověď s polem a chtěl jich
 * víc než polovinu. Když tabulek s odebraným GRANTem přibylo, padal se
 * zavádějící hláškou o špatném klíči, ačkoli klíč i URL byly v pořádku.
 *
 * Bez SUPABASE údajů se přeskočí, aby nerozbil běžný `npm test`.
 */

const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY;

/**
 * Spouští se jen s RUN_INTEGRATION=1.
 *
 * Vitest si sám načítá .env, takže bez téhle podmínky by test běžel při
 * každém `npm test` – tedy by se každý běh testů dotazoval produkce
 * a bez internetu by selhal. Vývojáři má `npm test` fungovat i v letadle.
 */
const enabled = process.env.RUN_INTEGRATION === "1" && Boolean(url && anonKey);

/** Tabulky, kde je čitelnost anonymem ZÁMĚR. Přidávat jen s odůvodněním. */
const PUBLIC_BY_DESIGN = new Set<string>([
  // zatím žádné
]);

/**
 * Tabulka, která musí na produkci existovat. Když ji API nezná (PGRST205),
 * díváme se na jiný projekt nebo prázdnou databázi.
 */
const KOTEVNI_TABULKA = "tickets";

function tablesFromMigrations(): string[] {
  const dir = join(process.cwd(), "supabase", "migrations");
  const files = readdirSync(dir)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf-8"));
  return tablesFromSql(files).filter((t) => !PUBLIC_BY_DESIGN.has(t));
}

async function selectAsAnon(table: string): Promise<AnonVerdict> {
  try {
    const res = await fetch(`${url}/rest/v1/${table}?select=*&limit=1`, {
      headers: { apikey: anonKey!, Authorization: `Bearer ${anonKey}` },
    });
    return classifyAnonResponse(res.status, await res.text());
  } catch (e) {
    return { kind: "unreachable", detail: `síť: ${(e as Error).message}` };
  }
}

describe.skipIf(!enabled)("RLS: anonymní přístup", () => {
  let tables: string[] = [];

  beforeAll(() => {
    tables = tablesFromMigrations();
  });

  it("v migracích je co kontrolovat", () => {
    expect(tables.length).toBeGreaterThan(20);
    expect(tables).toContain(KOTEVNI_TABULKA);
  });

  it("žádná tabulka nevrací anonymovi data", async () => {
    const leaking: string[] = [];
    const missing: string[] = [];
    const unreachable: string[] = [];
    let empty = 0;
    let denied = 0;

    // Nejdřív jeden dotaz, který musí projít: odhalí špatný klíč nebo
    // projekt hned a srozumitelně, místo stovky stejných chyb.
    const kotva = await selectAsAnon(KOTEVNI_TABULKA);
    expect(
      kotva.kind,
      `Dotaz na ${KOTEVNI_TABULKA} se nedovolal API (${kotva.detail ?? kotva.kind}). ` +
        (kotva.kind === "badKey"
          ? "API klíč neplatí – zkontroluj secret VITE_SUPABASE_ANON_KEY (nebo VITE_SUPABASE_PUBLISHABLE_KEY)."
          : kotva.kind === "missing"
            ? "Tabulka v projektu neexistuje – VITE_SUPABASE_URL nejspíš míří na jiný projekt."
            : "Zkontroluj VITE_SUPABASE_URL a dostupnost Supabase.")
    ).toMatch(/^(empty|denied|leak)$/);

    for (const table of tables) {
      const v = await selectAsAnon(table);
      switch (v.kind) {
        case "empty": empty++; break;
        case "denied": denied++; break;
        case "leak": leaking.push(table); break;
        case "missing": missing.push(table); break;
        default: unreachable.push(`${table} (${v.detail ?? v.kind})`);
      }
    }

    console.info(
      `RLS anon: ${tables.length} tabulek – ${empty}× prázdné pole, ${denied}× zamítnuto (42501), ` +
        `${leaking.length}× data, ${missing.length}× v API neexistuje` +
        (missing.length ? ` (${missing.join(", ")})` : "") +
        `, ${unreachable.length}× bez odpovědi.`
    );

    // Pojistka proti planému testu: každý dotaz musí dostat odpověď API,
    // která říká „nic“ (prázdné pole nebo 42501). Neplatný klíč, výpadek
    // nebo cizí odpověď znamenají, že jsme nic neověřili.
    expect(
      unreachable,
      "Tyhle dotazy nedostaly odpověď PostgRESTu – test by jinak prošel, aniž by cokoli ověřil. " +
        "Zkontroluj VITE_SUPABASE_URL a klíč."
    ).toEqual([]);

    // Tabulka z migrací, kterou API nezná: buď ještě nenasazená migrace
    // (na main chvíli normální), nebo jiný projekt. Jednotky jsou v pořádku,
    // většina ne.
    expect(
      missing.length,
      `API nezná ${missing.length} z ${tables.length} tabulek – VITE_SUPABASE_URL ` +
        "nejspíš míří na jiný projekt, nebo nejsou nasazené migrace."
    ).toBeLessThanOrEqual(Math.max(5, tables.length * 0.1));

    expect(
      leaking,
      leaking.length
        ? `Tyhle tabulky vracejí data komukoli s anon klíčem: ${leaking.join(", ")}. ` +
          "Zapni na nich RLS (ALTER TABLE … ENABLE ROW LEVEL SECURITY), nebo je " +
          "přidej do PUBLIC_BY_DESIGN, pokud je to opravdu záměr."
        : ""
    ).toEqual([]);
  }, 120_000);
});
