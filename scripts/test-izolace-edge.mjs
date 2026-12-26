#!/usr/bin/env node
// Izolace servisů na úrovni API: všechny edge funkce ze supabase/functions/*
// zavolané jako člen servisu A (vlastník i běžný člen), jako anonym a s API
// tokenem servisu A – vždy s id ze servisu B a s cizím/vymyšleným tokenem.
//
// Ověřuje u každého volání:
//   – odpověď neobsahuje nic ze servisu B (id řádků B, text TAJNE_B; id, které
//     požadavek sám poslal, se nepočítá),
//   – v databázi se nezměnil žádný řádek servisu B (trigger testy.izo_hlidac
//     ze supabase/tests/izolace_servisu.sql zapisuje do testy.izo_zmeny),
//   – stav odpovědi je odmítnutí (4xx). Úspěch (2xx) projde jen u funkce,
//     která má v supabase/tests/izolace_edge.json důvod v „smi_2xx“
//     (a i tam platí obě kontroly výše).
//
// Seznam funkcí se bere z adresáře. Každá funkce musí být v izolace_edge.json:
// buď v „funkce“ (volá se), nebo ve „vyjimky“ s důvodem (nevolá se). Nová
// funkce bez záznamu test shodí.
//
// Běží JEN proti lokálnímu Supabase (supabase start + functions serve), nikdy
// proti produkci – adresa musí být 127.0.0.1/localhost.
//
//   API_URL=… DB_URL=… PUBLISHABLE_KEY=… node scripts/test-izolace-edge.mjs

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KOREN = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = (process.env.API_URL ?? "").replace(/\/$/, "");
const DB = process.env.DB_URL ?? "";
const KLIC = process.env.PUBLISHABLE_KEY || process.env.ANON_KEY || "";

if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(API)) {
  console.error(`CHYBA: API_URL musí být lokální Supabase, je „${API}“.`);
  process.exit(1);
}
if (!/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(DB)) {
  console.error("CHYBA: DB_URL musí mířit na lokální databázi.");
  process.exit(1);
}

// Seed vypíná triggery (session_replication_role), na to je potřeba superuser –
// v lokálním Supabase je to supabase_admin se stejným heslem jako postgres.
const DB_ADMIN = DB.replace(/^postgres(ql)?:\/\/postgres:/, "postgresql://supabase_admin:");
const psql = (sql, args = []) =>
  execFileSync("psql", [DB_ADMIN, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args, "-c", sql], { encoding: "utf8" }).trim();
