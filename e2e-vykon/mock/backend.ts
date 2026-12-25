/**
 * Falešný Supabase pro výkonnostní měření bez sítě a bez produkce.
 *
 * Aplikace se sestaví s VITE_SUPABASE_URL=http://jobi-mock.test (adresa,
 * která neexistuje) a Playwright všechny požadavky na ni obslouží odsud:
 * přihlášení, PostgREST nad tabulkami v paměti (eq/neq/is/in/ilike/or,
 * řazení, offset/limit, jeden řádek, počet), RPC a edge funkce.
 *
 * Měří se tak klient – vykreslení, filtrování, hledání, detail – nad
 * přesně daným počtem zakázek (100 / 1 000 / 10 000 / 50 000) a stejnými
 * daty před optimalizací i po ní. Síť se nesimuluje; počty dotazů a bajty
 * se počítají z odpovědí, takže je vidět i objem dat.
 */
import type { Page, Route } from "@playwright/test";
import { zakazkyPocty, zakazkySeznam } from "./seznamServeru";

export const MOCK_URL = "http://jobi-mock.test";
export const SERVIS = "aaaaaaaa-0000-4000-8000-000000000001";
export const UZIVATEL = "11111111-1111-4111-8111-111111111111";
export const POBOCKA = "bbbbbbbb-0000-4000-8000-000000000001";

type Radek = Record<string, any>;
export type Tabulky = Record<string, Radek[]>;

