import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tajnyKlic } from "../_shared/klice.ts";
import { otiskKlienta } from "../_shared/limity.ts";
import { dataDokladu, nastaveniServisu, pdfFaktury } from "../_shared/fakturaPdf.ts";
import { SLOUPCE_FAKTURY, type RadekFaktury } from "../_shared/fakturyApi.ts";
import { fakturaProZakaznika, TOKEN_ODKAZU } from "../_shared/fakturaOdkaz.ts";

/**
 * Faktura pro zákazníka přes odkaz z SMS (appjobi.com/z/f/#<token>), bez přihlášení.
 *
 *   POST { t }             → údaje faktury pro stránku
 *   POST { t, pdf: true }  → application/pdf
 *
 * Token chodí jen v těle: do adresy ani do logů se nedostane. Databáze zná jen
 * jeho otisk (migrace 20270309100000_faktura_odkaz.sql). Neznámý, prošlý
 * a zrušený odkaz, koncept i smazaná faktura vracejí stejné 404. Funkce nic
 * neposílá a na faktuře nic nemění.
 */

const LIMIT_NA_KLIENTA = 40;
const LIMIT_PDF_NA_KLIENTA = 10;
const LIMIT_PDF_SERVISU = { kanal: "faktura-odkaz-pdf", zaMinutu: 10, zaDen: 200 };
const MAX_TELO = 1000;

const hlavicky = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const json = (telo: unknown, status = 200) =>
  new Response(JSON.stringify(telo), { status, headers: { ...hlavicky, "Content-Type": "application/json; charset=utf-8" } });

const neplatny = () => json({ error: "Odkaz není platný." }, 404);
const VYPADEK = "Fakturu se teď nepodařilo načíst. Zkuste to prosím za chvíli.";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: hlavicky });
  if (req.method !== "POST") return json({ error: "Metoda není podporovaná." }, 405);
  try {
    const svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);
    const klient = await otiskKlienta(req);
    // Výpadek počítadla zákazníkovi fakturu nezavře (stejně jako portál).
    const pres = async (kanal: string, strop: number) => {
      const { data, error } = await svc.rpc("zapocitej_udalost", { p_kanal: kanal, p_klic: klient });
      if (error) console.error("[faktura-odkaz] počítadlo limitu:", error.message);
      return typeof data === "number" && data > strop;
    };
    if (await pres("faktura-odkaz", LIMIT_NA_KLIENTA)) return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);

    if (Number(req.headers.get("content-length") ?? 0) > MAX_TELO) return json({ error: "Neplatný požadavek." }, 400);
    const telo = await req.json().catch(() => null) as { t?: unknown; pdf?: unknown } | null;
    const token = typeof telo?.t === "string" ? telo.t.trim() : "";
    if (!TOKEN_ODKAZU.test(token)) return neplatny();

    const { data: odkaz, error: chybaOdkazu } = await svc.rpc("faktura_odkaz_otevri", { p_token: token }).maybeSingle();
    if (chybaOdkazu) throw new Error(chybaOdkazu.message);
    if (!odkaz) return neplatny();
    const { invoice_id, service_id } = odkaz as { invoice_id: string; service_id: string };

    const [{ data, error }, nast] = await Promise.all([
      svc.from("invoices").select(SLOUPCE_FAKTURY).eq("id", invoice_id).eq("service_id", service_id).is("deleted_at", null).neq("status", "draft").maybeSingle(),
      nastaveniServisu(svc, service_id),
    ]);
    if (error) throw new Error(error.message);
    if (!data) return neplatny();
    const f = data as unknown as RadekFaktury;
    const { data: doklad } = await dataDokladu(svc, service_id, f, nast);
    const faktura = fakturaProZakaznika(f, doklad);
    if (telo?.pdf !== true) return json({ faktura });

    if (!faktura.pdf) return json({ error: "Faktura je stornovaná, PDF už se nestahuje." }, 409);
    if (await pres("faktura-odkaz-klient-pdf", LIMIT_PDF_NA_KLIENTA)) return json({ error: "Příliš mnoho požadavků, zkuste to za chvíli." }, 429);
    const v = await pdfFaktury(svc, service_id, f, nast, LIMIT_PDF_SERVISU);
    if (!v.ok) return json({ error: "PDF se teď nepodařilo připravit. Zkuste to prosím za minutu." }, 503);
    return new Response(v.pdf, {
      headers: { ...hlavicky, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${faktura.pdf}"` },
    });
  } catch (e) {
    console.error("[faktura-odkaz]", e instanceof Error ? e.message : String(e));
    return json({ error: VYPADEK }, 503);
  }
});
