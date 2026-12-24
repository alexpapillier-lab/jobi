/**
 * Parita seznamu zakázek: prohlížeč (pravidlaSeznamu.ts, jak je skládá
 * useFiltrSeznamu) × server (zakazky_seznam / zakazky_pocty).
 *
 * Test vygeneruje data a ~1 500 kombinací záložky, stavu, hledání, pobočky,
 * filtru přesunů a míchání reklamací, spočítá výsledek v JS a zapíše SQL test
 * supabase/tests/zakazky_seznam_parita.sql, který totéž ověří na databázi
 * (CI: scripts/test-migrace-na-cisto.sh). Tady se kontroluje, že zapsaný
 * soubor odpovídá dnešním pravidlům – po změně pravidel:
 *
 *   PARITA_ZAPIS=1 npx vitest run src/pages/Orders/pravidlaSeznamu.parita.test.ts
 */
import { describe, expect, it } from "vitest";

// Termíny počítají s místními dny – soubor musí vyjít stejně na Macu i v CI.
process.env.TZ = "Europe/Prague";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { mapSupabaseTicketToTicketEx } from "./mapovani";
import { filterByBranch } from "../../context/BranchContext";
import { hlasiTermin, PRAH_TERMINU_DNI, stavTerminu } from "../../lib/terminZakazky";
import {
  filtrujReklamace,
  filtrujZakazky,
  normalizujHledani,
  patriDoSkupiny,
  reklamaceProZalozku,
  skrytaMimoPobocku,
  smichejSReklamacemi,
  spoctiSkupiny,
  type KontextSkupiny,
} from "./pravidlaSeznamu";
import type { ClaimsSubGroup, GroupKey, TicketEx } from "./typy";
import { NIC, filtryProServer, odpovidaFiltrum, type KontextFiltru, type VybraneFiltry } from "./dalsiFiltry";
import { zakazkySDilemNaCeste } from "../../lib/dnes";
import { zakaznikJeB2b } from "../../../supabase/functions/_shared/kategorieZarizeni";
import type { WarrantyClaimRow } from "./hooks/useWarrantyClaims";

const SOUBOR = resolve(__dirname, "../../../supabase/tests/zakazky_seznam_parita.sql");
const SERVIS = "5e000000-0000-4000-8000-000000000001";
const B1 = "b1000000-0000-4000-8000-000000000001";
const B2 = "b2000000-0000-4000-8000-000000000002";
const JA = "a0000000-0000-4000-8000-000000000001";
const KOLEGA = "a0000000-0000-4000-8000-000000000002";
const PREVEDENO = "prevedeno_na_zakazku";
const ZNAME = ["received", "in_progress", "ready", "done"];
const FINALNI = ["done", PREVEDENO];
const K_PREVZETI = ["ready"];
const NAHRADNI = "received";
// Další filtry (dalsiFiltry.ts): firma a karty zákazníků.
const F1 = "f1000000-0000-4000-8000-000000000001";
const K_PRIZNAK = "cb000000-0000-4000-8000-000000000001";
const K_JMENO = "cb000000-0000-4000-8000-000000000002";
const K_BEZ = "cb000000-0000-4000-8000-000000000003";
const ZAKAZNICI = [
  { id: K_PRIZNAK, name: "Ukázkový odběratel", company: null, b2b: true },
  { id: K_JMENO, name: "Odběratel B2B", company: null, b2b: false },
  { id: K_BEZ, name: "Jan Ukázka", company: "Dílna s.r.o.", b2b: false },
];
const B2B_KARTY: ReadonlySet<string> = new Set(ZAKAZNICI.filter((c) => zakaznikJeB2b(c.b2b, c.name, c.company)).map((c) => c.id));
// Objednávky dílů (stav) a stavy typu „Čeká na díl“ pro filtr Čeká na díl.
const OBJEDNAVKY = [
  { id: "0b000000-0000-4000-8000-000000000001", status: "draft" },
  { id: "0b000000-0000-4000-8000-000000000002", status: "ordered" },
  { id: "0b000000-0000-4000-8000-000000000003", status: "received" },
  { id: "0b000000-0000-4000-8000-000000000004", status: "cancelled" },
];
const PRODUKT = "0c000000-0000-4000-8000-000000000001";
const STAVY_CEKA_NA_DIL = ["in_progress"];
/** „Teď“ pro filtr stáří: hranice 7 dní padne doprostřed vygenerovaných zakázek. */
const TED_FILTRU = new Date(2026, 10, 9, 10, 0, 0);
const TED = new Date(2026, 11, 7, 10, 0, 0); // místní čas běhu