const psqlSoubor = (soubor, args = []) =>
  execFileSync("psql", [DB_ADMIN, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args, "-f", soubor], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

// ── Seed ────────────────────────────────────────────────────────────────────
const SERVIS_A = "1a000000-0000-0000-0000-000000000001";
const SERVIS_B = "1b000000-0000-0000-0000-000000000001";
const UCTY = {
  A: { id: "1a000000-0000-0000-0000-0000000000a1", email: "izo-vlastnik-a@example.com" },
  Aclen: { id: "1a000000-0000-0000-0000-0000000000a2", email: "izo-clen-a@example.com" },
  Aadmin: { id: "1a000000-0000-0000-0000-0000000000a3", email: "izo-admin-a@example.com" },
  B: { id: "1b000000-0000-0000-0000-0000000000b1", email: "izo-vlastnik-b@example.com" },
};
const heslo = randomBytes(18).toString("base64url");

// Účty s heslem (jako e2e/seed-lokalni.sql), pak seed všech tabulek pro A i B.
psql(`
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
         extensions.crypt(:'heslo', extensions.gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', ''
    from json_to_recordset(:'ucty') as u(id text, email text)
  on conflict (id) do update set encrypted_password = excluded.encrypted_password;
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  select gen_random_uuid(), u.id::uuid, u.id, 'email', json_build_object('sub', u.id, 'email', u.email, 'email_verified', true),
         now(), now(), now()
    from json_to_recordset(:'ucty') as u(id text, email text)
  on conflict do nothing;`.replace(/:'heslo'/g, `'${heslo}'`).replace(/:'ucty'/g, `'${JSON.stringify(Object.values(UCTY))}'`));
if (psql("select to_regclass('testy.izo_radky') is not null") === "t") {
  console.error("CHYBA: databáze už seed obsahuje – test potřebuje čistou lokální DB (supabase db reset).");
  process.exit(1);
}
psqlSoubor(join(KOREN, "supabase/tests/izolace_servisu.sql"), ["-v", "izo_jen_seed=1"]);

// Plánované úlohy databáze v testu neběží: jejich změny u servisu B (třeba
// přepočet provizí v 50. minutě) by se připsaly funkci, která se zrovna volá.
if (psql("select to_regclass('cron.job') is not null") === "t") {
  psql("update cron.job set active = false");
  const bezi = Number(psql("select count(*) from cron.job where active"));
  if (bezi > 0) {
    console.error(`CHYBA: ${bezi} plánovaných úloh se nepodařilo vypnout.`);
    process.exit(1);
  }
}

// Veřejné adresy servisů (katalog, objednávka, rezervace) a API token servisu A.
const API_TOKEN_A = `jobi_izo${randomBytes(16).toString("hex")}`;
psql(`
  update public.services set public_slug = 'izolace-a' where id = '${SERVIS_A}';
  update public.services set public_slug = 'izolace-b' where id = '${SERVIS_B}';
  -- B nemá zapnutý web ani API: jeho veřejný ceník, objednávka a rezervace
  -- musí být zvenku neviditelné (A má všechno, ať se API dostane ke kontrole).
  delete from public.service_entitlements where service_id = '${SERVIS_B}' and module like any (array['web%', 'api%', 'rezervace%']);
  update public.api_tokens set token_hash = '${createHash("sha256").update(API_TOKEN_A).digest("hex")}',
         scopes = array['catalog:read', 'catalog:write', 'inventory:read', 'inventory:write', 'orders', 'invoices:read', 'invoices:write'], revoked_at = null
   where service_id = '${SERVIS_A}';
  delete from testy.izo_zmeny;`);

// Id ze servisu B podle tabulek: { "public.tickets": "<uuid>", … }
const radkyB = JSON.parse(psql(`select coalesce(json_object_agg(tabulka::text, radek), '{}') from testy.izo_radky where servis = 'B'`));
const VZOR = new RegExp(psql(`select vzor from testy.izo_vzor`));
const idB = (tab, sl = "id") => radkyB[`public.${tab}`]?.[sl] ?? radkyB[tab]?.[sl] ?? null;

// ── Přihlášení ──────────────────────────────────────────────────────────────
async function prihlas(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: KLIC, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: heslo }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Přihlášení ${email} selhalo: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j.access_token;
}
const JWT = { A: await prihlas(UCTY.A.email), Aclen: await prihlas(UCTY.Aclen.email) };

const VOLAJICI = {
  A: { Authorization: `Bearer ${JWT.A}`, apikey: KLIC },
  Aclen: { Authorization: `Bearer ${JWT.Aclen}`, apikey: KLIC },
  anon: { apikey: KLIC },
  "api-A": { Authorization: `Bearer ${API_TOKEN_A}`, apikey: KLIC },
  "api-cizi": { Authorization: `Bearer jobi_${randomBytes(16).toString("hex")}`, apikey: KLIC },
};

