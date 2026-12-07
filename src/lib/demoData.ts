/**
 * Ukázková data pro nový servis.
 *
 * Ukázka se zakládá jen na výslovné kliknutí (První kroky → Přidat ukázková
 * data), nikdy sama. Jsou to jen zakázky s příznakem `tickets.ukazka`:
 * databáze je drží stranou od všeho skutečného – nemají telefon ani e-mail,
 * nepočítají se do statistik ani odměn, nespouští automatizace, SMS,
 * webhooky, faktury, pokladnu ani sklad a příznak nejde změnit
 * (migrace 20261214100000_ukazka_izolace.sql). Ceník a díly ve skladu se
 * dřív zakládaly taky; nová ukázka je nezakládá, ať se nemíchají s ostrými.
 * Stopa v nastavení servisu (`config.demo_data`) umí smazat i starší ukázku
 * včetně tehdejšího ceníku a dílů.
 */
import { supabase } from "./supabaseClient";
import { loadServiceConfig, mergeServiceConfig } from "./serviceSettingsSync";
import { zkratkaZConfigu } from "./servisy";

import { textChyby } from "../utils/errorNormalizer";
import {
  hodnotaZVstupu,
  poleViditelnePriPrijmu,
  typyZarizeniZConfigu,
  type HodnotyPoli,
  type TypZarizeni,
} from "../../supabase/functions/_shared/obory";
export type DemoStopa = {
  brandIds: string[];
  categoryIds: string[];
  modelIds: string[];
  repairIds: string[];
  ticketIds: string[];
  /** Ukázkové díly ve skladu (starší stopa je nemá). */
  productIds?: string[];
  createdAt: string;
};

/**
 * Stavy pro ukázkové zakázky podle stavů servisu: nový servis má výchozí
 * sadu, ale i servis s vlastními názvy dostane smysluplný rozklad – jedna
 * přijatá, jedna rozpracovaná, jedna připravená a jedna vydaná.
 */
async function ukazkoveStavy(serviceId: string): Promise<{ prijato: string; rozpracovano: string; pripraveno: string; vydano: string }> {
  const { data } = await (supabase!.from("service_statuses") as any).select("key,label,is_final").eq("service_id", serviceId);
  const stavy = (Array.isArray(data) ? data : []) as Array<{ key: string; label: string; is_final: boolean }>;
  const nekoncove = stavy.filter((s) => !s.is_final).map((s) => s.key);
  const koncove = stavy.filter((s) => s.is_final && !/(cancel|storno)/i.test(s.key) && !/(storn|zruš|nerealiz|neopraven|odmítn)/i.test(s.label)).map((s) => s.key);
  const vyber = (preferovane: string[], seznam: string[], zaloha: string) => preferovane.find((k) => seznam.includes(k)) ?? seznam[0] ?? zaloha;
  const prijato = vyber(["received"], nekoncove, "received");
  const rozpracovano = vyber(["repair", "diagnosis", "in_progress", "waiting_part"], nekoncove.filter((k) => k !== prijato), prijato);
  const pripraveno = vyber(["ready", "ready_for_pickup"], nekoncove.filter((k) => k !== prijato && k !== rozpracovano), rozpracovano);
  const vydano = vyber(["completed", "issued", "done"], koncove, "completed");
  return { prijato, rozpracovano, pripraveno, vydano };
}

const DNY = 24 * 3600_000;

/**
 * Číslo pro ukázkovou zakázku ve stejném tvaru, jaký servis používá.
 *
 * Zkratka se hledá stejně jako v generátoru čísel (`zkratkaZConfigu`), tedy
 * na obou místech configu i podle názvu firmy. Dřív se tu četlo jen
 * `config.abbreviation`: servisu, který má zkratku uloženou jen v
 * `companyData` (starší servis, ruční zásah), pak ukázková zakázka přistála
 * v seznamu jako „SRV…“ vedle ostrých „ASB…“ a vypadalo to jako chyba
 * číslování.
 */
async function dalsiKodZakazky(serviceId: string): Promise<string> {
  const config = await loadServiceConfig(serviceId);
  const prefix = zkratkaZConfigu(config);
  const rok = new Date().getFullYear().toString().slice(-2);
  const zaklad = prefix + rok;
  let dalsi = 1;
  if (supabase) {
    const { data } = await (supabase.from("tickets") as any)
      .select("code")
      .eq("service_id", serviceId)
      .like("code", zaklad + "%")
      .order("code", { ascending: false })
      .limit(1);
    const posledni = Array.isArray(data) && data[0]?.code ? String(data[0].code) : "";
    const cislo = parseInt(posledni.slice(-6), 10);
    if (Number.isFinite(cislo) && cislo > 0) dalsi = cislo + 1;
  }
  return zaklad + String(dalsi).padStart(6, "0");
}