const HRANICE = new Date(TED.getFullYear(), TED.getMonth(), TED.getDate() + PRAH_TERMINU_DNI + 1);

/** Deterministický generátor (žádné Math.random – soubor musí být stabilní). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const uuid = (pre: string, i: number) => `${pre}-0000-4000-8000-${String(i).padStart(12, "0")}`;

function vytvorData() {
  const r = rng(7);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const jmena = ["Štěpán Čížek", "Jana Nováková", "", null, "ŽANETA ŘEHOŘOVÁ", "Petr Dvořák"];
  const telefony = ["+420 777 123 456", "777123456", null, "602 111 222", ""];
  const tituly = ["iPhone 13", "", null, "Samsung Galaxy S22", "MacBook – displej"];
  const poznamky = ["Rozbitý displej", "", null, "Nejde nabíjet; výměna konektoru"];
  const serialy = ["SN-ABC123", null, "", "imei35XYZ"];
  const stavy = ["received", "in_progress", "ready", "done", "stary_stav", null];
  const pobocky = [B1, B2, null];
  const zaklad = Date.UTC(2026, 10, 1, 8, 0, 0);
  const tickets: Record<string, unknown>[] = [];
  for (let i = 0; i < 140; i++) {
    const branch = pick(pobocky);
    const druh = r();
    // Přesuny: na cestě, fyzicky jinde, nebo doma.
    const location = druh < 0.12 ? pick([B1, B2]) : druh < 0.18 ? branch : null;
    const transit = druh > 0.92 ? uuid("aaaa0000", i) : null;
    const termin = r() < 0.6 ? new Date(TED.getTime() + Math.round((r() * 10 - 4) * 86_400_000)).toISOString() : null;
    tickets.push({
      id: uuid("70000000", i),
      service_id: SERVIS,
      // Občas zakázka bez čísla (import, API) a shodné časy přijetí (řazení podle id).
      code: i % 23 === 5 ? null : `ZK26${String(1000 + i)}`,
      title: pick(tituly),
      status: pick(stavy),
      notes: pick(poznamky),
      customer_name: pick(jmena),
      customer_phone: pick(telefony),
      device_serial: pick(serialy),
      external_id: i % 11 === 0 ? `ext-${i}` : null,
      device_fields_hledani: i % 7 === 2 ? `Rám ŠK${i} baterie B${i % 3}` : null,
      created_at: new Date(zaklad + (i % 17 === 3 ? i - 1 : i) * 3_600_000).toISOString(),
      branch_id: branch,
      location_branch_id: location,
      transit_shipment_id: transit,
      assigned_to: pick([JA, KOLEGA, null]),
      expected_completion_at: termin,
      deleted_at: i % 29 === 7 ? new Date(zaklad).toISOString() : null,
    });
  }
  const claims: Record<string, unknown>[] = [];
  for (let i = 0; i < 24; i++) {
    claims.push({
      id: uuid("c1000000", i),
      service_id: SERVIS,
      code: i === 4 ? null : `R26${String(100 + i)}`,
      status: pick(["received", "in_progress", "done", PREVEDENO, "stary_stav", null]),
      customer_name: pick(jmena),
      customer_phone: pick(telefony),
      device_serial: pick(serialy),
      device_label: pick(tituly),
      notes: pick(poznamky),
      // Stejný čas jako zakázka (zakázka první) i dvě reklamace naráz.
      created_at: new Date(zaklad + (i === 6 ? 12 : i === 7 ? 30 : i * 6 + 1) * 3_600_000 + (i === 7 ? 0 : 0)).toISOString(),
      branch_id: pick(pobocky),
    });
  }
  // Pole dalších filtrů – vlastní generátor, ať se původní data (a jejich
  // očekávané výsledky) nezmění.
  const r2 = rng(11);
  const pick2 = <T,>(a: readonly T[]) => a[Math.floor(r2() * a.length)];
  const predani = ["Osobně", "Poštou", "Pomocí poštovní zásilky", "Kurýrem", "", null, "Poštou – DPD", "Osobně – přivezl kurýr", "Zásilkovna", "Balík do ruky"];
  for (const t of tickets) {
    t.handoff_method = pick2(predani);
    t.handback_method = pick2(predani);
    t.device_type = pick2(["kolo", "telefon", null]);
    t.firma_id = pick2([F1, null]);
    t.customer_id = pick2([K_PRIZNAK, K_JMENO, K_BEZ, null, null]);
    t.customer_company = pick2([null, null, "Ukázka B2B s.r.o.", "Dílna s.r.o."]);
    t.warranty_claim = pick2([true, false, null, null]);
  }
  // Faktury: aktivní vazba = vyfakturováno, neaktivní (storno) ne.
  const faktury: { invoice_id: string; ticket_id: string; aktivni: boolean }[] = [];
  // Položky objednávek dílů s vazbou na zakázku.
  const polozky: { id: string; order_id: string; ticket_id: string; qty: number; received_qty: number }[] = [];
  tickets.forEach((t, i) => {
    const f = r2();
    if (f < 0.3) faktury.push({ invoice_id: uuid("1f000000", i), ticket_id: String(t.id), aktivni: true });
    else if (f < 0.4) faktury.push({ invoice_id: uuid("1f000000", i), ticket_id: String(t.id), aktivni: false });
    if (r2() < 0.25) {
      const qty = 1 + Math.floor(r2() * 2);
      polozky.push({ id: uuid("0d000000", i), order_id: pick2(OBJEDNAVKY).id, ticket_id: String(t.id), qty, received_qty: pick2([0, qty]) });
    }
  });
  // Sloupce NOT NULL v databázi: null tam nastat nemůže, prázdný text ano.
  for (const t of tickets) {
    t.title ??= "";
    t.notes ??= "";
    t.status ??= "";
  }
  for (const c of claims) {
    c.code ??= "";
    c.notes ??= "";
    c.status ??= "";
  }
  return { tickets, claims, faktury, polozky };
}

function kontextFiltru(data: ReturnType<typeof vytvorData>): KontextFiltru {
  const stav = new Map(OBJEDNAVKY.map((o) => [o.id, o.status] as const));
  return {
    b2bZakaznici: B2B_KARTY,
    vyfakturovane: new Set(data.faktury.filter((f) => f.aktivni).map((f) => f.ticket_id)),
    dilNaCeste: zakazkySDilemNaCeste(data.polozky.map((p) => ({ ticketId: p.ticket_id, qty: p.qty, receivedQty: p.received_qty, orderStatus: stav.get(p.order_id) ?? "" }))),
    stavyCekaNaDil: new Set(STAVY_CEKA_NA_DIL),
    ted: TED_FILTRU,
  };
}

const normalizeStatus = (key: string | null | undefined): string => (key === PREVEDENO ? key : key && ZNAME.includes(key) ? key : NAHRADNI);
const isFinal = (st: string) => FINALNI.includes(st);

type Pripad = {
  skupina: GroupKey;
  stav: string | null;
  hledani: string;
  pobocka: string | null;
  filtrPresunu: boolean;
  sReklamacemi: boolean;
  podskupina: ClaimsSubGroup;
  /** Další filtry (jen případy z pripadyFiltru). */
  filtry?: VybraneFiltry;
};