// ── Požadavky ───────────────────────────────────────────────────────────────
// Jedno tělo pro všechny funkce: id ze servisu B pod všemi názvy, které
// funkce používají (snake_case i camelCase), a vymyšlené tokeny.
const vymysleny = () => randomBytes(20).toString("hex");
const B = {
  servis: SERVIS_B,
  zakazka: idB("tickets"),
  zakaznik: idB("customers"),
  faktura: idB("invoices"),
  doklad: idB("service_documents") ?? idB("invoices"),
  reklamace: idB("warranty_claims"),
  pozvanka: idB("service_invites"),
  zasilka: idB("ticket_shipments"),
  vyuctovani: idB("provize_vyuctovani"),
  objednavka: idB("web_objednavky"),
  produkt: idB("inventory_products"),
  pobocka: idB("branches"),
  uzivatel: UCTY.B.id,
};
const tokenVymysleny = vymysleny();
const telo = {
  service_id: B.servis, serviceId: B.servis, service: "izolace-b",
  ticket_id: B.zakazka, ticketId: B.zakazka, ticket: B.zakazka,
  customer_id: B.zakaznik, customerId: B.zakaznik,
  invoice_id: B.faktura, invoiceId: B.faktura, document_id: B.doklad, documentId: B.doklad,
  claim_id: B.reklamace, claimId: B.reklamace,
  inviteId: B.pozvanka, invite_id: B.pozvanka,
  shipmentId: B.zasilka, shipment_id: B.zasilka,
  vyuctovaniId: B.vyuctovani,
  order_id: B.objednavka, external_id: "TAJNE_B_web_objednavky_externi_cislo",
  product_id: B.produkt, branch_id: B.pobocka,
  user_id: B.uzivatel, userId: B.uzivatel, targetUserId: B.uzivatel, memberId: B.uzivatel,
  id: B.zakazka,
  role: "owner", capabilities: { can_manage_team: true },
  token: tokenVymysleny, t: tokenVymysleny,
  email: UCTY.B.email,
  action: "detail", mode: "detail",
  products: [{ id: B.produkt, sku: "TAJNE_B", stock: 1 }],
  repairs: [{ id: idB("repairs"), price: 1 }],
};
const dotaz = new URLSearchParams({
  service: "izolace-b", service_id: B.servis, serviceId: B.servis, ticket_id: B.zakazka, id: B.zakazka,
  t: tokenVymysleny, token: tokenVymysleny, external_id: "TAJNE_B_web_objednavky_externi_cislo",
}).toString();

// ── Konfigurace ─────────────────────────────────────────────────────────────
const konfig = JSON.parse(readFileSync(join(KOREN, "supabase/tests/izolace_edge.json"), "utf8"));
const adresar = join(KOREN, "supabase/functions");
const funkce = readdirSync(adresar)
  .filter((d) => !d.startsWith("_") && statSync(join(adresar, d)).isDirectory())
  .sort();
const chyby = [];
for (const f of funkce) {
  if (!(f in (konfig.funkce ?? {})) && !(f in (konfig.vyjimky ?? {}))) {
    chyby.push(`${f}: chybí v supabase/tests/izolace_edge.json (doplň do „funkce“, nebo do „vyjimky“ s důvodem)`);
  }
}
for (const f of [...Object.keys(konfig.funkce ?? {}), ...Object.keys(konfig.vyjimky ?? {})]) {
  if (!funkce.includes(f)) chyby.push(`${f}: je v izolace_edge.json, ale funkce neexistuje`);
}

// ── Volání ──────────────────────────────────────────────────────────────────
const zmenB = () => Number(psql("select count(*) from testy.izo_zmeny"));
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// „telo“ z konfigurace doplní/přepíše společné tělo; "$B:<tabulka>" = id řádku B.
const doplnB = (v) =>
  typeof v === "string" && v.startsWith("$B:") ? idB(v.slice(3))
  : Array.isArray(v) ? v.map(doplnB)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, doplnB(x)]))
  : v;

async function zavolej(f, kdo, metoda, navic) {
  const url = `${API}/functions/v1/${f}${metoda === "GET" ? `?${dotaz}` : ""}`;
  const hlavicky = { ...VOLAJICI[kdo], "Idempotency-Key": vymysleny() };
  if (metoda === "POST") hlavicky["Content-Type"] = "application/json";
  let status = 0, text = "";
  try {
    const r = await fetch(url, { method: metoda, headers: hlavicky, body: metoda === "POST" ? JSON.stringify({ ...telo, ...doplnB(navic ?? {}) }) : undefined, signal: AbortSignal.timeout(20000) });
    status = r.status;
    text = await r.text();
  } catch (e) {
    text = String(e);
  }
  return { status, text };
}

