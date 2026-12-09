/**
 * Agent nápovědy v aplikaci.
 *
 * Odpovídá česky na dotazy „jak se v jobi dělá X“ jen z ověřené veřejné
 * nápovědy a z katalogu průvodců. Obojí posílá klient: úseky článků, které
 * k dotazu našel v indexu appjobi.com/napoveda (`zdroje`, citují se [n]),
 * a průvodce, které má uživatel podle role a modulů k dispozici.
 * Pravidla a ověření zdrojů jsou v _shared/napovedaZnalosti.ts (E6).
 * Text dotazu se před odesláním modelu zbaví osobních údajů a neukládá se.
 * Zná kontext: stránku, podsekci nastavení, roli, zapnuté moduly a hrubá
 * nastavení servisu. Nikdy nedostane data zákazníků ani zakázek.
 *
 * Umí tři akce, které klient hned provede: spustit průvodce, otevřít
 * podsekci nastavení, otevřít stránku. Každý dotaz se zapíše do
 * napoveda_dotazy (denní strop, přehled pro majitele aplikace).
 *
 * Klíč: secret ANTHROPIC_API_KEY (supabase secrets set). Bez něj vrací
 * 503 { error: "nenastaveno" } a aplikace agenta neukáže.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk";
import { citovaneZdroje, DOTAZ_NEUKLADAN, ocistiOsobniUdaje, pripravZdroje, PRAVIDLA_ZNALOSTI, zdrojeText } from "../_shared/napovedaZnalosti.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MODEL = "claude-opus-5";
const STROP_UZIVATEL_DEN = 60;
const STROP_SERVIS_DEN = 400;
const MAX_HISTORIE = 8;
// Stropy velikosti vstupu od klienta (znaky). Katalog všech průvodců má dnes
// do 35 tisíc znaků (src/lib/pruvodci.ts), takže je v nich rezerva.
const MAX_ZPRAVA_ZNAKU = 3000;
const MAX_PRUVODCU = 200;
const MAX_KATALOG_ZNAKU = 100000;
const MAX_KONTEXT_ZNAKU = 4000;

type Krok = { title: string; description: string };
type PruvodceVstup = { id: string; nazev: string; popis: string; page: string; settingsSubsection?: string; kroky: Krok[] };
type Kontext = {
  page?: string;
  subsection?: string | null;
  role?: string;
  web?: boolean;
  moduly?: string[];
  stranky?: string[];
  nastaveni?: Record<string, unknown>;
  nazevServisu?: string;
};
type Zprava = { role: "user" | "assistant"; content: string };

function katalogText(pruvodci: PruvodceVstup[]): string {
  return pruvodci
    .map((p) => {
      const kroky = p.kroky.map((k) => `  - ${k.title}: ${k.description}`).join("\n");
      const kde = p.settingsSubsection ? `Nastavení (podsekce ${p.settingsSubsection})` : `stránka ${p.page}`;
      return `• [${p.id}] ${p.nazev} – ${p.popis} (${kde})\n${kroky}`;
    })
    .join("\n");
}

function kontextText(k: Kontext): string {
  const n = k.nastaveni ?? {};
  const radky = [
    `Stránka: ${k.page ?? "?"}${k.subsection ? ` · podsekce nastavení: ${k.subsection}` : ""}`,
    `Role uživatele: ${k.role ?? "člen"}`,
    `Verze: ${k.web ? "web (prohlížeč)" : "desktop"}`,
    `Stránky v navigaci: ${(k.stranky ?? []).join(", ") || "—"}`,
    `Zapnuté moduly: ${(k.moduly ?? []).join(", ") || "žádné"}`,
    `Nastavení servisu: ${Object.entries(n).map(([kl, v]) => `${kl}=${String(v)}`).join(", ") || "—"}`,
  ];
  return radky.join("\n");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const svc = createClient(supabaseUrl, tajnyKlic()!);
  try {
    const apiKey = Deno.env.get("ANTHROPIC_API_KEY")?.trim();
    if (!apiKey) return json({ error: "nenastaveno", detail: "Agent nápovědy není zapnutý (chybí ANTHROPIC_API_KEY)." }, 503);

    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const userClient = createClient(supabaseUrl, verejnyKlic()!, { global: { headers: { Authorization: authHeader } } });
    const { data: userData } = await userClient.auth.getUser();
    const user = userData?.user;
    if (!user) return json({ error: "Unauthorized" }, 401);
    if (mfaChybi(req, user)) return odpovedMfa(corsHeaders);

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const serviceId = typeof body.service_id === "string" ? body.service_id : "";
    const otazka = typeof body.otazka === "string" ? ocistiOsobniUdaje(body.otazka.trim().slice(0, 1500)) : "";
    if (!serviceId || !otazka) return json({ error: "Chybí service_id nebo otazka." }, 400);
    const { data: clen } = await svc.from("service_memberships").select("role").eq("service_id", serviceId).eq("user_id", user.id).maybeSingle();
    if (!clen) return json({ error: "Nejste členem tohoto servisu." }, 403);

    // Denní strop – ať jeden účet nebo servis nespálí rozpočet.
    const odPulnoci = new Date();
    odPulnoci.setUTCHours(0, 0, 0, 0);
    const [{ count: dnesUzivatel }, { count: dnesServis }] = await Promise.all([
      svc.from("napoveda_dotazy").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", odPulnoci.toISOString()),
      svc.from("napoveda_dotazy").select("id", { count: "exact", head: true }).eq("service_id", serviceId).gte("created_at", odPulnoci.toISOString()),
    ]);
    if ((dnesUzivatel ?? 0) >= STROP_UZIVATEL_DEN || (dnesServis ?? 0) >= STROP_SERVIS_DEN) {
      return json({ error: "limit", detail: "Denní limit dotazů je vyčerpaný. Zkuste to zítra, nebo napište na info@appjobi.com." }, 429);
    }

    // Katalog, kontext i historie posílá klient – bez stropu by šel jedním
    // dotazem poslat do placeného modelu libovolně velký prompt (audit
    // oprávnění, 4. kolo). Denní strop počítá dotazy, ne jejich velikost.
    const kontext = (body.kontext && typeof body.kontext === "object" ? body.kontext : {}) as Kontext;
    if (kontextText(kontext).length > MAX_KONTEXT_ZNAKU) return json({ error: "Příliš velký kontext dotazu." }, 400);
    const pruvodci = (Array.isArray(body.pruvodci) ? body.pruvodci : [])
      .filter((p: PruvodceVstup) => p && typeof p === "object" && Array.isArray(p.kroky))
      .slice(0, MAX_PRUVODCU) as PruvodceVstup[];
    if (katalogText(pruvodci).length > MAX_KATALOG_ZNAKU) return json({ error: "Příliš velký katalog průvodců." }, 400);
    const historie = (Array.isArray(body.historie) ? body.historie : [])
      .filter((z: Zprava) => (z.role === "user" || z.role === "assistant") && typeof z.content === "string" && z.content.trim())
      .slice(-MAX_HISTORIE)
      .map((z: Zprava) => ({ role: z.role, content: ocistiOsobniUdaje(z.content.slice(0, MAX_ZPRAVA_ZNAKU)) })) as Zprava[];
    const zdroje = pripravZdroje(body.zdroje);

    const client = new Anthropic({ apiKey });
    const tools: Anthropic.Tool[] = [
      {
        name: "spustit_pruvodce",
        description: "Spustí v aplikaci průvodce z katalogu (id z katalogu). Použij, když uživatel chce vidět, jak se něco dělá, nebo když k jeho dotazu existuje průvodce.",
        input_schema: { type: "object", properties: { id: { type: "string", description: "id průvodce z katalogu" } }, required: ["id"], additionalProperties: false },
        strict: true,
      },
      {
        name: "otevrit_nastaveni",
        description: "Otevře podsekci Nastavení (klíč podsekce z katalogu, např. orders_statuses, service_team, communication_automations).",
        input_schema: { type: "object", properties: { subsection: { type: "string" } }, required: ["subsection"], additionalProperties: false },
        strict: true,
      },
      {
        name: "otevrit_stranku",
        description: "Přepne aplikaci na stránku: orders, calendar, customers, inventory, devices, statistics, invoices, sms, zasilky, odmeny, settings.",
        input_schema: { type: "object", properties: { page: { type: "string" } }, required: ["page"], additionalProperties: false },
        strict: true,
      },
    ];

    const messages: Anthropic.MessageParam[] = [
      ...historie.map((z) => ({ role: z.role, content: z.content }) as Anthropic.MessageParam),
      { role: "user", content: `Kontext uživatele:\n${kontextText(kontext)}\n\nZdroje z nápovědy:\n${zdrojeText(zdroje)}\n\nDotaz: ${otazka}` },
    ];

    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1500,
      output_config: { effort: "low" },
      system: [
        { type: "text", text: PRAVIDLA_ZNALOSTI },
        // Katalog je stejný pro všechny dotazy téhož uživatele – od tohoto bloku se dá cachovat.
        { type: "text", text: `Katalog průvodců dostupných tomuto uživateli:\n${katalogText(pruvodci)}`, cache_control: { type: "ephemeral" } },
      ],
      tools,
      messages,
    });

    if (response.stop_reason === "refusal") {
      return json({ odpoved: "Na tohle nemůžu odpovědět. Napište prosím na info@appjobi.com.", akce: [] });
    }
    const texty: string[] = [];
    const akce: Array<{ typ: string; [k: string]: unknown }> = [];
    for (const block of response.content) {
      if (block.type === "text") texty.push(block.text);
      else if (block.type === "tool_use") akce.push({ typ: block.name, ...(block.input as Record<string, unknown>) });
    }
    let odpoved = texty.join("\n").trim();
    if (!odpoved && akce.length > 0) odpoved = akce[0].typ === "spustit_pruvodce" ? "Spouštím průvodce." : "Otevírám.";
    if (!odpoved) odpoved = "Na tohle nemám v nápovědě odpověď. Zkuste to napsat jinak, nebo použijte Nahlásit chybu v Nastavení → Nápověda a podpora.";

    await svc.from("napoveda_dotazy").insert({
      service_id: serviceId,
      user_id: user.id,
      stranka: kontext.page ?? null,
      podsekce: kontext.subsection ?? null,
      // Text dotazu ani odpovědi se neukládá (mohl by nést osobní údaje);
      // řádek slouží jen pro denní strop a počty.
      dotaz: DOTAZ_NEUKLADAN,
      odpoved: null,
      akce: akce.length > 0 ? akce : null,
      model: response.model,
      tokens_in: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0),
      tokens_out: response.usage.output_tokens,
    });

    return json({ odpoved, akce, zdroje: citovaneZdroje(odpoved, zdroje), model: response.model });
  } catch (e) {
    console.error("[napoveda-agent]", e);
    // Uživateli srozumitelná hláška; surové JSON z API do panelu nepatří.
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "klic", detail: "Klíč k agentu nápovědy je neplatný – majitel aplikace ho musí nastavit znovu." }, 503);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "limit", detail: "Agent je právě přetížený, zkuste to za chvíli." }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: "api", detail: `Agent neodpověděl (${e.status}). Zkuste to znovu.` }, 502);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