function vypocti(data: ReturnType<typeof vytvorData>, p: Pripad) {
  // Jako seznam: bez smazaných, od nejnovějších (created_at desc, id desc).
  const radky = data.tickets
    .filter((t) => !t.deleted_at)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
  const vsechny = radky.map((t) => mapSupabaseTicketToTicketEx(t)) as TicketEx[];
  const tickets = filterByBranch(vsechny, p.pobocka);
  const claimsSerazene = [...data.claims].sort(
    (a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)),
  ) as unknown as WarrantyClaimRow[];
  const claimsInBranch = p.pobocka ? claimsSerazene.filter((c) => !c.branch_id || c.branch_id === p.pobocka) : claimsSerazene;
  const stavZakazky = (t: TicketEx) => normalizeStatus(t.status as string);
  const stavReklamace = (c: WarrantyClaimRow) => normalizeStatus((c.status as string) ?? "");
  const termin = (t: TicketEx) => {
    const st = stavZakazky(t);
    return stavTerminu(t.expectedDoneAt, { ted: TED, koncovy: isFinal(st), pripraveno: K_PREVZETI.includes(st) });
  };
  const q = normalizujHledani(p.hledani);
  const skryta = (t: TicketEx) => skrytaMimoPobocku(t, p.filtrPresunu, p.pobocka);
  const kontext: KontextSkupiny = {
    skupina: p.skupina,
    isFinal,
    mojeId: JA,
    hlasiTermin: (t) => hlasiTermin(termin(t)),
    hledam: p.hledani.trim() !== "",
    skrytaMimoPobocku: skryta,
  };
  // Stejné skládání jako useFiltrSeznamu.
  const filtrovat = !!p.filtry && Object.keys(p.filtry).length > 0;
  const filtered = filtrujZakazky({ ticketsOdNejnovejsich: tickets, stavZakazky, kontext, activeStatusKey: p.stav, q, terminZakazky: termin })
    .filter((t) => !filtrovat || odpovidaFiltrum(t, p.filtry!, kontextFiltru(data)));
  // S dalšími filtry se reklamace neukazují (jako useFiltrSeznamu).
  const filteredClaims = filtrovat ? [] : filtrujReklamace(claimsInBranch, q);
  const showClaims = (p.skupina === "all" || p.skupina === "final") && p.sReklamacemi;
  let polozky: string[];
  if (p.skupina === "reklamace") {
    polozky = reklamaceProZalozku(filteredClaims, p.podskupina, stavReklamace, isFinal).map((c) => `claim:${c.id}`);
  } else if (showClaims) {
    polozky = smichejSReklamacemi({ filtered, filteredClaims, skupina: p.skupina, activeStatusKey: p.stav, stavReklamace, isFinal }).map(
      (x) => `${x.type}:${x.type === "ticket" ? x.data.id : x.data.id}`,
    );
  } else {
    polozky = filtered.map((t) => `ticket:${t.id}`);
  }
  const pocty = spoctiSkupiny({
    tickets,
    stavZakazky,
    claimsInBranch,
    stavReklamace,
    activeStatusKey: p.stav,
    isFinal,
    mojeId: JA,
    hlasiTermin: (t) => hlasiTermin(termin(t)),
    skrytaMimoPobocku: skryta,
    ordersShowClaimsInList: p.sReklamacemi,
  });
  // Nabídka stavů (statusFilterOptions): v záložce, bez hledání a filtru stavu.
  const stavy: Record<string, number> = {};
  // Platí i v záložce Reklamace: patriDoSkupiny tam spadne do „aktivní“ (jako v aplikaci).
  for (const t of tickets) {
    const st = stavZakazky(t);
    if (!patriDoSkupiny(t, st, kontext)) continue;
    stavy[st] = (stavy[st] ?? 0) + 1;
  }
  return { polozky, pocty, stavy };
}