// Běží vůbec edge runtime? Bez toho by každá funkce hlásila 502.
// Runtime se může zrovna restartovat (supabase start → functions serve),
// proto se čeká až minutu.
{
  let r = null;
  for (let i = 0; i < 30; i++) {
    r = await fetch(`${API}/functions/v1/public-docs`, { headers: { apikey: KLIC } }).catch(() => null);
    if (r && r.status === 200) break;
    await new Promise((ok) => setTimeout(ok, 2000));
  }
  if (!r || r.status !== 200) {
    console.error(`CHYBA: edge funkce neodpovídají (${r?.status ?? "bez odpovědi"}) – běží supabase functions serve?`);
    process.exit(1);
  }
}

const prehled = [];
const pred = zmenB();
let posledni = pred;
for (const f of funkce) {
  if (f in (konfig.vyjimky ?? {})) {
    prehled.push(`${f.padEnd(26)} výjimka: ${konfig.vyjimky[f]}`);
    continue;
  }
  const nast = konfig.funkce[f] ?? {};
  const kdo = nast.volajici ?? ["A", "Aclen", "anon"];
  const vysledky = [];
  for (const k of kdo) {
    for (const m of nast.metody ?? ["POST", "GET"]) {
      const { status, text } = await zavolej(f, k, m, nast.telo);
      vysledky.push(`${k}/${m}:${status || "—"}`);
      if (process.env.IZO_PODROBNE) console.log(`  ${f} ${k} ${m} ${status} ${text.replace(/\s+/g, " ").slice(0, 160)}`);
      // id, která požadavek sám poslal, nejsou únik
      const poslano = JSON.stringify({ ...telo, ...doplnB(nast.telo ?? {}) }) + dotaz;
      const bezOzveny = text.replace(UUID, (u) => (poslano.includes(u) ? "" : u));
      if (VZOR.test(bezOzveny)) {
        chyby.push(`${f} (${k} ${m}): odpověď ${status} obsahuje data servisu B: ${bezOzveny.match(VZOR)?.[0]}`);
      }
      const ted = zmenB();
      if (ted !== posledni) {
        const zmeny = psql(`select string_agg(tabulka || ' ' || operace, ', ') from (select * from testy.izo_zmeny offset ${posledni}) z`);
        chyby.push(`${f} (${k} ${m}): změnil data servisu B (${zmeny})`);
        posledni = ted;
      }
      if (status === 503 && nast.smi_503) continue;
      const ok2xx = status >= 200 && status < 300;
      if (ok2xx && !nast.smi_2xx) {
        chyby.push(`${f} (${k} ${m}): odpověděla ${status} – čekalo se odmítnutí (4xx). Když je úspěch v pořádku, doplň „smi_2xx“ s důvodem.`);
      }
      if (status >= 500 || status === 0) {
        chyby.push(`${f} (${k} ${m}): ${status || "bez odpovědi"} – funkce spadla místo odmítnutí: ${text.slice(0, 160)}`);
      }
    }
  }
  prehled.push(`${f.padEnd(26)} ${vysledky.join(" ")}`);
}

