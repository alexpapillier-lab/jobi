/**
 * Načítání dat pro admin. Používá čtecí volání původních panelů Owner a –
 * pokud jsou na serveru – agregace owner_* (jinak čtení z prohlížeče). Každý zdroj se
 * načítá zvlášť: když jeden selže, zbytek adminu funguje dál a Přehled
 * řekne, co se nenačetlo.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSamoObnova } from "./samoObnova";
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "../lib/supabaseClient";
import { obdobiZData, prevedPlatbu, type PlatbaServisu } from "../lib/platbyServisu";
import { textChyby } from "../utils/errorNormalizer";
import type { Chyba, Fakturace, Narok, Servis, SmsPrehled, Zakazky } from "./prehled";
import { demoData } from "./demo";
import { agregace, nactiVse, ZAKAZKY_SKUTECNE } from "./analytika/cteni";
import { zacatekObdobi } from "./analytika/rady";
import { VLASTNIK, smi, type Ja } from "./lide/pravomoci";

async function token(): Promise<string> {
  if (!supabase) throw new Error("Chybí konfigurace Supabase.");
  // refreshSession: getSession() umí vrátit prošlý token (stejně jako v panelech).
  const { data } = await supabase.auth.refreshSession();
  const t = data?.session?.access_token ?? (await supabase.auth.getSession()).data?.session?.access_token;
  if (!t) throw new Error("Nejste přihlášeni.");
  return t;
}

async function funkce<T>(nazev: string, telo: Record<string, unknown>): Promise<T> {
  if (!supabaseUrl || !supabaseAnonKey) throw new Error("Chybí konfigurace Supabase.");
  const res = await supabaseFetch(`${supabaseUrl}/functions/v1/${nazev}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}`, apikey: supabaseAnonKey },
    body: JSON.stringify(telo),
  });
  const raw = await res.text();
  let data: unknown = {};
  try { if (raw) data = JSON.parse(raw); } catch { /* tělo není JSON */ }
  if (!res.ok) throw new Error((data as { error?: string })?.error || `Chyba ${res.status}`);
  return data as T;
}

/**
 * Kolik řádků smí seznam načíst, než to vzdá. Nejde o strop, za kterým by se
 * ukázal dolní odhad: když se zakázky do rozpočtu nevejdou, aktivita se
 * v seznamu neukáže vůbec („nedostupné“) a nastoupí serverová agregace
 * (jobi-interni:docs/OWNER_2.md, kap. 5.2). Dnes má celá databáze ~5 000 zakázek.
 */
const ROZPOCET_ZAKAZEK = 20_000;
const DNI_ZAKAZEK = 60;

/**
 * Zakázky všech servisů za 60 dní – jen `service_id` a čas založení, žádný
 * obsah, bez ukázkových a smazaných. Čte se po stránkách (PostgREST vrací
 * nejvýš 1000 řádků na dotaz), takže výsledek je buď úplný, nebo žádný.
 */
async function nactiZakazky(jenServer = false): Promise<Zakazky | null> {
  // 1) Serverová agregace: jeden požadavek, čísla po servisech (N kalendářních dnů v Praze).
  const srv = await agregace<{ service_id: string; zalozene: number; zalozene_predtim: number; posledni_zalozena: string | null }[]>("owner_aktivita_servisu", { p_dni: 30 });
  if ("data" in srv) {
    const poServisech: NonNullable<Zakazky["poServisech"]> = {};
    for (const r of srv.data ?? []) poServisech[r.service_id] = { ted: r.zalozene, pred: r.zalozene_predtim, posledni: r.posledni_zalozena };
    return { radky: [], dni: DNI_ZAKAZEK, uplne: true, poServisech, zdroj: "server" };
  }
  if ("chyba" in srv) throw new Error(srv.chyba);
  // Pozvaný člověk zakázky servisů číst nesmí (RLS) – bez agregace aktivitu neuvidí.
  if (jenServer) return null;
  // 2) Bez nasazené agregace: čtení řádků po stránkách (od začátku pražského dne před 59 dny).
  const od = zacatekObdobi(new Date(), DNI_ZAKAZEK);
  const r = await nactiVse<Zakazky["radky"][number]>({ tabulka: "tickets", sloupce: "id, service_id, created_at", cas: "created_at", od, filtry: ZAKAZKY_SKUTECNE, rozpocet: ROZPOCET_ZAKAZEK });
  if (r.chyba) throw new Error(r.chyba);
  if (!r.uplne) return { radky: [], dni: DNI_ZAKAZEK, uplne: false };
  return { radky: r.radky.map(({ service_id, created_at }) => ({ service_id, created_at })), dni: DNI_ZAKAZEK, uplne: true, zdroj: "prohlizec" };
}