export async function demoStopa(serviceId: string): Promise<DemoStopa | null> {
  const config = await loadServiceConfig(serviceId);
  const raw = config?.demo_data as DemoStopa | undefined;
  if (!raw || !Array.isArray(raw.modelIds)) return null;
  return raw;
}

type StavyUkazky = { prijato: string; rozpracovano: string; pripraveno: string; vydano: string };

/** Jedna ukázková zakázka nezávisle na servisu; typ a pole se dosadí podle configu. */
type VzorUkazky = {
  typ?: string;
  pole?: Record<string, string | number | boolean>;
  zarizeni: string;
  zakaznik: string;
  zavada: string;
  stav: string;
  cena: number;
  opravy: Array<[nazev: string, cena: number, naklady: number, nabidnuto?: boolean]>;
  diagnostika?: string;
  sleva?: number;
};

/**
 * Ukázky podle oboru: servis kol uvidí kola, ne telefony. Pořadí odpovídá
 * stavům přijato → rozpracováno → připraveno → vydáno.
 */
const UKAZKY_OBORU: Array<{ typ: string; zakazky: VzorUkazky[] }> = [
  {
    typ: "telefon",
    zakazky: [
      { typ: "telefon", zarizeni: "iPhone 13", zakaznik: "Jana Nováková", zavada: "Rozbitý displej po pádu", stav: "Prasklý displej, jinak bez poškození", cena: 3990, opravy: [["Výměna displeje", 3990, 2200]] },
      { typ: "telefon", zarizeni: "iPhone 14 Pro", zakaznik: "Petr Dvořák", zavada: "Rozbité zadní sklo", stav: "Zadní sklo prasklé v rohu", cena: 2990, opravy: [["Výměna zadního skla", 2990, 900]], diagnostika: "Zadní sklo rozbité, rám bez deformace. Kamera v pořádku." },
      { typ: "telefon", zarizeni: "iPhone 13", zakaznik: "Lucie Malá", zavada: "Rychle se vybíjí", stav: "Bez viditelného poškození, baterie 78 %", cena: 1490, opravy: [["Výměna baterie", 1490, 550], ["Čištění nabíjecího konektoru", 390, 0, true]], diagnostika: "Kapacita baterie 78 %, vyměněna za novou. Nabíjecí konektor zanesený – vyčištěn." },
      { typ: "telefon", zarizeni: "iPhone 13", zakaznik: "Tomáš Král", zavada: "Prasklý displej", stav: "Prasklý displej, dotyk funguje", cena: 3990, opravy: [["Výměna displeje", 3990, 2200]], diagnostika: "Displej vyměněn, dotyk i jas otestovány.", sleva: 10 },
    ],
  },
  {
    typ: "kolo",
    zakazky: [
      { typ: "kolo", pole: { typ_kola: "Horské", velikost_ramu: "L", velikost_kol: "29\"", brzdy: "Kotoučové hydraulické" }, zarizeni: "Horské kolo Trek Marlin", zakaznik: "Jana Nováková", zavada: "Jarní servis, brzdy pískají", stav: "Odřený rám, natažený řetěz", cena: 1290, opravy: [["Základní servis", 1290, 0]] },
      { typ: "elektrokolo", pole: { typ_kola: "Trekingové", motor: "Bosch Performance", kapacita_baterie: 625, najeto: 4200 }, zarizeni: "Elektrokolo Kellys", zakaznik: "Petr Dvořák", zavada: "Asistence vypadává", stav: "Odřený rám", cena: 890, opravy: [["Diagnostika elektrokola", 890, 0]], diagnostika: "Uvolněný konektor u motoru, chybový kód smazán." },
      { typ: "kolo", pole: { typ_kola: "Silniční", velikost_ramu: "56", brzdy: "Ráfkové" }, zarizeni: "Silniční kolo Specialized", zakaznik: "Lucie Malá", zavada: "Přeskakuje řetěz", stav: "Natažený řetěz", cena: 1690, opravy: [["Výměna řetězu", 690, 450], ["Seřízení řazení", 390, 0], ["Centrování kola", 290, 0, true]], diagnostika: "Řetěz natažený 0,75 %, vyměněn. Řazení seřízeno." },
      { typ: "kolo", pole: { typ_kola: "Městské" }, zarizeni: "Městské kolo", zakaznik: "Tomáš Král", zavada: "Píchlá zadní duše", stav: "Prasklý plášť", cena: 490, opravy: [["Výměna pláště nebo duše", 490, 180]], diagnostika: "Vyměněna duše, plášť v pořádku.", sleva: 10 },
    ],
  },
  {
    typ: "velky_spotrebic",
    zakazky: [
      { typ: "velky_spotrebic", pole: { druh: "Pračka", chybovy_kod: "E20" }, zarizeni: "Pračka Bosch Serie 6", zakaznik: "Jana Nováková", zavada: "Neodčerpává vodu", stav: "Poškrábaný plášť", cena: 1890, opravy: [["Výměna čerpadla", 1890, 900]] },
      { typ: "kavovar", pole: { pocet_vydeju: 8400 }, zarizeni: "Kávovar DeLonghi Magnifica", zakaznik: "Petr Dvořák", zavada: "Teče slabě káva", stav: "Vodní kámen", cena: 990, opravy: [["Odvápnění a servis kávovaru", 990, 150]], diagnostika: "Zanesená spařovací jednotka a okruh vodním kamenem." },
      { typ: "velky_spotrebic", pole: { druh: "Myčka" }, zarizeni: "Myčka Electrolux", zakaznik: "Lucie Malá", zavada: "Netopí", stav: "Bez viditelného poškození", cena: 2290, opravy: [["Výměna topného tělesa", 2290, 1100], ["Čištění", 350, 0, true]], diagnostika: "Přerušené topné těleso, vyměněno. Filtry vyčištěny." },
      { typ: "maly_spotrebic", zarizeni: "Tyčový vysavač Dyson", zakaznik: "Tomáš Král", zavada: "Nesaje", stav: "Poškrábaný", cena: 690, opravy: [["Čištění", 690, 0]], diagnostika: "Ucpaný cyklon a filtr, vyčištěno.", sleva: 10 },
    ],
  },
  {
    typ: "zahradni_technika",
    zakazky: [
      { typ: "zahradni_technika", pole: { druh: "Sekačka", pohon: "Benzín", motohodiny: 120 }, zarizeni: "Sekačka Honda", zakaznik: "Jana Nováková", zavada: "Nejde nastartovat", stav: "Tupý nůž", cena: 1490, opravy: [["Předsezónní servis", 1490, 300]] },
      { typ: "motorova_pila", pole: { pohon: "Benzín", delka_listy: 40, motohodiny: 60 }, zarizeni: "Motorová pila Stihl", zakaznik: "Petr Dvořák", zavada: "Nedrží volnoběh", stav: "Bez poškození", cena: 990, opravy: [["Seřízení a čištění karburátoru", 990, 0]], diagnostika: "Zanesený palivový filtr, karburátor seřízen." },
      { typ: "elektricke_naradi", pole: { pohon: "Akumulátor", platforma: "Makita LXT" }, zarizeni: "Aku vrtačka Makita", zakaznik: "Lucie Malá", zavada: "Jiskří a slabě táhne", stav: "Opotřebený", cena: 790, opravy: [["Výměna uhlíků", 790, 200]], diagnostika: "Opotřebené uhlíky, vyměněny." },
      { typ: "zahradni_technika", pole: { druh: "Křovinořez", pohon: "Benzín" }, zarizeni: "Křovinořez Husqvarna", zakaznik: "Tomáš Král", zavada: "Pravidelný servis", stav: "Bez poškození", cena: 890, opravy: [["Předsezónní servis", 890, 150]], diagnostika: "Vyměněna svíčka a vzduchový filtr.", sleva: 10 },
    ],
  },
  {
    typ: "hodinky",
    zakazky: [
      { typ: "hodinky", pole: { strojek: "Automatický", vodotesnost: "10 bar" }, zarizeni: "Hodinky Seiko 5", zakaznik: "Jana Nováková", zavada: "Zpožďují se", stav: "Odřené sklo", cena: 1990, opravy: [["Revize strojku", 1990, 300]] },
      { typ: "hodinky", pole: { strojek: "Quartz" }, zarizeni: "Hodinky Casio", zakaznik: "Petr Dvořák", zavada: "Nejdou", stav: "Bez poškození", cena: 290, opravy: [["Výměna baterie", 290, 40]], diagnostika: "Vybitá baterie, těsnění v pořádku." },
      { typ: "sperk", pole: { druh: "Prsten", material: "Zlato", ryzost: "585" }, zarizeni: "Zlatý prsten", zakaznik: "Lucie Malá", zavada: "Zmenšit o dvě velikosti", stav: "Mírně poškrábaný", cena: 890, opravy: [["Změna velikosti prstenu", 890, 0], ["Leštění", 250, 0, true]] },
      { typ: "sperk", pole: { druh: "Řetízek", material: "Stříbro" }, zarizeni: "Stříbrný řetízek", zakaznik: "Tomáš Král", zavada: "Přetržený řetízek", stav: "Přetržený", cena: 390, opravy: [["Pájení řetízku", 390, 0]], diagnostika: "Spojeno pájením, zapínání v pořádku.", sleva: 10 },
    ],
  },
  {
    typ: "zarizeni",
    zakazky: [
      { typ: "zarizeni", zarizeni: "Bluetooth reproduktor", zakaznik: "Jana Nováková", zavada: "Nenabíjí se", stav: "Odřený", cena: 690, opravy: [["Výměna konektoru", 690, 120]] },
      { typ: "zarizeni", zarizeni: "Herní ovladač", zakaznik: "Petr Dvořák", zavada: "Ujíždí páčka", stav: "Bez poškození", cena: 590, opravy: [["Výměna páčky", 590, 150]], diagnostika: "Opotřebený potenciometr levé páčky." },
      { typ: "zarizeni", zarizeni: "Sluchátka", zakaznik: "Lucie Malá", zavada: "Nehraje levá strana", stav: "Opotřebené náušníky", cena: 490, opravy: [["Oprava kabelu", 490, 0], ["Výměna náušníků", 390, 200, true]], diagnostika: "Přerušený vodič u konektoru." },
      { typ: "zarizeni", zarizeni: "Rádio", zakaznik: "Tomáš Král", zavada: "Chrčí reproduktor", stav: "Bez poškození", cena: 450, opravy: [["Výměna reproduktoru", 450, 180]], diagnostika: "Reproduktor vyměněn, otestováno.", sleva: 10 },
    ],
  },
];

