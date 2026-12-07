/**
 * Načítání dat pro admin. Používá jen čtecí volání, která dnes dělají
 * jednotlivé panely Owner – žádná nová funkce na serveru. Každý zdroj se
 * načítá zvlášť: když jeden selže, zbytek adminu funguje dál a Přehled
 * řekne, co se nenačetlo.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "../lib/supabaseClient";
import { obdobiZData, prevedPlatbu, type PlatbaServisu } from "../lib/platbyServisu";
import { textChyby } from "../utils/errorNormalizer";
import type { Chyba, Fakturace, Narok, Servis, SmsPrehled, Zakazky } from "./prehled";
import { demoData } from "./demo";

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

/** Kolik řádků zakázek najednou; víc = údaj je jen dolní odhad („neúplné“). */
const STROP_ZAKAZEK = 5000;
const DNI_ZAKAZEK = 60;

/**
 * Jedním dotazem zakázky všech servisů za 60 dní – jen `service_id` a čas
 * založení, žádný obsah. Majitel Jobi je skrytým členem každého servisu, takže
 * mu je RLS pouští. Pro stovky servisů to nahradí serverová agregace
 * (návrh v docs/OWNER_2.md), tohle je bezpečný mezikrok bez migrace.
 */
async function nactiZakazky(client: NonNullable<typeof supabase>): Promise<Zakazky> {
  const od = new Date(Date.now() - DNI_ZAKAZEK * 86_400_000).toISOString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sloupec ukazka není v generovaných typech
  const dotaz = (sUkazkou: boolean) => { let q = (client as any).from("tickets").select("service_id, created_at").gte("created_at", od); if (sUkazkou) q = q.eq("ukazka", false); return q.order("created_at", { ascending: false }).limit(STROP_ZAKAZEK); };
  let { data, error } = await dotaz(true);
  // Starší databáze bez sloupce ukazka: stejné čtení bez filtru.
  if (error) ({ data, error } = await dotaz(false));
  if (error) throw error;
  const radky = (data ?? []) as Zakazky["radky"];
  // PostgREST může mít vlastní nižší strop (obvykle 1000) – i to je „neúplné“.
  const nejstarsi = radky.length ? new Date(radky[radky.length - 1].created_at).getTime() : 0;
  const uplne = radky.length < 1000 || (radky.length < STROP_ZAKAZEK && radky.length % 1000 !== 0) || nejstarsi <= new Date(od).getTime() + 86_400_000;
  return { radky, dni: DNI_ZAKAZEK, uplne };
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
  /** Co se nenačetlo (název zdroje → hláška). */
  selhalo: Record<string, string>;
  nacteno: Date | null;
  nacitam: boolean;
};

const PRAZDNA: AdminData = { servisy: [], naroky: [], platby: [], chyby: [], sms: null, fakturace: null, zakazky: null, selhalo: {}, nacteno: null, nacitam: true };

export function useAdminData(zapnuto: boolean): AdminData & { obnov: () => Promise<void> } {
  const [data, setData] = useState<AdminData>(PRAZDNA);

  const obnov = useCallback(async () => {
    const demo = demoData();
    if (demo) { setData(demo); return; }
    if (!supabase) return;
    const client = supabase;
    setData((d) => ({ ...d, nacitam: true }));
    const selhalo: Record<string, string> = {};
    const zkus = async <T,>(nazev: string, f: () => Promise<T>, nahrada: T): Promise<T> => {
      try { return await f(); } catch (e) { selhalo[nazev] = textChyby(e); return nahrada; }
    };
    const [servisy, naroky, platby, chyby, sms, fakturace, zakazky] = await Promise.all([
      zkus("Servisy", async () => {
        const { data: d, error } = await client.functions.invoke("services-list", { headers: { Authorization: `Bearer ${await token()}` } });
        if (error) throw error;
        return ((d as { services?: Servis[] })?.services ?? []) as Servis[];
      }, [] as Servis[]),
      zkus("Tarify a moduly", async () => (await funkce<{ entitlements?: Narok[] }>("entitlements-manage", { action: "list" })).entitlements ?? [], [] as Narok[]),
      zkus("Platby", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("platby_prehled", { p_obdobi: obdobiZData(new Date()) });
        if (error) throw error;
        return Array.isArray(d) ? d.map(prevedPlatbu) : [];
      }, [] as PlatbaServisu[]),
      zkus("Chyby", async () => (await funkce<{ logs?: Chyba[] }>("error-logs-list", { sinceHours: 24, vcetneTestu: false })).logs ?? [], [] as Chyba[]),
      zkus("SMS", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("sms_owner_prehled");
        if (error) throw error;
        const o = (d ?? {}) as Partial<SmsPrehled>;
        return { kolize: Array.isArray(o.kolize) ? o.kolize : [], neprirazene: Array.isArray(o.neprirazene) ? o.neprirazene : [] };
      }, null as SmsPrehled | null),
      zkus("Tarify a fakturační údaje", async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC není v generovaných typech
        const { data: d, error } = await (client as any).rpc("jobi_faktury_servisy");
        if (error) throw error;
        return (Array.isArray(d) ? d : []) as Fakturace[];
      }, null as Fakturace[] | null),
      zkus("Aktivita servisů", () => nactiZakazky(client), null as Zakazky | null),
    ]);
    setData({ servisy, naroky, platby, chyby, sms, fakturace, zakazky, selhalo, nacteno: new Date(), nacitam: false });
  }, []);

  useEffect(() => { if (zapnuto) void obnov(); }, [zapnuto, obnov]);

  return { ...data, obnov };
}