const sqlText = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);
const sqlPole = (a: string[]) => `array[${a.map(sqlText).join(",")}]::text[]`;
const jsonKlice = (o: Record<string, number>) =>
  JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))));

function pripady(): Pripad[] {
  const out: Pripad[] = [];
  const skupiny: GroupKey[] = ["all", "active", "final", "moje", "presun", "termin", "reklamace"];
  const hledani = ["", "čížek", "ŘEHOŘ", "cloud", "777 123", "nová zakázka", "—", "imei35", "EXT-1", "  displej ", "r2610", "šk1", "cizek", "Rehorova", "nabijet", "novakova iphone", "Čížek  Štěpán", "dvorak 602 111", "samsung nesmysl"];
  for (const skupina of skupiny)
    for (const stav of [null, "in_progress", "done", "received"])
      for (const h of hledani)
        for (const pobocka of [null, B1])
          for (const filtrPresunu of pobocka ? [false, true] : [false])
            for (const sReklamacemi of [false, true]) {
              if (skupina === "reklamace") {
                if (stav || sReklamacemi || filtrPresunu) continue;
                for (const podskupina of ["all", "active", "final"] as ClaimsSubGroup[]) out.push({ skupina, stav, hledani: h, pobocka, filtrPresunu, sReklamacemi, podskupina });
              } else out.push({ skupina, stav, hledani: h, pobocka, filtrPresunu, sReklamacemi, podskupina: "all" });
            }
  return out;
}

