/**
 * Provozní centrum – načítání dat. Jen čtení přes RPC owner_* (migrace 20261223100000)
 * a stávající RPC/edge funkce; zápisy jdou přes RPC s idempotentním klíčem.
 *
 * Žádný agresivní polling: vše se načte při otevření obrazovky a na tlačítko
 * Obnovit; automatické obnovení (Stav Jobi) je volitelné, nejdřív po 60 s a jen
 * při viditelné kartě. GitHub (veřejné API bez tokenu, 60 požadavků/h) se drží
 * v mezipaměti 5 minut.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, supabaseAnonKey, supabaseFetch, supabaseUrl } from "../../lib/supabaseClient";
import type { BehWorkflow, GithubData, KontrolaZive, Vydani } from "./model";

type Rpc = { rpc: (f: string, a?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>; from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
export const klient = (): Rpc | null => (supabase as unknown as Rpc | null) ?? null;

export type Vysledek<T> = { data: T } | { nenasazeno: true } | { chyba: string };

const NENASAZENO = (e: { code?: string; message?: string }) => e.code === "PGRST202" || e.code === "42883" || e.code === "PGRST205" || e.code === "42P01" || /Could not find the (function|table)/i.test(e.message ?? "");

/** Zavolá RPC; chybějící funkce (migrace není na serveru) = „nenasazeno“, ne chyba. */
export async function volej<T>(nazev: string, args: Record<string, unknown> = {}): Promise<Vysledek<T>> {
  const sb = klient();
  if (!sb) return { chyba: "Chybí konfigurace Supabase." };
  try {
    const { data, error } = await sb.rpc(nazev, args);
    if (!error) return { data: data as T };
    if (NENASAZENO(error)) return { nenasazeno: true };
    return { chyba: error.message ?? "Načtení selhalo." };
  } catch (e) {
    return { chyba: e instanceof Error ? e.message : String(e) };
  }
}

/** Nový klíč operace pro idempotentní zápis (dvojklik = jeden zápis). */
export const novyKlic = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

/** Obecné načítání s obnovením; výsledek drží čas posledního načtení. */
export function useNacteni<T>(nacti: () => Promise<Vysledek<T>>, klic: string) {
  // Načítá se při změně klíče; „nacitam“ platí i do doby, než dorazí výsledek pro nový klíč.
  const [stav, setStav] = useState<{ v: Vysledek<T> | null; kdy: Date | null; nacitam: boolean; klic: string | null }>({ v: null, kdy: null, nacitam: true, klic: null });
  const verze = useRef(0);
  const posledniNacti = useRef(nacti);
  useEffect(() => { posledniNacti.current = nacti; });
  const spust = useCallback((k: string) => {
    const moje = ++verze.current;
    void posledniNacti.current().then((v) => { if (moje === verze.current) setStav({ v, kdy: new Date(), nacitam: false, klic: k }); });
  }, []);
  useEffect(() => { spust(klic); }, [klic, spust]);
  const obnov = useCallback(() => { setStav((s) => ({ ...s, nacitam: true })); spust(klic); }, [klic, spust]);
  const v = stav.v;
  return {
    data: v && "data" in v ? v.data : null,
    nenasazeno: !!v && "nenasazeno" in v,
    chyba: v && "chyba" in v ? v.chyba : null,
    nacitam: stav.nacitam || stav.klic !== klic,
    kdy: stav.kdy,
    obnov,
  };
}

// ── Živé kontroly ────────────────────────────────────────────────────────────