// ── Data jednoho servisu (načítají se až na jeho detailu) ───────────────────

export type DetailData = {
  /** Časy založení zakázek za 91 dní; null = nedostupné. */
  zakazky: string[] | null;
  zakazkyUplne: boolean;
  /** Zapsané platby za posledních 12 měsíců: období → částka. */
  platby: Record<string, number> | null;
  /** SMS segmenty tento měsíc, limit a úložiště; null = nedostupné. */
  spotreba: { smsSegmenty: number; smsLimit: number | null; smsZapnuto: boolean; bajtu: number | null } | null;
  nacitam: boolean;
};

const PRAZDNY_DETAIL: DetailData = { zakazky: null, zakazkyUplne: true, platby: null, spotreba: null, nacitam: true };

export function useDetailServisu(id: string): DetailData {
  const [stav, setStav] = useState<{ id: string; data: DetailData }>({ id, data: PRAZDNY_DETAIL });
  useEffect(() => {
    let zije = true;
    if (demoData()) {
      const d = demoData()!;
      const zak = d.zakazky!.radky.filter((r) => r.service_id === id).map((r) => r.created_at).sort().reverse();
      const p = d.platby.find((x) => x.serviceId === id);
      const platby: Record<string, number> = {};
      if (p?.aktivni) for (let i = 1; i < 12; i++) { const m = new Date(); m.setDate(1); m.setMonth(m.getMonth() - i); if (i !== 4) platby[obdobiZData(m)] = p.cenaMesicne; }
      if (p?.zaplacenoAt) platby[p.obdobi] = p.cenaMesicne;
      setStav({ id, data: { zakazky: zak, zakazkyUplne: true, platby, spotreba: { smsSegmenty: zak.length * 2, smsLimit: 500, smsZapnuto: true, bajtu: zak.length * 3_400_000 }, nacitam: false } });
      return;
    }
    if (!supabase) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky a RPC mimo generované typy
    const sb = supabase as any;
    const od = new Date(Date.now() - 91 * 86_400_000).toISOString();
    const od12 = new Date(); od12.setDate(1); od12.setMonth(od12.getMonth() - 11);
    void Promise.all([
      sb.from("tickets").select("created_at").eq("service_id", id).gte("created_at", od).order("created_at", { ascending: false }).limit(5000),
      sb.from("platby").select("obdobi, castka").eq("service_id", id).gte("obdobi", obdobiZData(od12)),
      sb.rpc("jobi_spotreba_prehled"),
    ]).then(([z, p, s]) => {
      if (!zije) return;
      const radek = s.error ? null : ((s.data?.servisy ?? []) as Array<{ serviceId: string; smsSegmenty?: number; smsLimit?: number | null; smsZapnuto?: boolean; bajtu?: number | null }>).find((x) => x.serviceId === id);
      setStav({
        id,
        data: {
          zakazky: z.error ? null : ((z.data ?? []) as { created_at: string }[]).map((r) => r.created_at),
          zakazkyUplne: !z.error && (z.data ?? []).length < 1000,
          platby: p.error ? null : Object.fromEntries(((p.data ?? []) as { obdobi: string; castka: number }[]).map((r) => [r.obdobi, Number(r.castka) || 0])),
          spotreba: radek ? { smsSegmenty: Number(radek.smsSegmenty) || 0, smsLimit: radek.smsLimit ?? null, smsZapnuto: !!radek.smsZapnuto, bajtu: radek.bajtu ?? null } : null,
          nacitam: false,
        },
      });
    });
    return () => { zije = false; };
  }, [id]);
  return stav.id === id ? stav.data : PRAZDNY_DETAIL;
}