/** Případy dalších filtrů: každý filtr zvlášť i kombinace, v několika záložkách. */
function pripadyFiltru(): Pripad[] {
  const out: Pripad[] = [];
  const filtry: VybraneFiltry[] = [
    { prevzeti: "osobne" }, { prevzeti: "posta" }, { prevzeti: "kuryr" },
    { odevzdani: "osobne" }, { odevzdani: "posta" }, { odevzdani: "kuryr" },
    { technik: JA }, { technik: NIC },
    { typZarizeni: "kolo" }, { typZarizeni: NIC },
    { firma: F1 }, { firma: NIC },
    { b2b: "ano" }, { b2b: "ne" },
    { prevzeti: "posta", odevzdani: "osobne", b2b: "ne" },
    { technik: KOLEGA, firma: NIC, typZarizeni: "telefon" },
    { stari: "7" },
    { zaruka: "ano" }, { zaruka: "ne" },
    { faktura: "ano" }, { faktura: "ne" },
    { cekaNaDil: "ano" }, { cekaNaDil: "ne" },
    { stari: "7", cekaNaDil: "ano", faktura: "ne" },
  ];
  for (const f of filtry)
    for (const skupina of ["all", "active", "final", "termin"] as GroupKey[])
      for (const stav of [null, "in_progress"])
        for (const h of ["", "777 123"])
          for (const pobocka of [null, B1])
            out.push({ skupina, stav, hledani: h, pobocka, filtrPresunu: false, sReklamacemi: true, podskupina: "all", filtry: f });
  return out;
}