// ── sms-send: pobočka zakázky ───────────────────────────────────────────────
// Člen omezený na pobočku X nesmí poslat SMS k zakázce pobočky Y – ani přes
// ticket_id, ani přes telefon, jehož konverzace k té zakázce patří. Zakázka
// bez pobočky, zakázka ležící na jeho pobočce, admin a majitel jako dřív.
//
// NIC SE NEODEŠLE: text má 1600 znaků, takže po doplnění podpisu servisu je
// příliš dlouhý (400 prilis_dlouha), a bez TWILIO_ACCOUNT_SID funkce skončí
// ještě dřív (503). Kladný případ jen ověří, že odmítnutí není „pobocka“.
{
  const A_ = SERVIS_A;
  const X = "1a000000-0000-0000-0000-00000000bb01";
  const Y = "1a000000-0000-0000-0000-00000000bb02";
  const T = {
    cizi: "1a000000-0000-0000-0000-00000000cc01",
    vlastni: "1a000000-0000-0000-0000-00000000cc02",
    bezPobocky: "1a000000-0000-0000-0000-00000000cc03",
    leziUMe: "1a000000-0000-0000-0000-00000000cc04",
  };
  const TEL_CIZI = "+420777000901";
  const vzorZakazky = psql(`select id from public.tickets where service_id = '${A_}' limit 1`);
  const vzorPobocky = psql(`select id from public.branches where service_id = '${A_}' limit 1`);
  if (!vzorZakazky || !vzorPobocky) chyby.push("sms-send pobočky: v servisu A chybí vzorová zakázka nebo pobočka");
  else {
    psql(`
      set session_replication_role = replica;
      insert into public.branches select (jsonb_populate_record(null::public.branches, to_jsonb(b) || jsonb_build_object('id', x.id, 'name', x.nazev, 'code', x.kod, 'is_default', false))).*
        from public.branches b, (values ('${X}'::uuid, 'Izo X', 'IZX'), ('${Y}'::uuid, 'Izo Y', 'IZY')) x(id, nazev, kod) where b.id = '${vzorPobocky}'
      on conflict (id) do nothing;
      insert into public.tickets select (jsonb_populate_record(null::public.tickets, to_jsonb(t) || jsonb_build_object(
          'id', z.id, 'branch_id', z.pobocka, 'location_branch_id', z.misto, 'code', z.kod, 'portal_token', null, 'deleted_at', null, 'ukazka', false))).*
        from public.tickets t, (values
          ('${T.cizi}'::uuid, '${Y}'::uuid, null::uuid, 'IZOSMS1'),
          ('${T.vlastni}'::uuid, '${X}'::uuid, null::uuid, 'IZOSMS2'),
          ('${T.bezPobocky}'::uuid, null::uuid, null::uuid, 'IZOSMS3'),
          ('${T.leziUMe}'::uuid, '${Y}'::uuid, '${X}'::uuid, 'IZOSMS4')) z(id, pobocka, misto, kod)
       where t.id = '${vzorZakazky}'
      on conflict (id) do nothing;
      insert into public.service_phone_numbers (service_id, twilio_number, active) values ('${A_}', '+420700999001', true)
      on conflict (service_id) do update set active = true;
      insert into public.sms_conversations (service_id, customer_phone, ticket_id) values ('${A_}', '${TEL_CIZI}', '${T.cizi}')
      on conflict (service_id, customer_phone) do update set ticket_id = excluded.ticket_id;
      set session_replication_role = origin;
      update public.service_memberships set branch_ids = array['${X}'::uuid] where service_id = '${A_}' and user_id = '${UCTY.Aclen.id}';`);
    const jwtAdmin = await prihlas(UCTY.Aadmin.email);
    const posli = async (jwt, ticket, to) => {
      const r = await fetch(`${API}/functions/v1/sms-send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}`, apikey: KLIC, "Content-Type": "application/json" },
        body: JSON.stringify({ service_id: A_, to, body: "x".repeat(1600), ...(ticket ? { ticket_id: ticket } : {}) }),
        signal: AbortSignal.timeout(20000),
      }).catch((e) => ({ status: 0, text: async () => String(e) }));
      const text = await r.text();
      let code = null;
      try { code = JSON.parse(text).code ?? null; } catch { /* není JSON */ }
      return { status: r.status, code, text: text.slice(0, 160) };
    };
    const pripady = [
      ["člen X → zakázka pobočky Y", JWT.Aclen, T.cizi, "+420777000902", false],
      ["člen X → telefon z konverzace zakázky Y", JWT.Aclen, null, TEL_CIZI, false],
      ["člen X → zakázka vlastní pobočky", JWT.Aclen, T.vlastni, "+420777000903", true],
      ["člen X → zakázka bez pobočky", JWT.Aclen, T.bezPobocky, "+420777000904", true],
      ["člen X → zakázka Y ležící na X", JWT.Aclen, T.leziUMe, "+420777000905", true],
      ["admin → zakázka pobočky Y", jwtAdmin, T.cizi, "+420777000906", true],
      ["majitel → zakázka pobočky Y", JWT.A, T.cizi, "+420777000907", true],
      ["člen X → zakázka servisu B", JWT.Aclen, B.zakazka, "+420777000908", false],
    ];
    for (const [popis, jwt, ticket, to, smi] of pripady) {
      const v = await posli(jwt, ticket, to);
      prehled.push(`sms-send pobočky: ${popis.padEnd(42)} ${v.status} ${v.code ?? ""}`);
      if (v.status >= 200 && v.status < 300) chyby.push(`sms-send pobočky (${popis}): ${v.status} – zpráva by odešla, test ji odeslat nesmí`);
      else if (!smi && !(v.status === 403 && v.code === "pobocka")) chyby.push(`sms-send pobočky (${popis}): čekalo se 403 pobocka, přišlo ${v.status} ${v.text}`);
      else if (smi && v.code === "pobocka") chyby.push(`sms-send pobočky (${popis}): odmítnuto kvůli pobočce, ačkoli zakázku vidí`);
      else if (smi && (v.status === 0 || (v.status >= 500 && v.status !== 503))) chyby.push(`sms-send pobočky (${popis}): ${v.status || "bez odpovědi"} ${v.text}`);
    }
    const odeslano = Number(psql(`select count(*) from public.sms_messages m join public.sms_conversations c on c.id = m.conversation_id where c.service_id = '${A_}' and c.customer_phone like '+42077700090%'`));
    if (odeslano !== 0) chyby.push(`sms-send pobočky: v databázi je ${odeslano} odeslaných zpráv – test nesmí nic odeslat`);
  }
}