/**
 * Vybere ukázku podle typů zařízení, které servis má (z šablony oboru).
 * Servis bez typů dostane původní ukázku s telefony.
 */
export function vyberUkazku(typy: TypZarizeni[]): VzorUkazky[] {
  const ids = new Set(typy.filter((t) => !t.archivovano).map((t) => t.id));
  return (UKAZKY_OBORU.find((u) => ids.has(u.typ)) ?? UKAZKY_OBORU[0]).zakazky;
}

/** Typ a hodnoty polí jen podle toho, co servis opravdu má – nic neplatného. */
function zarizeniUkazky(vzor: VzorUkazky, typy: TypZarizeni[]): Record<string, unknown> {
  const typ = typy.find((t) => t.id === vzor.typ && !t.archivovano);
  if (!typ) return {};
  const hodnoty: HodnotyPoli = {};
  for (const p of typ.pole) {
    if (p.archivovano) continue;
    const v = vzor.pole?.[p.id];
    if (v !== undefined && !(p.typ === "vyber" && !(p.moznosti ?? []).includes(String(v)))) {
      const h = hodnotaZVstupu(p, typeof v === "number" ? String(v) : v);
      if (h) hodnoty[p.id] = h;
    }
  }
  // Podmíněná pole bez splněné podmínky pryč, povinná nevyplněná jako „neví“.
  for (const p of typ.pole) {
    if (hodnoty[p.id] && !poleViditelnePriPrijmu(p, hodnoty)) delete hodnoty[p.id];
  }
  for (const p of typ.pole) {
    if (p.povinne && !p.archivovano && !hodnoty[p.id] && poleViditelnePriPrijmu(p, hodnoty)) {
      const h = hodnotaZVstupu(p, null, true);
      if (h) hodnoty[p.id] = h;
    }
  }
  return { device_type: typ.id, device_fields: hodnoty };
}