function vygeneruj(): string {
  const data = vytvorData();
  const r: string[] = [];
  r.push(`-- VYGENEROVÁNO src/pages/Orders/pravidlaSeznamu.parita.test.ts – needitovat ručně.`);
  r.push(`-- Parita seznamu zakázek: zakazky_seznam / zakazky_pocty = pravidla v prohlížeči.`);
  r.push(`-- Očekávané pořadí je uložené jako md5 seznamu „typ:id,…“; vše v transakci s rollbackem.`);
  r.push(`\\set ON_ERROR_STOP 1`, `\\set QUIET 1`, `begin;`);
  r.push(`do $$ begin
  if lower('ŠŤĚ') <> 'šťě' then
    -- Ne current_setting('lc_ctype'): od PG 16 takový parametr není a hláška by sama spadla.
    raise exception 'FAIL: lower() v této databázi nepřevádí češtinu (datctype %); produkce má en_US.UTF-8, test potřebuje initdb --lc-ctype=C.UTF-8 (scripts/test-migrace-na-cisto.sh)',
      (select datctype from pg_database where datname = current_database());
  end if;
end $$;`);
  // Data bez triggerů a FK (neznámý stav „stary_stav“ by trigger odmítl – přesně ten ale zkoušíme).
  r.push(`set local session_replication_role = replica;`);
  r.push(`insert into public.services (id, name) values ('${SERVIS}', 'Parita seznamu');`);
  r.push(`insert into public.customers (id, service_id, name, company, b2b) values`);
  r.push(ZAKAZNICI.map((c) => `  ('${c.id}', '${SERVIS}', ${sqlText(c.name)}, ${sqlText(c.company)}, ${c.b2b})`).join(",\n") + ";");
  const sloupceT = ["id", "service_id", "code", "title", "status", "notes", "customer_name", "customer_phone", "device_serial", "external_id", "device_fields_hledani", "created_at", "branch_id", "location_branch_id", "transit_shipment_id", "assigned_to", "expected_completion_at", "deleted_at",
    "handoff_method", "handback_method", "device_type", "firma_id", "customer_id", "customer_company", "warranty_claim"];
  const hodnota = (v: unknown) => (typeof v === "boolean" ? String(v) : sqlText((v as string | null) ?? null));
  r.push(`insert into public.tickets (${sloupceT.join(", ")}) values`);
  r.push(data.tickets.map((t) => `  (${sloupceT.map((c) => hodnota(t[c])).join(", ")})`).join(",\n") + ";");
  r.push(`insert into public.invoice_tickets (invoice_id, ticket_id, service_id, aktivni) values`);
  r.push(data.faktury.map((f) => `  ('${f.invoice_id}', '${f.ticket_id}', '${SERVIS}', ${f.aktivni})`).join(",\n") + ";");
  r.push(`insert into public.inventory_purchase_orders (id, service_id, number, status) values`);
  r.push(OBJEDNAVKY.map((o, i) => `  ('${o.id}', '${SERVIS}', 'OBJ-PARITA-${i + 1}', '${o.status}')`).join(",\n") + ";");
  r.push(`insert into public.inventory_purchase_order_items (id, order_id, product_id, ticket_id, qty, received_qty) values`);
  r.push(data.polozky.map((p) => `  ('${p.id}', '${p.order_id}', '${PRODUKT}', '${p.ticket_id}', ${p.qty}, ${p.received_qty})`).join(",\n") + ";");
  const sloupceC = ["id", "service_id", "code", "status", "customer_name", "customer_phone", "device_serial", "device_label", "notes", "created_at", "branch_id"];
  r.push(`insert into public.warranty_claims (${sloupceC.join(", ")}) values`);
  r.push(data.claims.map((c) => `  (${sloupceC.map((k) => sqlText((c[k] as string | null) ?? null)).join(", ")})`).join(",\n") + ";");
  r.push(`set local session_replication_role = origin;`);
  // Případy: n, skupina, stav, hledání, pobočka, přesuny, reklamace, podskupina,
  // md5 celého seznamu, výřez 5..11 + celkem (stránkování), počty (jen u části).
  r.push(`create temp table parita_pripady (n int, skupina text, stav text, hledani text, pobocka uuid, presuny boolean, rekl boolean, podskupina text, md5 text, stranka text, pocty jsonb) on commit drop;`);
  r.push(`insert into parita_pripady values`);
  const vse = pripady();
  const md5 = (x: string) => createHash("md5").update(x).digest("hex");
  r.push(
    vse
      .map((p, i) => {
        const v = vypocti(data, p);
        const stranka = i % 13 === 0 && v.polozky.length > 12 ? md5(v.polozky.slice(5, 12).join(",")) + "|" + v.polozky.length : null;
        const pocty = i % 7 === 0 ? JSON.stringify({ ...v.pocty, stavy: JSON.parse(jsonKlice(v.stavy)) }) : null;
        return `(${i},${sqlText(p.skupina)},${sqlText(p.stav)},${sqlText(p.hledani)},${p.pobocka ? `'${p.pobocka}'` : "null"},${p.filtrPresunu},${p.sReklamacemi},${sqlText(p.podskupina)},'${md5(v.polozky.join(","))}',${sqlText(stranka)},${sqlText(pocty)})`;
      })
      .join(",\n") + ";",
  );
  const spolecne = `${sqlPole(ZNAME.concat(PREVEDENO))}, ${sqlText(NAHRADNI)}, ${sqlPole(FINALNI)}, ${sqlPole(K_PREVZETI)}, '${JA}'::uuid`;
  const arg = `'${SERVIS}'::uuid, p.pobocka, p.skupina, p.stav, p.hledani, ${spolecne}, p.presuny, '${HRANICE.toISOString()}'::timestamptz`;
  r.push(`do $$
declare
  p record; v_je text; v_n int := 0; v_chyby text[] := '{}';
begin
  for p in select * from parita_pripady order by n loop
    select md5(coalesce(string_agg(s.typ || ':' || s.id, ',' order by s.k), '')) into v_je
      from public.zakazky_seznam(${arg}, p.rekl, p.podskupina, 0, 500) with ordinality as s(typ, id, radek, celkem, k);
    if v_je is distinct from p.md5 then v_chyby := v_chyby || format('%s seznam', p.n); end if;
    if p.stranka is not null then
      select md5(string_agg(s.typ || ':' || s.id, ',' order by s.k)) || '|' || max(s.celkem) into v_je
        from public.zakazky_seznam(${arg}, p.rekl, p.podskupina, 5, 7) with ordinality as s(typ, id, radek, celkem, k);
      if v_je is distinct from p.stranka then v_chyby := v_chyby || format('%s stránka', p.n); end if;
    end if;
    if p.pocty is not null and public.zakazky_pocty(${arg}, p.rekl) is distinct from p.pocty then
      v_chyby := v_chyby || format('%s počty: %s ≠ %s', p.n, public.zakazky_pocty(${arg}, p.rekl), p.pocty);
    end if;
    v_n := v_n + 1;
  end loop;
  if cardinality(v_chyby) > 0 then
    raise exception 'FAIL parita seznamu: % rozdílů z % případů, první: %', cardinality(v_chyby), v_n, array_to_string(v_chyby[1:5], '; ');
  end if;
  raise notice 'ok  parita seznamu zakázek: % případů', v_n;
end $$;`);
  // Další filtry: zakazky_seznam s p_filtry = filtr v prohlížeči (odpovidaFiltrum).
  r.push(`create temp table parita_filtry (n int, skupina text, stav text, hledani text, pobocka uuid, filtry jsonb, md5 text, pocet int) on commit drop;`);
  r.push(`insert into parita_filtry values`);
  const vseF = pripadyFiltru();
  r.push(
    vseF
      .map((p, i) => {
        const v = vypocti(data, p);
        return `(${i},${sqlText(p.skupina)},${sqlText(p.stav)},${sqlText(p.hledani)},${p.pobocka ? `'${p.pobocka}'` : "null"},${sqlText(JSON.stringify(filtryProServer(p.filtry!, kontextFiltru(data))))},'${md5(v.polozky.join(","))}',${v.polozky.length})`;
      })
      .join(",\n") + ";",
  );
  const argF = `'${SERVIS}'::uuid, p.pobocka, p.skupina, p.stav, p.hledani, ${spolecne}, false, '${HRANICE.toISOString()}'::timestamptz`;
  r.push(`do $$
declare
  p record; v_je text; v_n int := 0; v_neprazdne int := 0; v_chyby text[] := '{}';
begin
  for p in select * from parita_filtry order by n loop
    select md5(coalesce(string_agg(s.typ || ':' || s.id, ',' order by s.k), '')) into v_je
      from public.zakazky_seznam(${argF}, true, 'all', 0, 500, null, p.filtry) with ordinality as s(typ, id, radek, celkem, k);
    if v_je is distinct from p.md5 then v_chyby := v_chyby || format('%s %s', p.n, p.filtry); end if;
    if p.pocet > 0 then v_neprazdne := v_neprazdne + 1; end if;
    v_n := v_n + 1;
  end loop;
  if cardinality(v_chyby) > 0 then
    raise exception 'FAIL parita dalších filtrů: % rozdílů z % případů, první: %', cardinality(v_chyby), v_n, array_to_string(v_chyby[1:5], '; ');
  end if;
  raise notice 'ok  parita dalších filtrů seznamu: % případů (% neprázdných)', v_n, v_neprazdne;
end $$;`);
  // Oprávnění: funkce jsou SECURITY INVOKER, takže vidí jen to, co RLS tabulek.
  const VLASTNIK = "c5000000-0000-4000-8000-000000000001";
  const OMEZENY = "c5000000-0000-4000-8000-000000000002";
  const CIZI = "c5000000-0000-4000-8000-000000000003";
  const SERVIS2 = "5e000000-0000-4000-8000-000000000002";
  r.push(`set local session_replication_role = replica;
insert into public.services (id, name) values ('${SERVIS2}', 'Cizí servis');
insert into auth.users (id, email) values ('${VLASTNIK}', 'vlastnik@parita.test'), ('${OMEZENY}', 'omezeny@parita.test'), ('${CIZI}', 'cizi@parita.test');
insert into public.service_memberships (service_id, user_id, role, capabilities, home_branch_id, branch_ids, pozastaveno) values
  ('${SERVIS}', '${VLASTNIK}', 'owner', '{}', null, null, false),
  ('${SERVIS}', '${OMEZENY}', 'member', '{"branch_only":"true"}', '${B2}', null, false),
  ('${SERVIS2}', '${CIZI}', 'owner', '{}', null, null, false);
set local session_replication_role = origin;
create temp table parita_rls (uzivatel text, seznam bigint, pocty int, tabulka bigint) on commit drop;
grant all on parita_rls to authenticated;`);
  const argRls = `'${SERVIS}'::uuid, null, 'all', null, '', ${spolecne}, false, '${HRANICE.toISOString()}'::timestamptz`;
  for (const [jmeno, uid] of [["vlastnik", VLASTNIK], ["omezeny", OMEZENY], ["cizi", CIZI]] as const) {
    r.push(`select set_config('request.jwt.claims', json_build_object('sub', '${uid}', 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', '${uid}', true) \\g /dev/null
set local role authenticated;
insert into parita_rls select '${jmeno}',
  (select count(*) from public.zakazky_seznam(${argRls}, false, 'all', 0, 500)),
  (public.zakazky_pocty(${argRls}, false) ->> 'all')::int,
  (select count(*) from public.tickets where service_id = '${SERVIS}' and deleted_at is null);
reset role;`);
  }
  r.push(`do $$
declare v record;
begin
  for v in select * from parita_rls loop
    if v.seznam <> v.tabulka then
      raise exception 'FAIL parita RLS: % vidí přes zakazky_seznam % zakázek, v tabulce %', v.uzivatel, v.seznam, v.tabulka;
    end if;
  end loop;
  if (select tabulka from parita_rls where uzivatel = 'cizi') <> 0 or (select pocty from parita_rls where uzivatel = 'cizi') <> 0 then
    raise exception 'FAIL parita RLS: člen cizího servisu vidí zakázky';
  end if;
  if (select seznam from parita_rls where uzivatel = 'omezeny') >= (select seznam from parita_rls where uzivatel = 'vlastnik') then
    raise exception 'FAIL parita RLS: člen omezený na pobočku vidí všechno (test by nic neověřil)';
  end if;
  if has_function_privilege('anon', 'public.zakazky_seznam(uuid,uuid,text,text,text,text[],text,text[],text[],uuid,boolean,timestamptz,boolean,text,integer,integer,jsonb,jsonb)', 'execute')
     or has_function_privilege('anon', 'public.zakazky_pocty(uuid,uuid,text,text,text,text[],text,text[],text[],uuid,boolean,timestamptz,boolean,jsonb)', 'execute') then
    raise exception 'FAIL parita RLS: anon smí volat seznam zakázek';
  end if;
  raise notice 'ok  seznam zakázek pod RLS: vlastník %, omezený %, cizí %',
    (select seznam from parita_rls where uzivatel = 'vlastnik'), (select seznam from parita_rls where uzivatel = 'omezeny'), (select seznam from parita_rls where uzivatel = 'cizi');
end $$;`);
  r.push(`rollback;`);
  return r.join("\n") + "\n";
}