/** Deterministický generátor (stejná data v každém běhu). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const uuid = (pfx: string, i: number) => `${pfx}-0000-4000-8000-${i.toString(16).padStart(12, "0")}`;

const JMENA = ["Novák", "Svoboda", "Novotný", "Dvořák", "Černý", "Procházka", "Kučera", "Veselý", "Horák", "Němec", "Marek", "Pospíšil", "Hájek", "Jelínek", "Král"];
const KRESTNI = ["Jan", "Petr", "Jana", "Eva", "Tomáš", "Lucie", "Martin", "Karel", "Tereza", "Pavel"];
const ZARIZENI = ["iPhone 13", "iPhone 14 Pro", "Samsung Galaxy S23", "Xiaomi Redmi Note 12", "iPad Air", "MacBook Air M2", "Pixel 8", "iPhone 12 mini"];
const ZAVADY = ["Rozbitý displej", "Nedrží baterie", "Nenabíjí", "Nefunguje mikrofon", "Prasklé zadní sklo", "Nejde zapnout", "Voda v zařízení"];
const STAVY = [
  { key: "received", label: "Přijato", bg: "#e0f2fe", fg: "#075985", is_final: false, order_index: 1 },
  { key: "in_progress", label: "V opravě", bg: "#fef9c3", fg: "#854d0e", is_final: false, order_index: 2 },
  { key: "waiting_parts", label: "Čeká na díl", bg: "#fae8ff", fg: "#86198f", is_final: false, order_index: 3 },
  { key: "done", label: "Hotovo", bg: "#dcfce7", fg: "#166534", is_final: false, order_index: 4 },
  { key: "issued", label: "Vydáno", bg: "#f1f5f9", fg: "#334155", is_final: true, order_index: 5 },
];

export function vytvorData(pocetZakazek: number): Tabulky {
  const r = rng(42 + pocetZakazek);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const pocetZakazniku = Math.max(1, Math.round(pocetZakazek * 0.8));
  const ted = Date.parse("2026-12-07T09:00:00Z");
  const customers: Radek[] = [];
  for (let i = 0; i < pocetZakazniku; i++) {
    const jmeno = `${pick(KRESTNI)} ${pick(JMENA)}`;
    customers.push({
      id: uuid("cccccccc", i), service_id: SERVIS, name: jmeno,
      phone: `+420 7${String(10000000 + Math.floor(r() * 89999999)).slice(0, 8)}`,
      email: `zakaznik${i}@example.test`, company: null, ico: null, dic: null, note: null,
      address_street: null, address_city: null, address_zip: null,
      created_at: new Date(ted - i * 3_600_000).toISOString(), updated_at: new Date(ted - i * 3_600_000).toISOString(),
      version: 1, deleted_at: null,
    });
  }
  const tickets: Radek[] = [];
  for (let i = 0; i < pocetZakazek; i++) {
    const z = customers[Math.floor(r() * customers.length)];
    const vytvoreno = new Date(ted - i * 1_800_000 - Math.floor(r() * 600_000)).toISOString();
    const stav = i < pocetZakazek * 0.15 ? pick(STAVY.slice(0, 4)).key : (r() < 0.85 ? "issued" : pick(STAVY).key);
    const cena = 500 + Math.floor(r() * 4000);
    tickets.push({
      id: uuid("dddddddd", i), service_id: SERVIS, code: `ZK${String(100000 + pocetZakazek - i)}`,
      title: pick(ZARIZENI), status: stav, notes: pick(ZAVADY),
      customer_id: z.id, customer_name: z.name, customer_phone: z.phone, customer_email: z.email,
      customer_address_street: null, customer_address_city: null, customer_address_zip: null, customer_company: null, customer_ico: null, customer_info: null,
      device_serial: String(350000000000000 + Math.floor(r() * 99999999999999)), device_condition: "Běžné opotřebení", device_note: null,
      device_passcode: null, device_accessories: null, device_label: null, external_id: null,
      performed_repairs: [{ id: `r${i}`, name: "Výměna displeje", price: cena, type: "repair" }],
      discount_type: null, discount_value: null, diagnostic_text: "Zákazník uvádí pád na zem.", diagnostic_photos: [],
      estimated_price: cena, handoff_method: null, request_repair: true,
      created_at: vytvoreno, updated_at: vytvoreno, version: 1, branch_id: POBOCKA, firma_id: null, assigned_to: null,
      location_branch_id: null, transit_shipment_id: null, expected_completion_at: null, deleted_at: null,
      created_by: UZIVATEL, completed_at: stav === "issued" ? vytvoreno : null, source: null,
    });
  }
  // Reklamace: v E2E servisu jich bylo 20 % počtu zakázek, každá ke své zakázce.
  const warranty_claims: Radek[] = [];
  const pocetReklamaci = Math.round(pocetZakazek * 0.2);
  for (let i = 0; i < pocetReklamaci; i++) {
    const t = tickets[Math.floor(r() * tickets.length)];
    const vytvoreno = new Date(Date.parse(t.created_at) + 86_400_000).toISOString();
    warranty_claims.push({
      id: uuid("ffffffff", i), service_id: SERVIS, branch_id: POBOCKA, firma_id: null, source_ticket_id: t.id,
      code: `R26${String(i + 1).padStart(6, "0")}`, status: r() < 0.8 ? "issued" : "received", notes: "Displej opět nefunguje",
      resolution_summary: null, received_at: vytvoreno, released_at: null, created_at: vytvoreno, updated_at: vytvoreno,
      customer_id: t.customer_id, customer_name: t.customer_name, customer_phone: t.customer_phone, customer_email: t.customer_email,
      customer_address_street: null, customer_address_city: null, customer_address_zip: null, customer_address_country: null,
      customer_company: null, customer_ico: null, customer_info: null, device_condition: null, device_accessories: null,
      device_note: null, device_label: t.title, device_brand: null, device_model: null, device_serial: t.device_serial, device_imei: null,
      device_passcode: null, expected_completion_at: null, completed_at: null, claimed_repairs: [], intake_photos: [],
      handoff_method: null, converted_ticket_id: null, converted_at: null, deleted_at: null, version: 1,
    });
  }
  // Faktury: ke každé desáté zakázce.
  const invoices: Radek[] = [];
  for (let i = 0; i < tickets.length; i += 10) {
    const t = tickets[i];
    const celkem = t.estimated_price;
    const den = t.created_at.slice(0, 10);
    invoices.push({
      id: uuid("aaaa1111", i), service_id: SERVIS, branch_id: POBOCKA, firma_id: null, customer_id: t.customer_id, ticket_id: t.id,
      number: `2026${String(i / 10 + 1).padStart(5, "0")}`, variable_symbol: `2026${String(i / 10 + 1).padStart(5, "0")}`,
      status: r() < 0.9 ? "paid" : "issued", issue_date: den, due_date: den, taxable_date: den, paid_at: t.created_at, sent_at: null,
      currency: "CZK", subtotal: celkem, vat_amount: 0, total: celkem, rounding: 0,
      supplier_name: "Výkonnostní servis", supplier_ico: null, supplier_dic: null, supplier_address: null, supplier_email: null, supplier_phone: null,
      supplier_bank_account: null, supplier_iban: null, supplier_swift: null,
      customer_name: t.customer_name, customer_ico: null, customer_dic: null, customer_address: null, customer_email: t.customer_email, customer_phone: t.customer_phone,
      notes: null, internal_note: null, created_at: t.created_at, updated_at: t.created_at, deleted_at: null,
      external_provider: null, external_id: null, external_number: null, external_url: null, exported_at: null,
    });
  }
  return {
    services: [{ id: SERVIS, name: "Výkonnostní servis", active: true, created_at: "2025-01-01T00:00:00Z", owner_id: UZIVATEL }],
    service_memberships: [{ service_id: SERVIS, user_id: UZIVATEL, role: "owner", capabilities: {}, created_at: "2025-01-01T00:00:00Z", services: { active: true, name: "Výkonnostní servis" } }],
    profiles: [{ id: UZIVATEL, user_id: UZIVATEL, nickname: "Měřič", avatar_url: null, display_name: "Měřič" }],
    service_statuses: STAVY.map((s) => ({ ...s, id: uuid("eeeeeeee", s.order_index), service_id: SERVIS })),
    branches: [{ id: POBOCKA, service_id: SERVIS, name: "Hlavní pobočka", is_default: true, active: true, created_at: "2025-01-01T00:00:00Z" }],
    customers,
    tickets,
    warranty_claims,
    invoices,
    // Platný přístup bez konce (jako zaplacený servis) – jinak by aplikace
    // ukázala „Zkušební období skončilo“.
    service_entitlements: ["access", "sms", "invoices", "branches", "accounting"].map((module) => ({
      service_id: SERVIS, module, active: true, valid_until: null, quota: null,
    })),
  };
}

/** Vybere sloupce podle `select=` (jen jednoduché názvy; vnořené vztahy vrací celé). */
function vyber(radek: Radek, select: string | null): Radek {
  if (!select || select === "*") return radek;
  const sloupce = select.split(",").map((s) => s.trim()).filter((s) => s && !s.includes("(") && !s.includes(")") && !s.includes("!"));
  if (sloupce.some((s) => s === "*")) return radek;
  const o: Radek = {};
  for (const s of sloupce) {
    const [alias, col] = s.includes(":") ? s.split(":") : [s, s];
    o[alias] = radek[col] ?? null;
  }
  return o;
}