async function token(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

/** Edge funkce: zavolá kontrolní funkci, kterou smí jen majitel (1 řádek, poslední hodina). */
export async function kontrolaEdge(): Promise<KontrolaZive> {
  const cas = new Date().toISOString();
  try {
    const t = await token();
    if (!t || !supabaseUrl || !supabaseAnonKey) return { ok: false, cas, detail: "nejste přihlášeni" };
    const res = await supabaseFetch(`${supabaseUrl}/functions/v1/error-logs-list`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}`, apikey: supabaseAnonKey },
      body: JSON.stringify({ limit: 1, sinceHours: 1 }),
    });
    return { ok: res.ok, cas, detail: res.ok ? "HTTP 200" : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, cas, detail: e instanceof Error ? e.message : "bez odpovědi" };
  }
}

/** Web: version.json na stejné doméně (appjobi.com/servis). Z vývojového serveru nejde – null. */
export async function kontrolaWebu(): Promise<KontrolaZive | null> {
  if (import.meta.env.DEV) return null;
  const cas = new Date().toISOString();
  try {
    const res = await fetch(`/servis/version.json?t=${Date.now()}`, { cache: "no-store" });
    const j = (await res.json().catch(() => null)) as { build?: string; at?: string } | null;
    if (!res.ok || !j?.build) return { ok: false, cas, detail: `HTTP ${res.status}, bez build` };
    return { ok: true, cas, detail: `build ${String(j.build).slice(0, 12)}${j.at ? ` z ${new Date(j.at).toLocaleDateString("cs-CZ")}` : ""}` };
  } catch (e) {
    return { ok: false, cas, detail: e instanceof Error ? e.message : "bez odpovědi" };
  }
}

// ── GitHub (veřejné API, bez tokenu) ─────────────────────────────────────────

const REPO = "alexpapillier-lab/jobi";
const WORKFLOW = [
  { soubor: "uptime.yml", nazev: "Dostupnost zvenčí" },
  { soubor: "hlidac.yml", nazev: "Syntetický hlídač" },
  { soubor: "backup-db.yml", nazev: "Záloha databáze + zkouška obnovy" },
  { soubor: "backup-storage.yml", nazev: "Záloha úložiště" },
];
const GH_KLIC = "jobi-owner:github:v1";
const GH_PLATNOST = 5 * 60_000;

type GhBeh = { status: string; conclusion: string | null; created_at: string; html_url: string; event: string };
type GhVydani = { tag_name: string; name: string | null; published_at: string; prerelease: boolean; draft: boolean; body: string | null; assets: { name: string }[] };

export async function nactiGithub(vynutit = false): Promise<Vysledek<GithubData>> {
  try {
    const ulozene = sessionStorage.getItem(GH_KLIC);
    if (!vynutit && ulozene) {
      const u = JSON.parse(ulozene) as GithubData;
      if (Date.now() - new Date(u.nacteno).getTime() < GH_PLATNOST) return { data: u };
    }
  } catch { /* bez úložiště */ }
  try {
    const gh = async <T,>(cesta: string): Promise<T> => {
      const r = await fetch(`https://api.github.com/repos/${REPO}/${cesta}`, { headers: { Accept: "application/vnd.github+json" }, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!r.ok) throw new Error(r.status === 403 ? "GitHub omezil počet dotazů (60 za hodinu) – zkuste později." : `GitHub HTTP ${r.status}`);
      return (await r.json()) as T;
    };
    const [behy, vydani] = await Promise.all([
      Promise.all(WORKFLOW.map((w) => gh<{ workflow_runs?: GhBeh[] }>(`actions/workflows/${w.soubor}/runs?per_page=6&branch=main`).then((x) => ({
        ...w, behy: (x.workflow_runs ?? []).map((b): BehWorkflow => ({ stav: b.status, zaver: b.conclusion, zacatek: b.created_at, url: b.html_url, udalost: b.event })),
      })))),
      gh<GhVydani[]>("releases?per_page=30"),
    ]);
    const data: GithubData = {
      nacteno: new Date().toISOString(), workflow: behy,
      vydani: vydani.filter((r) => !r.draft).map((r): Vydani => ({ tag: r.tag_name, nazev: r.name ?? r.tag_name, publikovano: r.published_at, predbezne: r.prerelease, prilohy: r.assets.map((a) => a.name), popis: (r.body ?? "").slice(0, 2000) })),
    };
    try { sessionStorage.setItem(GH_KLIC, JSON.stringify(data)); } catch { /* plné úložiště */ }
    return { data };
  } catch (e) {
    return { chyba: e instanceof Error ? e.message : "GitHub nedostupný" };
  }
}

export const ODKAZ_GITHUB = `https://github.com/${REPO}`;

/** Stáhne text jako soubor (export CSV, report .md). */
export function stahni(nazev: string, obsah: string, typ: string) {
  const url = URL.createObjectURL(new Blob([obsah], { type: typ }));
  const a = document.createElement("a");
  a.href = url; a.download = nazev; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