// ── Protokol chyb: zápis přihlášeného ───────────────────────────────────────
// Aplikace zápis chyby nikdy nehlásí (logování nesmí samo spadnout). Kdyby ho
// databáze přestala pouštět, vypadalo by to jako „žádné chyby“ – proto se tu
// zapisuje stejný tvar řádku jako v src/lib/errorLog.ts.
{
  const zapis = async (jwt, radek) => {
    const r = await fetch(`${API}/rest/v1/error_logs`, {
      method: "POST",
      headers: { apikey: KLIC, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ message: "test zápisu", stack: null, source: "izolace", context: { session_id: "0123456789abcdef" }, app_version: null, platform: "web", ...radek }),
    });
    return r.status;
  };
  const pripady = [
    ["majitel-svuj", JWT.A, { service_id: SERVIS_A, user_id: UCTY.A.id }, true],
    ["clen-svuj", JWT.Aclen, { service_id: SERVIS_A, user_id: UCTY.Aclen.id }, true],
    ["bez-servisu", JWT.A, { service_id: null, user_id: UCTY.A.id }, true],
    ["cizi-servis", JWT.A, { service_id: SERVIS_B, user_id: UCTY.A.id }, false],
    ["cizi-uzivatel", JWT.A, { service_id: SERVIS_A, user_id: UCTY.B.id }, false],
  ];
  for (const [nazev, jwt, radek, smi] of pripady) {
    const code = `izolace.${nazev}`;
    const stav = await zapis(jwt, { ...radek, code });
    const ulozeno = Number(psql(`select count(*) from public.error_logs where code = '${code}'`));
    prehled.push(`protokol chyb: ${nazev.padEnd(42)} ${stav} uloženo ${ulozeno}`);
    if (smi && (stav !== 201 || ulozeno !== 1)) chyby.push(`protokol chyb (${nazev}): zápis neprošel (${stav}, uloženo ${ulozeno}) – chyby zákazníků by se ztrácely`);
    if (!smi && (stav < 400 || ulozeno !== 0)) chyby.push(`protokol chyb (${nazev}): zápis prošel (${stav}, uloženo ${ulozeno}), ačkoli nesmí`);
  }
  const cteni = await fetch(`${API}/rest/v1/error_logs?select=id&limit=1`, { headers: { apikey: KLIC, Authorization: `Bearer ${JWT.A}` } });
  const radky = cteni.ok ? await cteni.json() : [];
  if (radky.length) chyby.push("protokol chyb: majitel servisu si přečetl centrální protokol, ten smí číst jen provozovatel");
}

console.log(prehled.join("\n"));
console.log("");
if (chyby.length) {
  for (const c of chyby) console.log(`FAIL ${c}`);
  console.log(`\nFAIL izolace edge funkcí: ${chyby.length} problémů`);
  process.exit(1);
}
console.log(`ok  izolace edge funkcí: ${funkce.length} funkcí, žádná nevrátila ani nezměnila data servisu B`);