function hodnota(v: string): any {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v.replace(/^"|"$/g, "");
}

function podminka(col: string, vyraz: string): (r: Radek) => boolean {
  const i = vyraz.indexOf(".");
  let op = vyraz.slice(0, i);
  let arg = vyraz.slice(i + 1);
  let neg = false;
  if (op === "not") { neg = true; const j = arg.indexOf("."); op = arg.slice(0, j); arg = arg.slice(j + 1); }
  let f: (r: Radek) => boolean;
  const cesta = col.split(".");
  const get = (r: Radek) => cesta.reduce((a, k) => (a == null ? a : a[k]), r as any);
  switch (op) {
    case "eq": f = (r) => String(get(r)) === String(hodnota(arg)); break;
    case "neq": f = (r) => String(get(r)) !== String(hodnota(arg)); break;
    case "is": f = (r) => (hodnota(arg) === null ? get(r) == null : get(r) === hodnota(arg)); break;
    case "in": { const s = new Set(arg.replace(/^\(|\)$/g, "").split(",").map((x) => String(hodnota(x)))); f = (r) => s.has(String(get(r))); break; }
    case "gt": f = (r) => get(r) > hodnota(arg); break;
    case "gte": f = (r) => get(r) >= hodnota(arg); break;
    case "lt": f = (r) => get(r) < hodnota(arg); break;
    case "lte": f = (r) => get(r) <= hodnota(arg); break;
    case "ilike": case "like": {
      const re = new RegExp("^" + arg.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/%/g, ".*") + "$", op === "ilike" ? "i" : "");
      f = (r) => re.test(String(get(r) ?? "")); break;
    }
    default: f = () => true;
  }
  return neg ? (r) => !f(r) : f;
}