/**
 * Řádky ukázkových zakázek (bez service_id a čísla). Samostatně kvůli testu:
 * ukázka nesmí mít kontakt a jméno „Ukázka – …“ s poznámkou „(ukázková
 * zakázka)“ musí zůstat – podle nich migrace pozná starší ukázky.
 */
export function ukazkoveZakazky(
  stavy: StavyUkazky,
  ted: number,
  typy: TypZarizeni[] = []
): Array<Record<string, unknown> & { ukazka: true }> {
  const oprava = ([nazev, cena, naklady, nabidnuto]: VzorUkazky["opravy"][number]) => ({ id: `ukazka_${Math.random().toString(36).slice(2, 10)}`, name: nazev, type: "manual", price: cena, costs: naklady, ...(nabidnuto ? { nabidnuto: true } : {}) });
  const poradi: Array<{ stav: string; vytvoreno: number; dokonceno?: number }> = [
    { stav: stavy.prijato, vytvoreno: 1 },
    { stav: stavy.rozpracovano, vytvoreno: 3 },
    { stav: stavy.pripraveno, vytvoreno: 5 },
    { stav: stavy.vydano, vytvoreno: 9, dokonceno: 6 },
  ];
  return vyberUkazku(typy).map((v, i) => {
    const p = poradi[i] ?? poradi[0];
    return {
      title: v.zarizeni, device_label: v.zarizeni, status: p.stav,
      notes: `${v.zavada} (ukázková zakázka)`, customer_name: `Ukázka – ${v.zakaznik}`,
      device_condition: v.stav, estimated_price: v.cena,
      performed_repairs: v.opravy.map(oprava),
      ...(v.diagnostika ? { diagnostic_text: v.diagnostika } : {}),
      ...(v.sleva ? { discount_type: "percentage", discount_value: v.sleva } : {}),
      ...zarizeniUkazky(v, typy),
      created_at: new Date(ted - p.vytvoreno * DNY).toISOString(),
      ...(p.dokonceno ? { completed_at: new Date(ted - p.dokonceno * DNY).toISOString() } : {}),
      ukazka: true as const,
    };
  });
}

