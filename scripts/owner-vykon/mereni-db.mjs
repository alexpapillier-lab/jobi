/**
 * Časy klíčových RPC a dotazů Owner 2.0 nad syntetickými daty (bod 34).
 *
 *   node scripts/owner-vykon/mereni-db.mjs vykon_30 vykon_300 vykon_1000
 *   node scripts/owner-vykon/mereni-db.mjs --plany vykon_1000   # vnořené plány (auto_explain)
 *
 * Databáze připraví scripts/owner-vykon/db.sh (vlastní cluster na portu
 * 55447 – nikdy ne sdílený Supabase 54321/54322 ani produkce).
 *
 * Metodika: každý dotaz běží jako `explain (analyze, format json)` v roli
 * `authenticated` s JWT root ownera (stejně jako z Owneru přes PostgREST,
 * tedy včetně RLS u přímých čtení tabulek). 1 zahřívací běh + 5 měřených,
 * hlásí se medián a rozsah „Execution Time“ (bez sítě, PostgRESTu a JSON
 * serializace v PostgRESTu). Nic se nezapisuje.
 *
 * --plany: místo časů vypíše pro každý dotaz vnořené plány z auto_explain
 * (log_nested_statements) a označí sekvenční skeny nad tabulkami > 10 000 řádků.
 */
import { spawnSync } from "node:child_process";

const PSQL = process.env.PSQL ?? "/opt/homebrew/opt/postgresql@17/bin/psql";
const PORT = process.env.PGPORT_VYKON ?? "55447";
const args = process.argv.slice(2);
const plany = args.includes("--plany");
const databaze = args.filter((a) => !a.startsWith("--"));
if (!databaze.length) { console.error("Použití: node scripts/owner-vykon/mereni-db.mjs [--plany] vykon_30 …"); process.exit(1); }

