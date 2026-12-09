#!/usr/bin/env node
/**
 * Denní měření spotřeby Supabase vůči kvótám tarifu Pro (workflow supabase-kvoty.yml).
 *
 * 1. Management API (SUPABASE_USAGE_TOKEN): usage organizace za aktuální cyklus.
 * 2. Zápis do databáze přes psql (SUPABASE_DB_URL): public.jobi_supabase_kvoty_zapis()
 *    doplní metriky měřitelné v DB (velikost DB, úložiště, odhad MAU), spočítá projekci
 *    do konce cyklu a při > 80 % kvóty zapíše `kvota.<metrika>` do error_logs → e-mail
 *    z hodinového hlídače alerts-check.
 *
 * I když API selže (chybí token, Supabase změní endpoint), zapíše se aspoň měření z DB
 * s popisem chyby a job skončí červeně, ať je to vidět v GitHub Actions.
 * Token ani adresa DB se nikdy nevypisují.
 *
 * 3. Ostatní služby (sluzby.mjs): certifikáty, doména, ruční termíny (proměnná
 *    JOBI_TERMINY), vypnuté workflow a neaktivita na GitHubu, buildy Cloudflare Pages.
 *
 * Volby: --nanecisto = jen načte a vypíše, do DB nic nezapíše.
 */
import { spawnSync } from "node:child_process";
import { mapujUsage } from "./usage.mjs";
import { zkontrolujSluzby } from "./sluzby.mjs";

const API = "https://api.supabase.com";
const nanecisto = process.argv.includes("--nanecisto");
const token = process.env.SUPABASE_USAGE_TOKEN?.trim();
const dbUrl = process.env.SUPABASE_DB_URL?.trim();
const ref = process.env.PROJECT_REF?.trim() || "ijtvcgolsdsrquqbvjrz";
const behUrl = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : null;

async function api(cesta) {
  const r = await fetch(`${API}${cesta}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!r.ok) {
    const text = (await r.text().catch(() => "")).slice(0, 200).replace(/\s+/g, " ");
    throw new Error(`${cesta.replace(/\/organizations\/[^/]+/, "/organizations/…")} → HTTP ${r.status}${text ? ` (${text})` : ""}`);
  }
  return r.json();
}

async function nactiUsage() {
  if (!token) throw new Error("Chybí secret SUPABASE_USAGE_TOKEN – měří se jen to, co jde z databáze.");
  const projekt = await api(`/v1/projects/${ref}`);
  const slug = process.env.ORG_SLUG?.trim() || projekt.organization_slug || projekt.organization_id;
  if (!slug) throw new Error("Projekt nevrátil organizaci (organization_slug/organization_id).");
  return mapujUsage(await api(`/platform/organizations/${encodeURIComponent(slug)}/usage`));
}

function zapis(mereni) {
  // JSON jde přes proměnnou psql na stdin (-c proměnné nedosazuje); :'m' ho bezpečně uvozovkuje.
  const r = spawnSync("psql", [dbUrl, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-v", `m=${JSON.stringify(mereni)}`, "-f", "-"], {
    input: "select public.jobi_supabase_kvoty_zapis(:'m'::jsonb);\n",
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`Zápis do databáze selhal: ${(r.stderr || "").replace(/postgres(ql)?:\/\/\S+/g, "postgres://…").trim().slice(0, 300)}`);
  return JSON.parse(r.stdout.trim());
}

const GB = 1e9;
const popis = (k, v) => (["egress", "cached_egress", "storage", "db", "logy"].includes(k) ? `${(v / GB).toFixed(2)} GB` : String(v));

let metriky = null;
let chyba = null;
try {
  const u = await nactiUsage();
  metriky = u.metriky;
  if (u.nezname.length) console.log(`::notice::API nevrátilo metriky: ${u.nezname.join(", ")} (doplní se z DB, kde to jde).`);
} catch (e) {
  chyba = e instanceof Error ? e.message : String(e);
  console.log(`::error::Management API: ${chyba}`);
}

if (metriky) for (const [k, v] of Object.entries(metriky)) console.log(`  ${k.padEnd(18)} ${popis(k, v)}`);

const sluzby = await zkontrolujSluzby({
  hosty: ["appjobi.com", "www.appjobi.com", "api.appjobi.com", "capture.appjobi.com", `${ref}.supabase.co`],
  domena: "appjobi.com",
  repo: process.env.GITHUB_REPOSITORY || "alexpapillier-lab/jobi",
  githubToken: process.env.GITHUB_TOKEN?.trim(),
  terminy: process.env.JOBI_TERMINY,
  pagesLimit: Number(process.env.PAGES_BUILDY_LIMIT) || 500,
});
for (const s of sluzby) {
  console.log(`  [${s.stav.padEnd(7)}] ${s.nazev}: ${s.hodnota}`);
  if (s.stav === "pozor" || s.stav === "problem") console.log(`::warning::${s.nazev}: ${s.hodnota}${s.detail ? ` – ${s.detail}` : ""}`);
}

if (nanecisto) {
  console.log("Nanečisto – do databáze se nic nezapsalo.");
  process.exit(chyba ? 1 : 0);
}
if (!dbUrl) {
  console.log("::error::Chybí secret SUPABASE_DB_URL – měření nejde uložit.");
  process.exit(1);
}

const vysledek = zapis({ metriky, chyba, beh: behUrl, sluzby });
console.log(`Uloženo (cyklus ${vysledek.cyklusOd.slice(0, 10)} – ${vysledek.cyklusDo.slice(0, 10)}).`);
for (const p of vysledek.prekroceni ?? []) {
  console.log(`::warning::${p.klic}: ${p.procent != null ? `projekce do konce cyklu ${p.procent} % kvóty` : p.stav} – zapsáno do error_logs (kvota.${p.klic}).`);
}
process.exit(chyba ? 1 : 0);
