import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Pravidlo: každá tabulka se sloupcem `service_id` má zápisovou bránu tarifů
 * (`trg_brana_zapisu` → `public._brana_zapisu()`), nebo je výslovně
 * ve výjimkách (`supabase/tests/brana_zapisu_vyjimky.txt`).
 *
 * Brána vznikla migrací 20261208110000_tarify_doplneni.sql a ta ji přidala
 * smyčkou na všechny tabulky, které tehdy existovaly. Novou tabulku žádná
 * smyčka nepokryje – bez triggeru by do ní šlo zapisovat i v servisu, který
 * je jen pro čtení (konec předplatného, nad limitem, pozastavený člen).
 *
 * Tohle je statická kontrola nad SQL migrací, ať běží v CI bez databáze.
 * Přesnou kontrolu nad skutečnou databází dělá `npm run test:migrace`
 * a dotaz v jobi-interni:docs/MIGRATIONS_SAFETY.md.
 */

const koren = join(__dirname, "..", "..");
const MIGRACE = join(koren, "supabase", "migrations");
const BRANA = "20261208110000_tarify_doplneni.sql";

export function nactiVyjimky(text: string): Set<string> {
  return new Set(
    text
      .split("\n")
      .map((r) => r.replace(/#.*/, "").trim())
      .filter(Boolean),
  );
}

/** Tabulky, kterým migrace přidává sloupec service_id (create table i alter table). */
export function tabulkySeServiceId(sql: string): string[] {
  const bezKomentaru = sql.replace(/--[^\n]*/g, "");
  const nalezene = new Set<string>();
  const create = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(([\s\S]*?)\n\s*\)\s*;/gi;
  for (const m of bezKomentaru.matchAll(create)) {
    if (/(^|[\s,(])service_id\s/i.test(m[2])) nalezene.add(m[1].toLowerCase());
  }
  const alter = /alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s+add\s+column\s+(?:if\s+not\s+exists\s+)?service_id\s/gi;
  for (const m of bezKomentaru.matchAll(alter)) nalezene.add(m[1].toLowerCase());
  return [...nalezene];
}

/** Tabulky, na které migrace zakládá trigger brány. */
export function tabulkySBranou(sql: string): string[] {
  const re = /create\s+trigger\s+trg_brana_zapisu[\s\S]*?\bon\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?[\s\S]*?_brana_zapisu\s*\(/gi;
  return [...sql.matchAll(re)].map((m) => m[1].toLowerCase());
}

describe("zápisová brána tarifů u tabulek se service_id", () => {
  const soubory = readdirSync(MIGRACE).filter((f) => f.endsWith(".sql")).sort();
  const vyjimky = nactiVyjimky(readFileSync(join(koren, "supabase", "tests", "brana_zapisu_vyjimky.txt"), "utf8"));

  it("migrace brány existuje a výjimky odpovídají jejímu poli `vynechat`", () => {
    expect(soubory).toContain(BRANA);
    const text = readFileSync(join(MIGRACE, BRANA), "utf8");
    const pole = text.match(/vynechat\s+text\[\]\s*:=\s*array\[([\s\S]*?)\];/);
    expect(pole, "v migraci brány chybí pole vynechat").toBeTruthy();
    const vMigraci = [...pole![1].matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]);
    for (const t of vMigraci) expect(vyjimky.has(t), `${t} je vynechaná v migraci, ale ne v brana_zapisu_vyjimky.txt`).toBe(true);
  });

  it("každá tabulka se service_id založená po zavedení brány má trigger nebo výjimku", () => {
    const poBrane = soubory.filter((f) => f > BRANA);
    const sBranou = new Set(poBrane.flatMap((f) => tabulkySBranou(readFileSync(join(MIGRACE, f), "utf8"))));
    const chybi: string[] = [];
    for (const f of poBrane) {
      for (const t of tabulkySeServiceId(readFileSync(join(MIGRACE, f), "utf8"))) {
        if (!sBranou.has(t) && !vyjimky.has(t)) chybi.push(`${t} (${f})`);
      }
    }
    expect(
      chybi,
      "Nové tabulky se service_id bez zápisové brány – doplň do migrace " +
        "`create trigger trg_brana_zapisu before insert or update or delete on public.<tabulka> " +
        "for each row execute function public._brana_zapisu();` (jobi-interni:docs/MIGRATIONS_SAFETY.md, bod 5) " +
        "nebo zdůvodněnou výjimku do supabase/tests/brana_zapisu_vyjimky.txt",
    ).toEqual([]);
  });
});

describe("rozpoznání tabulek v SQL (samotná kontrola)", () => {
  it("najde service_id v create table i alter table", () => {
    const sql = `
      create table if not exists public.nova (
        id uuid primary key,
        service_id uuid not null references public.services(id)
      );
      create table public.bez (id uuid primary key, nazev text);
      alter table public.stara add column if not exists service_id uuid;
      -- create table public.v_komentari (service_id uuid);
    `;
    expect(tabulkySeServiceId(sql).sort()).toEqual(["nova", "stara"]);
  });

  it("pozná trigger brány", () => {
    const sql = `create trigger trg_brana_zapisu
      before insert or update or delete on public.nova
      for each row execute function public._brana_zapisu();`;
    expect(tabulkySBranou(sql)).toEqual(["nova"]);
  });

  it("bez triggeru by tabulka neprošla", () => {
    const sql = "create table public.zapomenuta (\n  id uuid,\n  service_id uuid\n);";
    expect(tabulkySeServiceId(sql)).toEqual(["zapomenuta"]);
    expect(tabulkySBranou(sql)).toEqual([]);
  });
});