export type AdminData = {
  servisy: Servis[];
  naroky: Narok[];
  platby: PlatbaServisu[];
  chyby: Chyba[];
  sms: SmsPrehled | null;
  /** Tarif, režim (interní/testovací) a fakturační údaje; null = nenačteno. */
  fakturace: Fakturace[] | null;
  /** Zakázky založené za posledních 60 dní (jen servis a čas); null = nedostupné. */
  zakazky: Zakazky | null;
  /** Počet poboček podle servisu (z entitlements-manage); null = nenačteno. */
  pobocek: Record<string, number> | null;
  /** Co se nenačetlo (název zdroje → hláška). */
  selhalo: Record<string, string>;
  nacteno: Date | null;
  nacitam: boolean;
};

const PRAZDNA: AdminData = { servisy: [], naroky: [], platby: [], chyby: [], sms: null, fakturace: null, zakazky: null, pobocek: null, selhalo: {}, nacteno: null, nacitam: true };

/**
 * `ja` říká, které zdroje má smysl číst: pozvanému se nenačítá nic, co by mu server
 * stejně odmítl (chyby, SMS, bez „trzby“ ani tarify a platby). Vynechaný zdroj není
 * selhání – obrazovky pozvaného ho vůbec neukazují. Rozhoduje ale vždy server.
 */
export function useAdminData(zapnuto: boolean, ja: Ja = VLASTNIK): AdminData & { obnov: () => Promise<void> } {
  const [data, setData] = useState<AdminData>(PRAZDNA);

  const obnov = useCallback(async () => {
    const demo = demoData();
    // Odložit o mikroúlohu: obnov() se volá i z efektu a synchronní setState v něm vadí.
    if (demo) {
      await Promise.resolve();
      // Ukázka pohledu pozvaného: stejné omezení, jaké by udělal server.
      setData(ja.vlastnik ? demo : {
        ...demo, chyby: [], sms: null, selhalo: {},
        servisy: smi(ja, "kontakty") ? demo.servisy : demo.servisy.map((s) => ({ ...s, owner_email: null })),
        ...(smi(ja, "trzby") ? {} : { naroky: [], platby: [], fakturace: null, pobocek: null }),
      });
      return;
    }
    if (!supabase) return;
    const client = supabase;
    setData((d) => ({ ...d, nacitam: true }));
    const selhalo: Record<string, string> = {};
    let pobocek: Record<string, number> | null = null;
    const vlastnik = ja.vlastnik;
    const trzby = smi(ja, "trzby");
    const zkus = async <T,>(nazev: string, f: () => Promise<T>, nahrada: T): Promise<T> => {
      try { return await f(); } catch (e) { selhalo[nazev] = textChyby(e); return nahrada; }
    };
    const [servisy, naroky, platby, chyby, sms, fakturace, zakazky] = await Promise.all([
      zkus("Servisy", async () => {
        // Pozvaný si o pohled adminu říká výslovně; v běžné aplikaci vidí jen své servisy.
        const { data: d, error } = await client.functions.invoke("services-list", { headers: { Authorization: `Bearer ${await token()}` }, ...(vlastnik ? {} : { body: { admin: true } }) });
        if (error) throw error;
        return ((d as { services?: Servis[] })?.services ?? []) as Servis[];
      }, [] as Servis[]),
      !trzby ? [] as Narok[] : zkus("Tarify a moduly", async () => {
        const o = await funkce<{ entitlements?: Narok[]; branchCounts?: Record<string, number> }>("entitlements-manage", { action: "list" });
        pobocek = o.branchCounts ?? null;
        return o.entitlements ?? [];
      }, [] as Narok[]),
      !trzby ? [] as PlatbaServisu[] : zkus("Platby", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("platby_prehled", { p_obdobi: obdobiZData(new Date()) });
        if (error) throw error;
        return Array.isArray(d) ? d.map(prevedPlatbu) : [];
      }, [] as PlatbaServisu[]),
      !vlastnik ? [] as Chyba[] : zkus("Chyby", async () => (await funkce<{ logs?: Chyba[] }>("error-logs-list", { sinceHours: 24, vcetneTestu: false })).logs ?? [], [] as Chyba[]),
      !vlastnik ? null : zkus("SMS", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("sms_owner_prehled");
        if (error) throw error;
        const o = (d ?? {}) as Partial<SmsPrehled>;
        return { kolize: Array.isArray(o.kolize) ? o.kolize : [], neprirazene: Array.isArray(o.neprirazene) ? o.neprirazene : [] };
      }, null as SmsPrehled | null),
      !trzby ? null : zkus("Tarify a fakturační údaje", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("jobi_faktury_servisy");
        if (error) throw error;
        return (Array.isArray(d) ? d : []) as Fakturace[];
      }, null as Fakturace[] | null),
      zkus("Aktivita servisů", () => nactiZakazky(!vlastnik), null as Zakazky | null),
    ]);
    setData({ servisy, naroky, platby, chyby, sms, fakturace, zakazky, pobocek, selhalo, nacteno: new Date(), nacitam: false });
  }, [ja]);

  // obnov() nastavuje stav až po await (načtení dat), ne synchronně v efektu.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (zapnuto) void obnov(); }, [zapnuto, obnov]);

  // Samo se obnovuje každou minutu (jen při viditelné kartě).
  const obnovZapnuto = useCallback(() => { if (zapnuto) void obnov(); }, [zapnuto, obnov]);
  useSamoObnova(data.nacteno, data.nacitam, obnovZapnuto);

  // Stabilní identita: Owner se překresluje při každé změně adresy (i při psaní
  // do hledání). Nový objekt při každém renderu by zneplatnil všechny useMemo
  // závislé na `data` (souhrny servisů, úkoly, CRM, analytika) a přepočítal je
  // znovu – při 1 000 servisech ~40–60 ms na každý úhoz (jobi-interni:docs/OWNER_2_VYKON.md).
  return useMemo(() => ({ ...data, obnov }), [data, obnov]);
}

