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
import type { Chyba, Narok, Servis, SmsPrehled } from "./prehled";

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

export type AdminData = {
  servisy: Servis[];
  naroky: Narok[];
  platby: PlatbaServisu[];
  chyby: Chyba[];
  sms: SmsPrehled | null;
  /** Co se nenačetlo (název zdroje → hláška). */
  selhalo: Record<string, string>;
  nacteno: Date | null;
  nacitam: boolean;
};

const PRAZDNA: AdminData = { servisy: [], naroky: [], platby: [], chyby: [], sms: null, selhalo: {}, nacteno: null, nacitam: true };

export function useAdminData(zapnuto: boolean): AdminData & { obnov: () => Promise<void> } {
  const [data, setData] = useState<AdminData>(PRAZDNA);

  const obnov = useCallback(async () => {
    if (!supabase) return;
    const client = supabase;
    setData((d) => ({ ...d, nacitam: true }));
    const selhalo: Record<string, string> = {};
    const zkus = async <T,>(nazev: string, f: () => Promise<T>, nahrada: T): Promise<T> => {
      try { return await f(); } catch (e) { selhalo[nazev] = textChyby(e); return nahrada; }
    };
    const [servisy, naroky, platby, chyby, sms] = await Promise.all([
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
    ]);
    setData({ servisy, naroky, platby, chyby, sms, selhalo, nacteno: new Date(), nacitam: false });
  }, []);

  useEffect(() => { if (zapnuto) void obnov(); }, [zapnuto, obnov]);

  return { ...data, obnov };
}
