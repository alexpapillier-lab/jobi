#!/usr/bin/env node
/**
 * Denní měření spotřeby Supabase vůči kvótám tarifu Pro (workflow supabase-kvoty.yml).
 *
 * 1. Management API /v1 (SUPABASE_USAGE_TOKEN, scoped token jen pro čtení): denní počty
 *    volání edge funkcí z logů projektu. Usage organizace (egress, realtime, logy) /v1 API
 *    nemá a /platform endpoint scoped token nebere → v adminu „nezjištěno“, ne chyba.
 * 2. Zápis do databáze přes psql (SUPABASE_DB_URL): public.jobi_supabase_kvoty_zapis()
 *    doplní metriky měřitelné v DB (velikost DB, úložiště, odhad MAU), spočítá projekci
 *    do konce cyklu a při > 80 % kvóty zapíše `kvota.<metrika>` do error_logs → e-mail
 *    z hodinového hlídače alerts-check.
 *
 * Červeně job skončí jen tehdy, když token chybí nebo API odmítne všechny dotazy (nastavení);
 * i pak se zapíše měření z DB s popisem chyby. Chybějící metriky ani jednotlivé dny ne.
 * Token ani adresa DB se nikdy nevypisují.
 *
 * 3. Ostatní služby (sluzby.mjs): certifikáty, doména, ruční termíny (proměnná
 *    JOBI_TERMINY), vypnuté workflow a neaktivita na GitHubu, buildy Cloudflare Pages.
 *
 * Volby: --nanecisto = jen načte a vypíše, do DB nic nezapíše.
 */
import { spawnSync } from "node:child_process";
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
    throw new Error(`${cesta.split("?")[0]} → HTTP ${r.status}${text ? ` (${text})` : ""}`);
  }
  return r.json();
}

/**
 * Scoped token (jen čtení, analytics:read) nebere nedokumentovaný /platform endpoint
 * s usage organizace („Unsupported access token“). Z dokumentovaného /v1 API jde jen
 * SQL nad logy projektu (GET /logs, retence 7 dní) → denní počty volání edge funkcí za posledních
 * DNI_ZPET celých dní UTC; DB je uloží a sečte za cyklus. Ostatní metriky API = nezjištěno.
 */
const DNI_ZPET = 6;
const SQL_EDGE = "select count() as pocet from logs where source = 'function_edge_logs' limit 1";

async function logy(sql, od, doo) {
  const q = new URLSearchParams({ sql, iso_timestamp_start: od.toISOString(), iso_timestamp_end: doo.toISOString() });
  // logs.all Supabase zrušil (410 Gone) → /logs, stejné parametry, okno nejvýš 24 h, ClickHouse SQL.
  const j = await api(`/v1/projects/${ref}/analytics/endpoints/logs?${q}`);
  if (j?.error) throw new Error(`logs: ${typeof j.error === "string" ? j.error : JSON.stringify(j.error).slice(0, 200)}`);
  return Array.isArray(j?.result) ? j.result : [];
}

async function nactiZLogu() {
  if (!token) throw new Error("Chybí secret SUPABASE_USAGE_TOKEN – měří se jen to, co jde z databáze.");
  const dnes = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const edge = {};
  const chyby = [];
  for (let i = DNI_ZPET; i >= 1; i--) {
    const od = new Date(dnes.getTime() - i * 86_400_000);
    const doo = new Date(od.getTime() + 86_400_000);
    try {
      const n = Number((await logy(SQL_EDGE, od, doo))[0]?.pocet);
      if (Number.isFinite(n)) edge[od.toISOString().slice(0, 10)] = n;
    } catch (e) { chyby.push(e instanceof Error ? e.message : String(e)); }
  }
  // Všechny dny odmítnuté = token nefunguje (to je chyba nastavení); jinak jen chybějící dny.
  if (Object.keys(edge).length === 0 && chyby.length) throw new Error(chyby[0]);
  return { dny: { edge }, chyby };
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


let dny = null;
let chyba = null;
try {
  const z = await nactiZLogu();
  dny = z.dny;
  for (const [den, n] of Object.entries(z.dny.edge)) console.log(`  volání edge funkcí ${den}: ${n}`);
  if (z.chyby.length) console.log(`::notice::Některé dny z logů se nenačetly (${z.chyby.length}×): ${z.chyby[0]}`);
} catch (e) {
  chyba = e instanceof Error ? e.message : String(e);
  console.log(`::error::Management API: ${chyba}`);
}
console.log("::notice::Egress, cached egress, realtime zprávy a spojení a log ingestion se scoped tokenem změřit nejdou – v adminu „nezjištěno“, kontrola v dashboardu → Usage.");

const sluzby = await zkontrolujSluzby({
  hosty: ["appjobi.com", "www.appjobi.com", "api.appjobi.com", "capture.appjobi.com", `${ref}.supabase.co`],
  domena: "appjobi.com",
  repo: process.env.GITHUB_REPOSITORY || "alexpapillier-lab/jobi",
  githubToken: process.env.GITHUB_TOKEN?.trim(),
  terminy: process.env.JOBI_TERMINY,
  // Prázdná nebo neplatná proměnná = výchozí 500 (tarif Free); výstup to řekne.
  pagesLimit: process.env.PAGES_BUILDY_LIMIT,
  nahledoveVetve: process.env.PAGES_NAHLEDOVE_VETVE,
});
for (const s of sluzby) {
  console.log(`  [${s.stav.padEnd(7)}] ${s.nazev}: ${s.hodnota}`);
  if (s.stav === "pozor" || s.stav === "problem") console.log(`::warning::${s.nazev}: ${s.hodnota}${s.detail ? ` – ${s.detail}` : ""}`);
}

if (nanecisto) {
  console.log("Nanečisto – do databáze se nic nezapsalo.");
  // Červeně jen když selhalo samotné měření API (chybí token, všechny dny odmítnuté) nebo zápis
// (výjimka výš). Stav pozor/problém u kvót a ostatních služeb job neshodí – ten jde jako
// poplach kvota.* do error_logs a e-mailem z alerts-check.
process.exit(chyba ? 1 : 0);
}
if (!dbUrl) {
  console.log("::error::Chybí secret SUPABASE_DB_URL – měření nejde uložit.");
  process.exit(1);
}

const vysledek = zapis({ metriky: null, dny, chyba, beh: behUrl, sluzby });
console.log(`Uloženo (cyklus ${vysledek.cyklusOd.slice(0, 10)} – ${vysledek.cyklusDo.slice(0, 10)}).`);
for (const p of vysledek.prekroceni ?? []) {
  console.log(`::warning::${p.klic}: ${p.procent != null ? `projekce do konce cyklu ${p.procent} % kvóty` : p.stav} – zapsáno do error_logs (kvota.${p.klic}).`);
}
// Červeně jen když selhalo samotné měření API (chybí token, všechny dny odmítnuté) nebo zápis
// (výjimka výš). Stav pozor/problém u kvót a ostatních služeb job neshodí – ten jde jako
// poplach kvota.* do error_logs a e-mailem z alerts-check.
process.exit(chyba ? 1 : 0);