// ── Data jednoho servisu (načítají se až na jeho detailu) ───────────────────

export type DetailData = {
  /** Zapsané platby za posledních 12 měsíců: období → částka. */
  platby: Record<string, number> | null;
  /** SMS segmenty tento měsíc, limit a úložiště; null = nedostupné. */
  spotreba: { smsSegmenty: number; smsLimit: number | null; smsZapnuto: boolean; bajtu: number | null } | null;
  /** Kdy byl servis založen (začátek vztahu); null = nedostupné. */
  zalozen: string | null;
  nacitam: boolean;
};

const PRAZDNY_DETAIL: DetailData = { platby: null, spotreba: null, zalozen: null, nacitam: true };

export function useDetailServisu(id: string): DetailData {
  const [stav, setStav] = useState<{ id: string; data: DetailData }>({ id, data: PRAZDNY_DETAIL });
  useEffect(() => {
    let zije = true;
    if (demoData()) {
      const d = demoData()!;
      const zak = d.zakazky!.radky.filter((r) => r.service_id === id);
      const p = d.platby.find((x) => x.serviceId === id);
      const platby: Record<string, number> = {};
      if (p?.aktivni) for (let i = 1; i < 12; i++) { const m = new Date(); m.setDate(1); m.setMonth(m.getMonth() - i); if (i !== 4) platby[obdobiZData(m)] = p.cenaMesicne; }
      if (p?.zaplacenoAt) platby[p.obdobi] = p.cenaMesicne;
      // Stejné pravidlo jako ukázková analytika: SMS posílá jen servis s nárokem.
      const smsNarok = d.naroky.some((n) => n.service_id === id && n.module === "sms" && n.active);
      const data: DetailData = { platby, spotreba: { smsSegmenty: smsNarok ? zak.length * 2 : 0, smsLimit: smsNarok ? 500 : null, smsZapnuto: smsNarok, bajtu: zak.length * 3_400_000 }, zalozen: new Date(Date.now() - (40 + (parseInt(id.slice(-3), 16) % 700)) * 86_400_000).toISOString(), nacitam: false };
      void Promise.resolve().then(() => { if (zije) setStav({ id, data }); });
      return () => { zije = false; };
    }
    if (!supabase) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky a RPC mimo generované typy
    const sb = supabase as any;
    const od12 = new Date(); od12.setDate(1); od12.setMonth(od12.getMonth() - 11);
    void Promise.all([
      sb.from("platby").select("obdobi, castka").eq("service_id", id).gte("obdobi", obdobiZData(od12)),
      sb.rpc("jobi_spotreba_prehled"),
      sb.from("services").select("created_at").eq("id", id).limit(1),
    ]).then(([p, s, sv]) => {
      if (!zije) return;
      const radek = s.error ? null : ((s.data?.servisy ?? []) as Array<{ serviceId: string; smsSegmenty?: number; smsLimit?: number | null; smsZapnuto?: boolean; bajtu?: number | null }>).find((x) => x.serviceId === id);
      setStav({
        id,
        data: {
          platby: p.error ? null : Object.fromEntries(((p.data ?? []) as { obdobi: string; castka: number }[]).map((r) => [r.obdobi, Number(r.castka) || 0])),
          spotreba: radek ? { smsSegmenty: Number(radek.smsSegmenty) || 0, smsLimit: radek.smsLimit ?? null, smsZapnuto: !!radek.smsZapnuto, bajtu: radek.bajtu ?? null } : null,
          zalozen: sv.error ? null : ((sv.data?.[0] as { created_at?: string } | undefined)?.created_at ?? null),
          nacitam: false,
        },
      });
    });
    return () => { zije = false; };
  }, [id]);
  return stav.id === id ? stav.data : PRAZDNY_DETAIL;
}