function psql(db, sql) {
  const r = spawnSync(PSQL, ["-h", "127.0.0.1", "-p", PORT, "-U", "postgres", "-d", db, "-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${db}: ${r.stderr}`);
  return { out: r.stdout, err: r.stderr };
}

/** Úvod každého sezení: JWT root ownera a role jako z PostgRESTu. */
const uvod = (db) => {
  const root = psql(db, "select public.root_owner_id();").out.trim();
  return `set request.jwt.claims = '{"sub":"${root}","role":"authenticated"}';\nset role authenticated;\n`;
};

/** Servis s nejvíc zakázkami (nejhorší případ detailu) a servis s provizemi. */
function parametry(db) {
  const [s, p] = psql(db, `select (select service_id from tickets group by 1 order by count(*) desc limit 1),
    (select n.service_id from provize_nastaveni n join provize_polozky p using (service_id) group by 1 order by count(*) desc limit 1);`).out.trim().split("|");
  const otisk = psql(db, "select public._chyba_otisk(code, message) from error_logs where service_id is not null limit 1;").out.trim();
  return { S: s, P: p || s, OTISK: otisk };
}

const obdobi = new Date().toISOString().slice(0, 7);
/** [skupina, název, SQL] – SQL je přesně to, co Owner posílá (sloupce, filtry, limity). */
const DOTAZY = [
  ["Přehled", "owner_aktivita_servisu(30)", "select * from owner_aktivita_servisu(30)"],
  ["Přehled", "platby_prehled(měsíc)", `select * from platby_prehled('${obdobi}')`],
  ["Přehled", "jobi_faktury_servisy()", "select * from jobi_faktury_servisy()"],
  ["Přehled", "sms_owner_prehled()", "select * from sms_owner_prehled()"],
  ["Analytika", "owner_denni_rada(S, 30 d)", "select * from owner_denni_rada(':S', now() - interval '30 days', now(), now() - interval '30 days')"],
  ["Analytika", "owner_denni_rada(S, 730 d)", "select * from owner_denni_rada(':S', now() - interval '730 days', now(), now() - interval '30 days')"],
  ["Analytika", "owner_pouziti_funkci(30 d, S)", "select * from owner_pouziti_funkci(now() - interval '30 days', ':S')"],
  ["Analytika", "owner_pouziti_funkci(30 d, vše)", "select * from owner_pouziti_funkci(now() - interval '30 days', null)"],
  ["Detail", "owner_servis_profil(S)", "select * from owner_servis_profil(':S')"],
  ["Detail", "crm 360: owner_audit servisu", "select * from owner_audit where service_id = ':S' order by id desc limit 300"],
  ["Detail", "crm 360: platby servisu", "select id, obdobi, castka, zaplaceno_at, poznamka from platby where service_id = ':S' order by zaplaceno_at desc limit 200"],
  ["Ekonomika", "owner_spotreba_servisu(měsíc)", "select * from owner_spotreba_servisu(date_trunc('month', now()), now())"],
  ["Ekonomika", "jobi_spotreba_prehled()", "select * from jobi_spotreba_prehled()"],
  ["Ekonomika", "naklady (24 měs.)", "select * from naklady where (obdobi_do >= now() - interval '24 months' or uhrazeno >= now() - interval '24 months' or stav = 'k_uhrade' or stav = 'ocekavany') order by obdobi_od desc limit 20000"],
  ["Ekonomika", "provize_polozky (24 měs.)", "select service_id, provize, vyuctovani_id, vyrazeno, zapsano_at from provize_polozky where zapsano_at >= now() - interval '24 months' limit 50000"],
  ["Ekonomika", "platby_ceny (vše)", "select service_id, platne_od, zdroj, cena_mesicne, aktivni, rezim, zruseno_k from platby_ceny order by platne_od limit 50000"],
  ["Ekonomika", "faktury: jednorázové položky", "select p.castka, p.druh, f.id, f.vystaveno, f.stav, f.service_id, f.druh, f.obdobi, f.splatnost from jobi_faktury_polozky p join jobi_faktury f on f.id = p.faktura_id where p.druh in ('jednorazova','oprava') and f.vystaveno >= now() - interval '24 months' limit 20000"],
  ["Provize", "provize_prehled(P)", "select * from provize_prehled(':P')"],
  ["Provize", "provize_cekajici(P)", "select * from provize_cekajici(':P')"],
  ["CRM", "crm_zajemci", "select * from crm_zajemci where archivovano_at is null order by updated_at desc limit 5000"],
  ["CRM", "crm_ukoly", "select * from crm_ukoly where stav in ('otevreny','rozpracovany') or dokonceno_at >= now() - interval '90 days' order by termin asc nulls last limit 5000"],
  ["CRM", "crm_zakaznici", "select * from crm_zakaznici limit 10000"],
  ["CRM", "crm_kontakty", "select * from crm_kontakty where archivovano_at is null limit 20000"],
  ["CRM", "crm_poznamky (požadavky 90 d)", "select * from crm_poznamky where typ = 'pozadavek' and archivovano_at is null and created_at >= now() - interval '90 days' limit 2000"],
  ["CRM", "owner_audit (100)", "select * from owner_audit order by id desc limit 100"],
  ["Provoz", "owner_provoz_stav()", "select * from owner_provoz_stav()"],
  ["Provoz", "owner_chyby_skupiny(7 d)", "select * from owner_chyby_skupiny(now() - interval '7 days', now(), null, null, null, null, false)"],
  ["Provoz", "owner_chyby_skupiny(30 d, S)", "select * from owner_chyby_skupiny(now() - interval '30 days', now(), ':S', null, null, null, false)"],
  ["Provoz", "owner_chyby_vyskyty(otisk)", "select * from owner_chyby_vyskyty(':OTISK', 30)"],
  ["Provoz", "owner_diagnostika_servisu(S)", "select * from owner_diagnostika_servisu(':S')"],
  ["Provoz", "owner_kontroly_integrity()", "select * from owner_kontroly_integrity()"],
  ["Provoz", "owner_sms_doruceni(30)", "select * from owner_sms_doruceni(30)"],
  ["Provoz", "owner_verze()", "select * from owner_verze()"],
  ["Růst", "rust_tydenni_rady(12)", "select * from rust_tydenni_rady(12, null)"],
  ["Růst", "rust_milniky_servisu()", "select * from rust_milniky_servisu(null)"],
  ["Růst", "rust_aktivita_obdobi(30 d)", "select * from rust_aktivita_obdobi(now() - interval '30 days', now(), null)"],
  ["Růst", "rust_pouziti_obdobi(30 d)", "select * from rust_pouziti_obdobi(now() - interval '30 days', now(), null)"],
  ["Růst", "rust_adopce_mesicne(12 měs.)", "select * from rust_adopce_mesicne(now() - interval '12 months', null)"],
  ["Růst", "rust_chyby_obdobi(30 d)", "select * from rust_chyby_obdobi(now() - interval '30 days', now(), null)"],
  ["Feedback", "feedback_pozadavky", "select id, typ, nazev, popis, priorita, stav, prijato, poznamka, github_url, roadmapa, sloucen_do, sloucen_duvod, created_at from feedback_pozadavky order by prijato desc limit 1000"],
  ["Feedback", "feedback_zdroje", "select id, pozadavek_id, service_id, zakaznik, kanal, prijato, poznamka, zruseno_at from feedback_zdroje order by prijato desc limit 1000"],
];

const filtr = process.env.DOTAZY ? new RegExp(process.env.DOTAZY) : null;
const dosad = (sql, p) => sql.replaceAll(":S", p.S).replaceAll(":P", p.P).replaceAll(":OTISK", p.OTISK);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const f1 = (n) => (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n).toString()).replace(".", ",");

const vysledky = {};
for (const db of databaze) {
  const p = parametry(db);
  const u = uvod(db);
  for (const [skupina, nazev, sql] of DOTAZY) {
    if (filtr && !filtr.test(nazev)) continue;
    const q = dosad(sql, p);
    if (plany) {
      const { err } = psql(db, `load 'auto_explain';\nset auto_explain.log_min_duration = 0;\nset auto_explain.log_analyze = on;\nset auto_explain.log_nested_statements = on;\nset auto_explain.log_level = notice;\nset client_min_messages = notice;\n${u}${q};\n`);
      const seq = [...err.matchAll(/Seq Scan on (\w+)[^\n]*actual time=[\d.]+\.\.([\d.]+) rows=(\d+) loops=(\d+)/g)]
        .filter((m) => Number(m[3]) * Number(m[4]) >= 10000 || Number(m[2]) > 5)
        .map((m) => `${m[1]} (${m[3]} ř. × ${m[4]}, ${m[2]} ms)`);
      console.log(`${db} | ${nazev} | ${seq.length ? "SEQ: " + [...new Set(seq)].join(", ") : "bez velkých seq scanů"}`);
      continue;
    }
    const casy = [];
    const sezeni = u + Array.from({ length: 6 }, () => `explain (analyze, format json) ${q};`).join("\n");
    const { out } = psql(db, sezeni);
    for (const m of out.matchAll(/"Execution Time": ([\d.]+)/g)) casy.push(Number(m[1]));
    const mereni = casy.slice(1);
    (vysledky[`${skupina}|${nazev}`] ??= {})[db] = { med: median(mereni), min: Math.min(...mereni), max: Math.max(...mereni) };
    process.stderr.write(`${db} ${nazev}: ${f1(median(mereni))} ms\n`);
  }
}

if (!plany) {
  console.log(`| Oblast | Dotaz | ${databaze.join(" | ")} |`);
  console.log(`|---|---|${databaze.map(() => "---:").join("|")}|`);
  for (const [klic, r] of Object.entries(vysledky)) {
    const [skupina, nazev] = klic.split("|");
    console.log(`| ${skupina} | ${nazev} | ${databaze.map((d) => (r[d] ? `${f1(r[d].med)} (${f1(r[d].min)}–${f1(r[d].max)})` : "–")).join(" | ")} |`);
  }
}
