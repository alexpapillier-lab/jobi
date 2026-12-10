import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { zamceniServisu, statusZamceni, mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";

/**
 * Po změně veřejného ceníku nebo skladu.
 *
 *   POST { serviceId }        – z aplikace, s přihlášením (src/lib/webhookPing.ts)
 *
 * Statický web se sám nedozví, že servis zdražil. Když servis odebírá
 * událost `catalog.changed` (Nastavení → Jobi Web a API → Upozornění),
 * zařadí se do fronty webhooků (api_webhook_zarad_katalog) a odejde
 * podepsaná stejně jako ostatní události – s opakováním a v logu doručení.
 * Dřívější samostatná adresa services.public_webhook_url se už nepoužívá
 * (migrace 20270110100000).
 *
 * Zároveň se obnoví cache Workeru na api.appjobi.com: ceník i sklad se
 * tam drží pět minut a bez tohohle by skrytý model nebo nová cena po
 * uložení dál chodily ven staré. Obnovení běží vždy, i bez webhooku.
 *
 * Zadání: docs/ZADANI_API.md, kapitola 6.
 */

const VEREJNE_API = "https://api.appjobi.com/v1";

/**
 * Obnoví uloženou odpověď ve Workeru: GET s Cache-Control: no-cache Worker
 * nečte z paměti, dojde k původu a novou odpověď uloží místo staré. Nejlepší
 * snaha – 404 (modul vypnutý) i výpadek jsou v pořádku, uložení tím nepadá.
 */
async function obnovCacheVerejnehoApi(slug: string): Promise<Record<string, number>> {
  const vysledek: Record<string, number> = {};
  await Promise.all((["catalog", "inventory"] as const).map(async (endpoint) => {
    try {
      const r = await fetch(`${VEREJNE_API}/${endpoint}?service=${encodeURIComponent(slug)}`, {
        headers: { "Cache-Control": "no-cache", "User-Agent": "Jobi-Webhook/1" },
        signal: AbortSignal.timeout(8000),
      });
      // Tělo se nečte – stačí, že Worker odpověď uložil.
      await r.body?.cancel();
      vysledek[endpoint] = r.status;
    } catch {
      vysledek[endpoint] = 0;
    }
  }));
  return vysledek;
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Podporováno je jen POST" }, 405);

  const hlavicka = req.headers.get("Authorization") ?? req.headers.get("authorization");
  if (!hlavicka) return json({ error: "Chybí přihlášení" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const uzivatel = createClient(url, verejnyKlic()!, {
    global: { headers: { Authorization: hlavicka } },
  });
  const { data: kdo } = await uzivatel.auth.getUser();
  if (!kdo?.user) return json({ error: "Nepřihlášený" }, 401);
  if (mfaChybi(req, kdo?.user)) return odpovedMfa(cors);

  const telo = await req.json().catch(() => ({}));
  const serviceId = typeof telo?.serviceId === "string" ? telo.serviceId : "";
  if (!serviceId) return json({ error: "Chybí serviceId" }, 400);

  const svc = createClient(url, tajnyKlic()!);

  const { data: clenstvi } = await svc
    .from("service_memberships")
    .select("role")
    .eq("service_id", serviceId)
    .eq("user_id", kdo.user.id)
    .maybeSingle();
  if (!clenstvi) return json({ error: "Nejsi členem tohohle servisu" }, 403);
  // Veřejné API (Enterprise) jen s platným předplatným; pozastavený člen ne.
  const zamceni = await zamceniServisu(svc, serviceId, kdo.user.id);
  if (zamceni.zamceno) return json({ error: zamceni.duvod }, statusZamceni(zamceni));

  const { data: servis } = await svc
    .from("services")
    .select("public_slug")
    .eq("id", serviceId)
    .maybeSingle();

  // Cache se obnovuje před webhookem: cizí build si pak stáhne už nový ceník.
  const obnoveno = servis?.public_slug ? await obnovCacheVerejnehoApi(servis.public_slug) : null;

  const { data: zarazeno, error } = await svc.rpc("api_webhook_zarad_katalog", { p_service_id: serviceId });
  if (error) {
    console.error("[public-webhook-ping] fronta:", error.message);
    return json({ ok: false, error: "Upozornění se nepodařilo zařadit", refreshed: obnoveno }, 500);
  }
  if (zarazeno !== true) return json({ ok: true, queued: false, refreshed: obnoveno });

  // Odeslat hned, ne až při dalším průchodu pg_cron: stejná cesta jako
  // „kick“ po založení zakázky. Nejlepší snaha – co neodejde teď, pošle cron.
  try {
    await fetch(`${url}/functions/v1/api-webhooks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: hlavicka, apikey: verejnyKlic()! },
      body: JSON.stringify({ action: "kick", serviceId }),
      signal: AbortSignal.timeout(12_000),
    }).then((r) => r.body?.cancel());
  } catch {
    // cron to dožene
  }
  return json({ ok: true, queued: true, refreshed: obnoveno });
});