describe("parita seznamu zakázek (prohlížeč × server)", () => {
  it("supabase/tests/zakazky_seznam_parita.sql odpovídá dnešním pravidlům", () => {
    const obsah = vygeneruj();
    if (process.env.PARITA_ZAPIS === "1") writeFileSync(SOUBOR, obsah);
    expect(readFileSync(SOUBOR, "utf8"), "pravidla se změnila – PARITA_ZAPIS=1 a znovu spustit SQL test").toBe(obsah);
  });

  it("případy dalších filtrů nejsou triviální (každý filtr něco najde i něco vyřadí)", () => {
    const data = vytvorData();
    const zaklad = vypocti(data, { skupina: "all", stav: null, hledani: "", pobocka: null, filtrPresunu: false, sReklamacemi: false, podskupina: "all" }).polozky.length;
    const videne = new Set<string>();
    for (const p of pripadyFiltru()) {
      if (p.skupina !== "all" || p.stav || p.hledani || p.pobocka) continue;
      const n = vypocti(data, p).polozky.length;
      const klic = JSON.stringify(p.filtry);
      if (videne.has(klic)) continue;
      videne.add(klic);
      expect(n, klic).toBeGreaterThan(0);
      expect(n, klic).toBeLessThan(zaklad);
    }
    expect(videne.size).toBe(24);
  });

  it("data pokrývají všechny záložky (žádný případ není triviálně prázdný)", () => {
    const data = vytvorData();
    for (const skupina of ["all", "active", "final", "moje", "presun", "termin", "reklamace"] as GroupKey[]) {
      const v = vypocti(data, { skupina, stav: null, hledani: "", pobocka: null, filtrPresunu: false, sReklamacemi: true, podskupina: "all" });
      expect(v.polozky.length, skupina).toBeGreaterThan(2);
    }
  });
});