/** Založí ukázkové zakázky (bez ceníku a skladu). Vrací chybu, nebo nic. */
export async function vytvoritDemoData(serviceId: string): Promise<{ error?: string }> {
  if (!supabase) return { error: "Supabase není k dispozici" };
  const stopa: DemoStopa = { brandIds: [], categoryIds: [], modelIds: [], repairIds: [], ticketIds: [], createdAt: new Date().toISOString() };
  try {
    // Ukázkové zakázky ve čtyřech stavech: přijatá, rozpracovaná, připravená
    // k převzetí a vydaná před pár dny. Žádná nejde do Statistik (`ukazka`).
    // Bez telefonu a e-mailu – databáze ukázku s kontaktem odmítne.
    // Čísla se odvozují stejně jako u běžné zakázky, jinak by v seznamu
    // svítila pomlčka a vypadala by rozbitě.
    const stavy = await ukazkoveStavy(serviceId);
    const ted = Date.now();
    // Ukázka podle oboru servisu (typy zařízení z šablony).
    const zakazky = ukazkoveZakazky(stavy, ted, typyZarizeniZConfigu(await loadServiceConfig(serviceId)));
    for (const z of zakazky) {
      const kod = await dalsiKodZakazky(serviceId);
      const { data: ticket, error: ticketErr } = await (supabase.from("tickets") as any)
        .insert({ service_id: serviceId, code: kod, ...z })
        .select("id")
        .single();
      if (ticketErr) throw new Error(ticketErr.message);
      stopa.ticketIds.push(ticket.id);
    }

    await mergeServiceConfig(serviceId, { demo_data: stopa });
    return {};
  } catch (e) {
    // Co se stihlo vytvořit, ať nezůstane viset bez záznamu.
    await mergeServiceConfig(serviceId, { demo_data: stopa });
    return { error: textChyby(e) };
  }
}

/** Smaže přesně to, co založila `vytvoritDemoData`. */
export async function smazatDemoData(serviceId: string): Promise<{ error?: string }> {
  if (!supabase) return { error: "Supabase není k dispozici" };
  const stopa = await demoStopa(serviceId);
  if (!stopa) return {};
  const smaz = async (tabulka: string, ids: string[]) => {
    if (ids.length === 0) return;
    const { error } = await (supabase!.from(tabulka) as any).delete().in("id", ids);
    if (error) throw new Error(`${tabulka}: ${error.message}`);
  };
  try {
    // Zakázky se nemažou natvrdo (nemají DELETE politiku, jde to jen přes RPC
    // do koše) – jinak by se tiše nesmazalo nic a hlásili bychom úspěch.
    for (const id of stopa.ticketIds) {
      const { error } = await (supabase as any).rpc("soft_delete_ticket", { p_ticket_id: id });
      if (error) throw new Error(`zakázka: ${error.message}`);
    }
    await smaz("inventory_products", stopa.productIds ?? []);
    await smaz("repairs", stopa.repairIds);
    await smaz("device_models", stopa.modelIds);
    await smaz("device_categories", stopa.categoryIds);
    await smaz("device_brands", stopa.brandIds);
    await mergeServiceConfig(serviceId, { demo_data: null });
    return {};
  } catch (e) {
    return { error: textChyby(e) };
  }
}