/** `or=(a.eq.1,b.ilike.*x*)` – jen jedna úroveň. */
function orPodminka(vyraz: string): (r: Radek) => boolean {
  const vnitrek = vyraz.replace(/^\(|\)$/g, "");
  const casti: string[] = [];
  let hloubka = 0, od = 0;
  for (let i = 0; i < vnitrek.length; i++) {
    if (vnitrek[i] === "(") hloubka++;
    else if (vnitrek[i] === ")") hloubka--;
    else if (vnitrek[i] === "," && hloubka === 0) { casti.push(vnitrek.slice(od, i)); od = i + 1; }
  }
  casti.push(vnitrek.slice(od));
  const fs = casti.map((c) => { const i = c.indexOf("."); return podminka(c.slice(0, i), c.slice(i + 1)); });
  return (r) => fs.some((f) => f(r));
}

export type Statistika = {
  dotazu: number; bajtu: number; podleCesty: Map<string, { n: number; b: number }>;
  /** Časová osa dotazů (ms od připojení) – z ní je vidět, co čeká na co. */
  osa?: Array<{ co: string; od: number; do: number }>;
  /** Zdržení odpovědi (souběh): data jsou už vybraná, odpověď čeká na slib. */
  zdrzeni?: (cesta: string) => Promise<void> | void;
};

/**
 * Napodobení RLS (`*_jen_vlastni_pobocka`): co vrátí false, dotaz nevrátí
 * a realtime změnu, po které řádek není vidět, vůbec nepošle – stejně jako
 * Supabase Realtime (RLS se kontroluje na novém řádku).
 */
let rls: ((tabulka: string, radek: Radek) => boolean) | null = null;
export function nastavRls(f: typeof rls) {
  rls = f;
}

/** Výpadek spojení: zavře websockety realtime; klient se sám připojí znovu. */
export function odpojRealtime() {
  for (const o of odbery.splice(0)) o.ws.close();
}

/** Simulovaná doba odezvy serveru (ms na dotaz), VYKON_LATENCE. */
const LATENCE = Number(process.env.VYKON_LATENCE ?? 0);

type Odber = { ws: { send: (m: string) => void; close: () => void }; topic: string; zmeny: Array<{ id: number; table?: string; event?: string }> };
const odbery: Odber[] = [];

/**
 * Pošle změnu řádku všem odběrům dané tabulky – jako když kolega uloží
 * zakázku (realtime postgres_changes). Řádek se změní i v datech backendu.
 */
export function posliZmenu(data: Tabulky, tabulka: string, novy: Radek) {
  const radky = data[tabulka] ?? (data[tabulka] = []);
  const i = radky.findIndex((r) => r.id === novy.id);
  const stary = i >= 0 ? radky[i] : null;
  if (i >= 0) radky[i] = novy; else radky.unshift(novy);
  if (rls && !rls(tabulka, novy)) return;
  for (const o of odbery) {
    const ids = o.zmeny.filter((z) => z.table === tabulka && (!z.event || z.event === "*" || z.event === (stary ? "UPDATE" : "INSERT"))).map((z) => z.id);
    if (!ids.length) continue;
    o.ws.send(JSON.stringify({
      topic: o.topic, event: "postgres_changes", ref: null,
      payload: { ids, data: {
        schema: "public", table: tabulka, commit_timestamp: new Date().toISOString(), type: stary ? "UPDATE" : "INSERT",
        // Formát serveru Realtime; klient z něj sám udělá { eventType, new, old }.
        record: novy, old_record: stary ? { id: stary.id } : null,
        columns: Object.keys(novy).map((name) => ({ name, type: typeof novy[name] === "number" ? "int4" : typeof novy[name] === "object" ? "jsonb" : "text" })),
        errors: null,
      } },
    }));
  }
}

