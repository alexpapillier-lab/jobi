import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { jeTestovaciZaznam } from "../_shared/testovaciUcty.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { podnetyZHlidace, type SelhaniKontroly } from "../_shared/hlidac.ts";
import { resendFetch } from "../_shared/resend.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { podnetyBezpecnosti, type PodkladyBezpecnosti } from "../_shared/bezpecnost.ts";
import { mfaChybi } from "../_shared/pristup.ts";

// Klient bez vygenerovaného schématu: ReturnType<typeof createClient> se
// s ním v novějších typech supabase-js neshoduje a rpc pak vrací never).
// deno-lint-ignore no-explicit-any
type Klient = ReturnType<typeof createClient<any>>;

/**
 * Hlídač provozu. Jednou za hodinu se podívá, jestli se něco neděje, a když
 * ano, pošle e-mail. Volá ho pg_cron přes `public.alerts_tick()` se sdíleným
 * tajemstvím z Vaultu; ručně jde spustit i s tokenem root ownera, aby se dal
 * vyzkoušet.
 *
 * Záměrně hlídá jen málo věcí, ale takových, které znamenají „zákazník teď
 * nemůže pracovat“. Upozornění, které chodí zbytečně, si člověk za týden
 * odfiltruje do koše a pak přehlédne i to důležité.
 *
 * DRUHÝ VSTUP: `{ secret, source: "hlidac", selhani: [...] }` posílá
 * syntetický hlídač ze `scripts/hlidac/` (GitHub Actions, každých 15 minut).
 * Ten se na `error_logs` nedívá vůbec – zkouší hlavní cestu zvenčí a hlásí,
 * co dvakrát po sobě nefungovalo. Odesílá se to sem, a ne přímo přes Resend,
 * schválně: adresa majitele, klíč k Resendu i tlumení přes `alert_events` mají
 * zůstat na jednom místě. Druhé místo, kde se posílají e-maily, je druhé
 * místo, kde může chybět klíč.
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Kolik chyb za hodinu už není normální provoz. */
const PRAH_CHYB = 5;
/**
 * Chyby, které aplikace jen ukázala člověku (ui./auth.zobrazena_chyba), a
 * chyby nepřihlášených (anon.*) přibývají i při běžném provozu – výpadek
 * Wi-Fi, překlep. Do „hodně chyb“ se nepočítají; e-mail až při jejich vlně.
 */
const PRAH_ZOBRAZENYCH = 30;
const jeZobrazena = (code: string) => code.startsWith("ui.") || code.startsWith("auth.") || code.startsWith("anon.");
/** Kolik pádů aplikace stačí – pád znamená bílou obrazovku u zákazníka. */
const PRAH_PADU = 2;
/** Stejné upozornění se neopakuje dřív než za tolik hodin. */
const TICHO_HODIN = 6;

type Podnet = { druh: string; nadpis: string; podrobnosti: string[] };

