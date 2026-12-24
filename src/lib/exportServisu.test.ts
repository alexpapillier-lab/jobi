/**
 * Export servisu (GDPR): každá tabulka se service_id musí být vědomě buď
 * v exportu, nebo mezi vynechanými. Nový modul tak z exportu nevypadne tiše.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXPORTOVANE_TABULKY, NEEXPORTOVANE_TABULKY, SKRYTE_SLOUPCE, jeSoukromaZprava, razeniTabulky } from "../../supabase/functions/_shared/exportServisu";

/** Tabulky a jejich sloupce, jak je zakládají migrace. */
function tabulkyZMigraci(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const pridej = (t: string, s: string) => { if (!out.has(t)) out.set(t, new Set()); out.get(t)!.add(s.toLowerCase()); };
  for (const f of readdirSync("supabase/migrations").filter((x) => x.endsWith(".sql")).sort()) {
    const sql = readFileSync(`supabase/migrations/${f}`, "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(/create table (?:if not exists )?(?:public\.)?"?(\w+)"?\s*\(/gi)) {
      const zacatek = m.index! + m[0].length;
      let hloubka = 1;
      let i = zacatek;
      let radek = "";
      const definice: string[] = [];
      for (; hloubka > 0 && i < sql.length; i++) {
        const z = sql[i];
        if (z === "(") hloubka++;
        if (z === ")") hloubka--;
        if ((z === "," && hloubka === 1) || hloubka === 0) { definice.push(radek); radek = ""; } else radek += z;
      }
      for (const d of definice) { const s = /^\s*"?(\w+)"?\s/.exec(d)?.[1]; if (s) pridej(m[1], s); }
    }
    for (const m of sql.matchAll(/alter table (?:only )?(?:if exists )?(?:public\.)?"?(\w+)"?([^;]*);/gi)) {
      for (const c of m[2].matchAll(/add column (?:if not exists )?"?(\w+)"?/gi)) pridej(m[1], c[1]);
    }
    for (const m of sql.matchAll(/drop table (?:if exists )?(?:public\.)?"?(\w+)"?/gi)) out.delete(m[1]);
  }
  return out;
}

describe("export servisu", () => {
  const schema = tabulkyZMigraci();
  const sServisem = [...schema].filter(([, s]) => s.has("service_id")).map(([t]) => t);

  it("každá tabulka se service_id je buď v exportu, nebo vědomě vynechaná", () => {
    expect(sServisem.length).toBeGreaterThan(100);
    const zname = new Set<string>([...EXPORTOVANE_TABULKY, ...Object.keys(NEEXPORTOVANE_TABULKY)]);
    expect(sServisem.filter((t) => !zname.has(t))).toEqual([]);
    expect([...zname].filter((t) => !sServisem.includes(t))).toEqual([]);
    expect(EXPORTOVANE_TABULKY.filter((t) => t in NEEXPORTOVANE_TABULKY)).toEqual([]);
  });

  it("řadí se podle sloupců, které tabulka má", () => {
    for (const t of EXPORTOVANE_TABULKY) for (const s of razeniTabulky(t)) expect(schema.get(t)?.has(s), `${t}.${s}`).toBe(true);
  });

  it("tajemství a odkazy fungující jako heslo se skrývají", () => {
    const podezrele = /token|tajemstvi|secret|heslo|password|klic_sifr/;
    const nalezene = EXPORTOVANE_TABULKY.flatMap((t) => [...(schema.get(t) ?? [])].filter((s) => podezrele.test(s) && !(SKRYTE_SLOUPCE[t] ?? []).includes(s)).map((s) => `${t}.${s}`));
    // Heslo zařízení je údaj zakázky, ostatní jsou jen odkaz na řádek nebo datum platnosti.
    expect(nalezene.sort()).toEqual(["invoices.api_token_id", "tickets.portal_token_expires_at", "web_objednavky.heslo_zarizeni", "web_objednavky.token_id"]);
  });

  it("soukromé zprávy z chatu ven nejdou", () => {
    expect(jeSoukromaZprava({ recipient_id: "a" })).toBe(true);
    expect(jeSoukromaZprava({ recipient_id: null })).toBe(false);
  });
});