/** Smazání řádku od kolegy (realtime DELETE; starý řádek nese jen id). */
export function posliSmazani(data: Tabulky, tabulka: string, id: string) {
  const radky = data[tabulka] ?? [];
  const i = radky.findIndex((r) => r.id === id);
  if (i >= 0) radky.splice(i, 1);
  for (const o of odbery) {
    const ids = o.zmeny.filter((z) => z.table === tabulka && (!z.event || z.event === "*" || z.event === "DELETE")).map((z) => z.id);
    if (!ids.length) continue;
    o.ws.send(JSON.stringify({
      topic: o.topic, event: "postgres_changes", ref: null,
      payload: { ids, data: { schema: "public", table: tabulka, commit_timestamp: new Date().toISOString(), type: "DELETE", record: {}, old_record: { id }, columns: [{ name: "id", type: "uuid" }], errors: null } },
    }));
  }
}

export async function pripojBackend(page: Page, data: Tabulky, stat: Statistika) {
  odbery.length = 0;
  rls = null;
  const user = { id: UZIVATEL, aud: "authenticated", role: "authenticated", email: "vykon@jobi.test", app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2025-01-01T00:00:00Z" };
  const start = Date.now();
  const odpovez = async (route: Route, telo: any, hlavicky: Record<string, string> = {}, status = 200) => {
    const body = JSON.stringify(telo);
    const u = new URL(route.request().url());
    const od = Date.now() - start;
    if (LATENCE > 0) await new Promise((r) => setTimeout(r, LATENCE));
    if (stat.zdrzeni) await stat.zdrzeni(`${u.pathname}${u.search}`);
    stat.osa?.push({ co: `${route.request().method()} ${u.pathname.replace("/rest/v1/", "")}${u.search.slice(0, 90)}`, od, do: Date.now() - start });
    const klic = `${route.request().method()} ${u.pathname}`;
    stat.dotazu++;
    stat.bajtu += body.length;
    const z = stat.podleCesty.get(klic) ?? { n: 0, b: 0 };
    z.n++; z.b += body.length;
    stat.podleCesty.set(klic, z);
    return route.fulfill({ status, body, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-expose-headers": "content-range", ...hlavicky } });
  };
  // Realtime: websocket přijme odběry; změny posílá `posliZmenu` (jinak mlčí).
  await page.routeWebSocket(/jobi-mock\.test/, (ws) => {
    ws.onMessage((m) => {
      try {
        const msg = JSON.parse(String(m));
        if (msg.event === "phx_join") {
          const zmeny = (msg.payload?.config?.postgres_changes ?? []).map((c: any, i: number) => ({ ...c, id: odbery.length * 100 + i + 1 }));
          odbery.push({ ws, topic: msg.topic, zmeny });
          ws.send(JSON.stringify({ topic: msg.topic, event: "phx_reply", ref: msg.ref, join_ref: msg.join_ref, payload: { status: "ok", response: { postgres_changes: zmeny } } }));
        } else if (msg.ref) {
          ws.send(JSON.stringify({ topic: msg.topic, event: "phx_reply", ref: msg.ref, join_ref: msg.join_ref, payload: { status: "ok", response: {} } }));
        }
      } catch { /* ignorovat */ }
    });
  });
  await page.route(`${MOCK_URL}/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname;
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p.startsWith("/auth/v1/token")) return odpovez(route, { access_token: "mock.jwt.token", token_type: "bearer", expires_in: 2592000, expires_at: Math.floor(Date.now() / 1000) + 2592000, refresh_token: "mock-refresh", user });
    if (p.startsWith("/auth/v1/user")) return odpovez(route, user);
    if (p.startsWith("/auth/v1/")) return odpovez(route, {});
    if (p === "/functions/v1/services-list") return odpovez(route, { services: [{ service_id: SERVIS, service_name: "Výkonnostní servis", role: "owner" }] });
    if (p.startsWith("/functions/v1/")) return odpovez(route, {});
    // Token portálu vzniká líně při prvním otevření detailu (PortalCard).
    if (p === "/rest/v1/rpc/ensure_portal_token") return odpovez(route, "mock-portal-token");
    // Serverové stránkování (seznamServeru.ts) – jen když ho servis zapnul v configu.
    if (p === "/rest/v1/rpc/zakazky_seznam") return odpovez(route, zakazkySeznam(req.postDataJSON() ?? {}, data.tickets ?? [], data.warranty_claims ?? []));
    if (p === "/rest/v1/rpc/zakazky_pocty") return odpovez(route, zakazkyPocty(req.postDataJSON() ?? {}, data.tickets ?? [], data.warranty_claims ?? []));
    if (p.startsWith("/rest/v1/rpc/")) return odpovez(route, null);
    if (p.startsWith("/storage/v1/")) return odpovez(route, []);
    if (!p.startsWith("/rest/v1/")) return odpovez(route, {});

    const tabulka = p.slice("/rest/v1/".length);
    // Režim seznamu přijde pomaleji než první dávka zakázek – jako na
    // pomalém spojení. Zbytek seznamu na něj musí počkat (useNacitaniZakazek).
    if (tabulka === "serverove_strankovani") await new Promise((r) => setTimeout(r, 1_000));
    if (req.method() !== "GET" && req.method() !== "HEAD") {
      // Zápis se neukládá, ale kdo si řekl o uložený řádek, dostane ho v podobě,
      // jakou poslal (s id a časem) – prázdná odpověď by v aplikaci vypadala jako
      // záznam bez názvu, který skutečná databáze nikdy nevrátí.
      if (!(req.headers()["prefer"] ?? "").includes("return=representation")) return odpovez(route, [], {}, 201);
      const telo = (() => { try { return req.postDataJSON() as Radek | Radek[] | null; } catch { return null; } })();
      const ted = new Date().toISOString();
      // Úprava řádku (`?id=eq.…`) vrací tentýž řádek, ne nový s náhodným id.
      const id = /^eq\.(.+)$/.exec(u.searchParams.get("id") ?? "")?.[1];
      const puvodni = id ? (data[tabulka] ?? []).find((r) => r.id === id) : undefined;
      const ulozene = (Array.isArray(telo) ? telo : [telo ?? {}]).map((r) => ({ ...puvodni, id: id ?? crypto.randomUUID(), service_id: SERVIS, created_at: ted, updated_at: ted, ...r }));
      const jeden = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      return odpovez(route, jeden ? ulozene[0] : ulozene, {}, 201);
    }
    let radky = data[tabulka] ?? [];
    if (rls) radky = radky.filter((r) => rls!(tabulka, r));
    let select: string | null = null;
    let order: string | null = null;
    let offset = 0;
    let limit = Infinity;
    for (const [k, v] of u.searchParams) {
      if (k === "select") select = v;
      else if (k === "order") order = v;
      else if (k === "offset") offset = Number(v);
      else if (k === "limit") limit = Number(v);
      else if (k === "or") radky = radky.filter(orPodminka(v));
      else if (k === "and") { /* nepodporováno – nefiltruje */ }
      else radky = radky.filter(podminka(k, v));
    }
    const rozsah = req.headers()["range"];
    if (rozsah) { const [a, b] = rozsah.split("-").map(Number); offset = a; limit = b - a + 1; }
    if (order) {
      const klice = order.split(",").map((o) => { const [c, smer] = o.split("."); return { c, desc: smer === "desc" }; });
      radky = [...radky].sort((x, y) => {
        for (const { c, desc } of klice) {
          if (x[c] === y[c]) continue;
          const v = x[c] == null ? 1 : y[c] == null ? -1 : x[c] < y[c] ? -1 : 1;
          return desc ? -v : v;
        }
        return 0;
      });
    }
    const celkem = radky.length;
    const vyrez = radky.slice(offset, offset + limit).map((r) => vyber(r, select));
    const prefer = req.headers()["prefer"] ?? "";
    const hlavicky: Record<string, string> = {};
    if (prefer.includes("count=")) hlavicky["content-range"] = `${offset}-${offset + vyrez.length - 1}/${celkem}`;
    if ((req.headers()["accept"] ?? "").includes("vnd.pgrst.object")) return odpovez(route, vyrez[0] ?? null, hlavicky, vyrez[0] ? 200 : 406);
    if (req.method() === "HEAD") return odpovez(route, [], hlavicky);
    return odpovez(route, vyrez, hlavicky);
  });
}