/** „90 minut“ se čte hůř než „1,5 hodiny“ – v předmětu e-mailu to vadí. */
function popisOkna(minut: number): string {
  if (minut < 120) return `${minut} minut`;
  const h = minut / 60;
  const cele = Number.isInteger(h) ? String(h) : h.toFixed(1).replace(".", ",");
  return `${cele} ${h === 1 ? "hodinu" : h < 5 ? "hodiny" : "hodin"}`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const svc: Klient = createClient<any>(supabaseUrl, tajnyKlic()!);

  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const povoleno = await overitPristup(req, body, svc, supabaseUrl);
    if (!povoleno) {
      return json({ error: "Unauthorized" }, 401);
    }

    const oknoMinut = Number(body.windowMinutes) > 0 ? Math.min(1440, Number(body.windowMinutes)) : 60;
    const zkouska = body.dryRun === true;
    const od = new Date(Date.now() - oknoMinut * 60_000).toISOString();

    // Hlášení syntetického hlídače: podněty nejdou z error_logs, ale z toho,
    // co hlídači zvenčí nefungovalo. Všechno ostatní (tlumení, adresát,
    // odeslání, zápis do alert_events) je odsud dál společné.
    const zHlidace = body.source === "hlidac";
    if (zHlidace) {
      // Heartbeat: každý běh hlídače (i bez poruchy) se zapíše. Hodinový běh
      // z pg_cronu pak pozná, že hlídač ztichl (bezpecnost_podnety → hlidac).
      const { error: chybaBehu } = await svc.rpc("hlidac_zapis_beh", {
        p_zdroj: "hlidac",
        p_selhani: Array.isArray(body.selhani) ? body.selhani.length : 0,
        p_pokusy: Number(body.pokusy) || 1,
        p_nanecisto: zkouska,
      });
      if (chybaBehu) console.error("[alerts-check] zápis běhu hlídače:", chybaBehu.message);
    }
    const podnety = zHlidace
      ? podnetyZHlidace(
          Array.isArray(body.selhani) ? (body.selhani as SelhaniKontroly[]) : [],
          { pokusy: Number(body.pokusy) || 1, behUrl: typeof body.behUrl === "string" ? body.behUrl : null },
        )
      : await zjistitPodnety(svc, od, oknoMinut);
    if (podnety.length === 0) {
      return json({ ok: true, checked_since: od, alerts: 0 });
    }

    // Bez tlumení by při delším výpadku přišel e-mail každou hodinu.
    const poslane: string[] = [];
    const tlumene: string[] = [];
    for (const p of podnety) {
      if (await bylUzPoslan(svc, p.druh)) {
        tlumene.push(p.druh);
        continue;
      }
      poslane.push(p.druh);
    }
    const kOdeslani = podnety.filter((p) => poslane.includes(p.druh));
    if (kOdeslani.length === 0) {
      return json({ ok: true, checked_since: od, alerts: podnety.length, sent: 0, suppressed: tlumene });
    }

    if (zkouska) {
      return json({ ok: true, dryRun: true, checked_since: od, would_send: kOdeslani, suppressed: tlumene });
    }

    const komu = await adresat(svc);
    if (!komu) return json({ error: "Není kam upozornění poslat: nastav secret ALERT_EMAIL." }, 503);

    const uvod = zHlidace
      ? "Syntetický hlídač prošel hlavní cestu zvenčí a tohle nefungovalo."
      : `Okno ${popisOkna(oknoMinut)}.`;
    const vysledek = await odeslat(svc, komu, kOdeslani, uvod);
    if (!vysledek.ok) return json({ error: vysledek.error }, 502);

    for (const p of kOdeslani) {
      await svc.from("alert_events").insert({ kind: p.druh, detail: { nadpis: p.nadpis, podrobnosti: p.podrobnosti } });
    }
    return json({ ok: true, checked_since: od, sent: kOdeslani.map((p) => p.druh), suppressed: tlumene, to: komu });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }

  function json(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

/** Pustí dovnitř cron s tajemstvím z Vaultu, nebo root ownera s tokenem. */
async function overitPristup(
  req: Request,
  body: Record<string, unknown>,
  svc: Klient,
  supabaseUrl: string,
): Promise<boolean> {
  const secret = typeof body.secret === "string" ? body.secret : "";
  if (secret) {
    const { data, error } = await svc.rpc("alerts_cron_secret");
    // Bez tajemství se hlídač nepustí (a e-maily o chybách přestanou chodit);
    // ať je v logu vidět proč.
    if (error) console.error("[alerts-check] načtení tajemství selhalo:", error.message);
    const ocekavane = typeof data === "string" ? data : "";
    // Porovnání konstantní dobou – tajemství chodí zvenčí.
    if (ocekavane && secret.length === ocekavane.length) {
      let rozdil = 0;
      for (let i = 0; i < secret.length; i++) rozdil |= secret.charCodeAt(i) ^ ocekavane.charCodeAt(i);
      if (rozdil === 0) return true;
    }
    return false;
  }

  const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
  if (!authHeader) return false;
  const userClient = createClient(supabaseUrl, verejnyKlic()!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (mfaChybi(req, user)) return false;
  const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim() || null;
  return !!user && !!rootOwnerId && user.id.toLowerCase() === rootOwnerId.toLowerCase();
}

/** Co se za poslední okno stalo a stojí za e-mail. */
async function zjistitPodnety(
  svc: Klient,
  od: string,
  oknoMinut: number,
): Promise<Podnet[]> {
  const podnety: Podnet[] = [];

  const { data: chyby, error } = await svc
    .from("error_logs")
    .select("code,message,service_id,user_id,app_version,created_at,context")
    .gte("created_at", od)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`error_logs: ${error.message}`);
  type Radek = { code: string; message: string | null; service_id: string | null; user_id: string | null; app_version: string | null; context: Record<string, unknown> | null };
  // Chyby z vývojového serveru (hot reload) se zákazníka netýkají.
  // Vývoj (context.dev), automatické testy (context.automat) a testovací účty
  // chyby vyvolávají schválně – nejsou to výpadky.
  const radky = ((chyby ?? []) as Radek[]).filter((r) => !jeTestovaciZaznam(r));

  const pady = radky.filter((r) => r.code === "react.render_crash");
  if (pady.length >= PRAH_PADU) {
    podnety.push({
      druh: "pady_aplikace",
      nadpis: `Aplikace spadla ${pady.length}× za posledních ${popisOkna(oknoMinut)}`,
      podrobnosti: shrnout(pady),
    });
  }

  // Serverové chyby (edge funkce, zálohy) jsou poruchy už od prvního výskytu:
  // nejde o klienta s výpadkem Wi-Fi, ale o SMS, fakturu nebo automatizaci,
  // která neodešla. Jeden podnět na funkci; tlumení přes alert_events
  // (TICHO_HODIN) zajistí nejvýš jeden e-mail za 6 h na funkci.
  // kvota.* = projekce spotřeby Supabase nad 80 % kvóty tarifu Pro (workflow
  // supabase-kvoty.yml, jednou denně) – hrozí spend cap, proto hned a ne až při 5 chybách.
  const jeServerova = (code: string) => code.startsWith("edge.") || code.startsWith("zaloha.") || code.startsWith("kvota.");
  const podleFunkce = new Map<string, Radek[]>();
  for (const r of radky.filter((r) => jeServerova(r.code))) {
    const [druh, jmeno] = r.code.split(".");
    const k = `${druh}:${jmeno ?? "?"}`;
    podleFunkce.set(k, [...(podleFunkce.get(k) ?? []), r]);
  }
  for (const [k, rr] of podleFunkce) {
    const [druh, jmeno] = k.split(":");
    podnety.push({
      druh: k,
      nadpis: druh === "zaloha"
        ? `Záloha (${jmeno}) selhala`
        : druh === "kvota"
        ? `Limit služby: ${jmeno} – hrozí přerušení provozu (Owner → Provoz → Spotřeba)`
        : `Edge funkce ${jmeno} selhala ${rr.length}× za posledních ${popisOkna(oknoMinut)}`,
      podrobnosti: shrnout(rr),
    });
  }

  // Zbytek chyb se počítá dohromady; jednotlivá chyba je běžný provoz.
  const zobrazene = radky.filter((r) => jeZobrazena(r.code));
  if (zobrazene.length >= PRAH_ZOBRAZENYCH) {
    podnety.push({
      druh: "hodne_zobrazenych_chyb",
      nadpis: `${zobrazene.length} chyb ukázaných lidem za posledních ${popisOkna(oknoMinut)}`,
      podrobnosti: shrnout(zobrazene),
    });
  }
  const ostatni = radky.filter((r) => r.code !== "react.render_crash" && !jeServerova(r.code) && !jeZobrazena(r.code));
  if (ostatni.length >= PRAH_CHYB) {
    podnety.push({
      druh: "hodne_chyb",
      nadpis: `${ostatni.length} chyb za posledních ${popisOkna(oknoMinut)}`,
      podrobnosti: shrnout(ostatni),
    });
  }

  // Jedna chyba, která se opakuje v jednom servisu, znamená, že tam někdo
  // pořád dokola naráží do stejné zdi.
  const podleKombinace = new Map<string, number>();
  // Zobrazené chyby mají jeden společný kód – hlídá je práh výš.
  for (const r of radky.filter((r) => !jeServerova(r.code) && !jeZobrazena(r.code))) {
    const k = `${r.code}|${r.service_id ?? "-"}`;
    podleKombinace.set(k, (podleKombinace.get(k) ?? 0) + 1);
  }
  for (const [k, n] of podleKombinace) {
    if (n < 10) continue;
    const [code, servis] = k.split("|");
    podnety.push({
      druh: `opakovana_chyba:${code}`,
      nadpis: `Chyba ${code} se opakuje ${n}× v jednom servisu`,
      podrobnosti: [`servis ${servis}`, ...shrnout(radky.filter((r) => r.code === code).slice(0, 3))],
    });
  }

  // Cron úlohy (pg_cron) a volání edge funkcí z databáze (pg_net): jen počty.
  const { data: provoz, error: provozErr } = await svc.rpc("provoz_selhani", { p_od: od });
  if (provozErr) {
    console.error("[alerts-check] provoz_selhani:", provozErr.code);
  } else if (provoz) {
    const p = provoz as { cron: { uloha: string; pocet: number }[]; http: { stav: string; pocet: number }[] };
    for (const c of p.cron ?? []) {
      podnety.push({
        druh: `cron:${c.uloha}`,
        nadpis: `Cron úloha ${c.uloha} selhala ${c.pocet}× za posledních ${popisOkna(oknoMinut)}`,
        podrobnosti: ["Podrobnosti: Supabase → Database → Cron → Job runs (návratová zpráva se do e-mailu nedává)."],
      });
    }
    const http = (p.http ?? []).reduce((n, h) => n + h.pocet, 0);
    if (http > 0) {
      podnety.push({
        druh: "pg_net",
        nadpis: `Volání edge funkcí z databáze selhalo ${http}× za posledních ${popisOkna(oknoMinut)}`,
        podrobnosti: [(p.http ?? []).map((h) => `${h.pocet}× ${h.stav}`).join(", "), "Týká se cronu → edge funkce (automatizace, platby, webhooky, hlídač). Logy: Supabase → Edge Functions."],
      });
    }
  }

  // Sdílená SMS čísla: obsazenost od hranice upozornění (výchozí 80 %),
  // zadržené zprávy a kolize čekají na majitele aplikace (Owner → SMS).
  // Tlumení zařizuje alert_events stejně jako u ostatních podnětů.
  const { data: sms, error: smsErr } = await svc.rpc("sms_pool_podnety");
  if (smsErr) {
    console.error("[alerts-check] sms_pool_podnety:", smsErr.message);
  } else if (sms) {
    const p = sms as { kapacita: number; upozorneni_pct: number; plna: { twilio_number: string; obsazeno: number }[]; neprirazene: number; kolize: number };
    for (const c of p.plna ?? []) {
      podnety.push({
        druh: `sms_kapacita:${c.twilio_number}`,
        nadpis: `SMS číslo ${c.twilio_number} je obsazené z ${Math.round((c.obsazeno / p.kapacita) * 100)} % (${c.obsazeno} z ${p.kapacita} servisů)`,
        podrobnosti: ["Čísla se nekupují automaticky. Další číslo přidej ručně (docs/SMS_SDILENA_CISLA.md), nebo zvyš kapacitu v Owner → SMS."],
      });
    }
    if (p.neprirazene > 0 || p.kolize > 0) {
      podnety.push({
        druh: "sms_zadrzene",
        nadpis: `SMS čekají na rozhodnutí: ${p.neprirazene} zadržených zpráv, ${p.kolize} kolizí`,
        podrobnosti: ["Owner → SMS čísla jobi. Zprávy se nikomu nedoručily, dokud je nepřiřadíš."],
      });
    }
  }

  // Bezpečnostní poplachy: nárůst SMS/e-mailů, zastavení pojistkou, nové
  // API tokeny, nové role admin/owner, SMS bez stropu, ztichlý hlídač.
  const { data: bezpecnost, error: bezpecnostErr } = await svc.rpc("bezpecnost_podnety", { p_od: od });
  if (bezpecnostErr) {
    console.error("[alerts-check] bezpecnost_podnety:", bezpecnostErr.message);
  } else if (bezpecnost) {
    podnety.push(...podnetyBezpecnosti(bezpecnost as PodkladyBezpecnosti));
  }

  // Kredit Twilia: když dojde, SMS přestanou odcházet všem servisům naráz.
  // Údaje k Twiliu jsou jen tady v Supabase secrets, proto se to nehlídá
  // z GitHub workflow. Hranice TWILIO_KREDIT_MIN (výchozí 10, v měně účtu).
  const kredit = await kreditTwilia();
  if (kredit && kredit.zustatek < kredit.hranice) {
    podnety.push({
      druh: "twilio_kredit",
      nadpis: `Twilio: zbývá ${kredit.zustatek.toFixed(2)} ${kredit.mena} kreditu (hranice ${kredit.hranice})`,
      podrobnosti: ["Po vyčerpání přestanou odcházet SMS všem servisům. Dobít: console.twilio.com → Billing (nebo zapnout auto-recharge)."],
    });
  }

  return podnety;
}

/** Zůstatek účtu Twilio; null = Twilio není nastavené nebo neodpovědělo (jen do logu). */
async function kreditTwilia(): Promise<{ zustatek: number; mena: string; hranice: number } | null> {
  const sid = Deno.env.get("TWILIO_ACCOUNT_SID")?.trim();
  const token = Deno.env.get("TWILIO_AUTH_TOKEN")?.trim();
  if (!sid || !token) return null;
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Balance.json`, {
      headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) { console.error("[alerts-check] Twilio Balance HTTP", r.status); return null; }
    const j = await r.json() as { balance?: string; currency?: string };
    const zustatek = Number(j.balance);
    if (!Number.isFinite(zustatek)) return null;
    const hranice = Number(Deno.env.get("TWILIO_KREDIT_MIN") ?? "") || 10;
    return { zustatek, mena: j.currency ?? "", hranice };
  } catch (e) {
    console.error("[alerts-check] Twilio Balance:", e instanceof Error ? e.message : String(e));
    return null;
  }
}

function shrnout(radky: { code: string; message: string | null; app_version: string | null }[]): string[] {
  const podle = new Map<string, { n: number; ukazka: string; verze: string | null }>();
  for (const r of radky) {
    const z = podle.get(r.code) ?? { n: 0, ukazka: (r.message ?? "").slice(0, 160), verze: r.app_version };
    z.n += 1;
    podle.set(r.code, z);
  }
  return [...podle.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, 6)
    .map(([code, z]) => `${z.n}× ${code}${z.verze ? ` (verze ${z.verze})` : ""}${z.ukazka ? ` – ${z.ukazka}` : ""}`);
}

async function bylUzPoslan(svc: Klient, druh: string): Promise<boolean> {
  const od = new Date(Date.now() - TICHO_HODIN * 3600_000).toISOString();
  const { data } = await svc
    .from("alert_events")
    .select("id")
    .eq("kind", druh)
    .gte("sent_at", od)
    .limit(1);
  return (data ?? []).length > 0;
}

/** Komu psát: secret ALERT_EMAIL, jinak e-mail root ownera. */
async function adresat(svc: Klient): Promise<string | null> {
  const zSecrets = Deno.env.get("ALERT_EMAIL")?.trim();
  if (zSecrets) return zSecrets;
  const rootOwnerId = Deno.env.get("ROOT_OWNER_ID")?.trim();
  if (!rootOwnerId) return null;
  const { data } = await svc.auth.admin.getUserById(rootOwnerId);
  return data?.user?.email ?? null;
}

async function odeslat(svc: Klient, komu: string, podnety: Podnet[], uvod: string): Promise<{ ok: boolean; error?: string }> {
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key) return { ok: false, error: "Chybí RESEND_API_KEY." };
  const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";

  const nadpis = podnety.length === 1 ? podnety[0].nadpis : `${podnety.length} upozornění z jobi`;
  const telo = podnety
    .map((p) => `<h3 style="margin:20px 0 6px;font-size:15px">${esc(p.nadpis)}</h3><ul style="margin:0;padding-left:18px;color:#444">${p.podrobnosti.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`)
    .join("");
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;line-height:1.6;color:#111">
<p style="margin:0 0 4px"><strong>Hlídač provozu jobi</strong></p>
<p style="margin:0;color:#666">${esc(uvod)} Stejné upozornění se neopakuje dřív než za ${TICHO_HODIN} hodin.</p>
${telo}
<p style="margin:24px 0 0;color:#666;font-size:12px">Podrobnosti jsou v aplikaci v Nastavení → Owner → Chyby.</p>
</div>`;

  const res = await resendFetch({
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ from, to: [komu], subject: `Jobi: ${nadpis}`, html }),
  }, { svc, serviceId: null, druh: "poplach" });
  if (!res.ok) return { ok: false, error: `Resend ${res.status}: ${(await res.text()).slice(0, 300)}` };
  return { ok: true };
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] ?? c));
}
