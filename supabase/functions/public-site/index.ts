import { vsechnyRadky } from "../_shared/vsechnyRadky.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { otiskKlienta, vyhodnotLimit } from "../_shared/limity.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { nastaveniFormulare } from "../_shared/objednavky.ts";
import { nastaveniZConfigu } from "../_shared/rezervaceServis.ts";
import { sestavKatalog } from "../_shared/verejnyKatalog.ts";
import { adresaWebu, normalizujWeb, prekazkaAdresyWebu, profilWebu, smiWebVen } from "../_shared/webServisu/nastaveni.ts";
import { cspWebu, otiskSkriptu, sitemapWebu, strankyModelu, vykresliWeb } from "../_shared/webServisu/vykresli.ts";

/**
 * Web servisu – hotová stránka v HTML. Bez přihlášení.
 *
 *   GET https://<adresa servisu>.appjobi.com/        (přes Worker)
 *   (přímo: /functions/v1/public-site?service=<slug>)
 *
 * Podmínky, aby něco vrátil (jinak vždy stejné 404, ať se tudy nedá
 * zjišťovat, které adresy existují):
 *   - servis má adresu (public_slug), která není vyhrazená,
 *   - má platný nárok `web_stranky`,
 *   - web SÁM ZVEŘEJNIL: service_settings.config.web.zverejneno = true,
 *   - není zamčený (vypnutý servis, konec předplatného).
 *
 * Co jde ven, určují čisté funkce v _shared: profil (název, kontakty a
 * adresy poboček – nic dalšího z údajů firmy), ceník jako u public-catalog
 * a texty, které servis pro web napsal. Vše escapované, žádné vlastní HTML.
 *
 * Supabase přepisuje HTML z edge funkcí na text/plain. Stránku proto vydává
 * Worker (infra/cloudflare/jobi-api-worker.js): podle hlavičky X-Jobi-Html
 * vrátí typ text/html a přidá CSP z hlavičky X-Jobi-Csp.
 */

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };

const nenalezeno = () =>
  new Response("Web není k dispozici", {
    status: 404,
    headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=60" },
  });

/** Produkční projekt – jen pro něj existuje Worker api.appjobi.com. */
const PRODUKCE = "https://ijtvcgolsdsrquqbvjrz.supabase.co";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Podporováno je jen GET", { status: 405, headers: cors });

  const dotaz = new URL(req.url).searchParams;
  const slug = dotaz.get("service")?.trim().toLowerCase() ?? "";
  if (prekazkaAdresyWebu(slug)) return nenalezeno();
  // Cesta na webu servisu: úvod, sitemap, nebo stránka modelu. Nic jiného web nemá.
  const cesta = dotaz.get("path") || "/";
  const model = /^\/oprava\/([a-z0-9-]{1,80})$/.exec(cesta)?.[1] ?? null;
  if (cesta !== "/" && cesta !== "/sitemap.xml" && !model) return nenalezeno();

  const url = Deno.env.get("SUPABASE_URL")!;
  const svc = createClient(url, tajnyKlic()!);

  const docasne = () => new Response("Web se teď nepodařilo načíst", { status: 503, headers: { ...cors, "Retry-After": "30" } });
  const { data: servis, error: chybaServisu } = await svc
    .from("services")
    .select("id, name, active, vat_payer, default_vat_rate, prices_include_vat")
    .eq("public_slug", slug)
    .maybeSingle();
  if (chybaServisu) return docasne();
  // Servis vypnutý majitelem aplikace web nemá (funkce jede pod service_role, hradba databáze se jí netýká).
  if (!servis || servis.active === false) return nenalezeno();

  const { data: narok, error: chybaNaroku } = await svc.rpc("has_entitlement", { p_service_id: servis.id, p_module: "web_stranky" });
  if (chybaNaroku) return docasne();
  if (narok !== true) return nenalezeno();

  const { data: nast, error: chybaNast } = await svc.from("service_settings").select("config").eq("service_id", servis.id).maybeSingle();
  if (chybaNast) return docasne();
  const config = (nast?.config && typeof nast.config === "object" ? nast.config : {}) as Record<string, unknown>;
  const web = normalizujWeb(config.web);
  if (!web.zverejneno) return nenalezeno();
  const zamceni = await zamceniServisu(svc, servis.id, undefined, { bezLimitu: true });
  if (zamceni.zamceno && zamceni.chyba) return docasne();
  const zamceno = zamceni.zamceno;
  // Brána: pod tímhle řádkem se teprve čtou pobočky a ceník. Podmínky výš jsou
  // jen zkratky; rozhoduje tahle jedna funkce (testy v src/lib/webServisu.test.ts).
  if (!smiWebVen({ slug, servisExistuje: true, narok, web: config.web, zamceno })) return nenalezeno();

  // Limit až tady – neexistující adresa nesmí jít použít k vyčerpání cizího limitu.
  const { data: pocty } = await svc.rpc("api_zapocitej_cteni", {
    p_service_id: servis.id,
    p_klic: await otiskKlienta(req),
    p_endpoint: "site",
  });
  const radek = Array.isArray(pocty) ? pocty[0] : pocty;
  const limit = vyhodnotLimit(Number(radek?.za_servis ?? 0), Number(radek?.za_klic ?? 0));
  if (limit.prekroceno) return new Response(limit.duvod, { status: 429, headers: { ...cors, "Retry-After": "60" } });

  const [pobocky, znacky, kategorie, modely, opravy, formular] = await Promise.all([
    svc.from("branches").select("name, address_street, address_city, address_zip, phone, email, opening_hours, is_default")
      .eq("service_id", servis.id).order("is_default", { ascending: false }).order("order_index").order("id"),
    svc.from("device_brands").select("id, name").eq("service_id", servis.id).eq("public_visible", true).order("name").order("id"),
    svc.from("device_categories").select("id, brand_id, name").eq("service_id", servis.id).eq("public_visible", true).order("order_index").order("id"),
    vsechnyRadky((od, po) => svc.from("device_models").select("id, category_id, name").eq("service_id", servis.id).eq("public_visible", true).order("order_index").order("id").range(od, po)),
    // náklady oprav se nevybírají záměrně
    vsechnyRadky((od, po) => svc.from("repairs").select("id, name, price, estimated_time, details, model_ids, public_hidden_model_ids, model_order").eq("service_id", servis.id).eq("public_visible", true).order("order_index").order("id").range(od, po)),
    svc.rpc("has_entitlement", { p_service_id: servis.id, p_module: "web_formulare" }),
  ]);

  // Selhaný dotaz by vydal prázdný, ale „úspěšný“ web. Radši chyba.
  const selhalo = [pobocky, znacky, kategorie, modely, opravy].find((r) => r.error);
  if (selhalo) {
    console.error("[public-site] dotaz selhal:", selhalo.error?.message);
    return new Response("Web se teď nepodařilo načíst", { status: 503, headers: { ...cors, "Retry-After": "30" } });
  }

  // Formulář objednávky jen tomu, kdo ho má zapnutý (stejná podmínka jako public-order-form).
  const maFormular = formular.data === true &&
    nastaveniFormulare((config.objednavky as Record<string, unknown> | undefined)?.formular).zapnuto;

  // Online rezervace má každý tarif; stačí, že je servis má zapnuté (stejná podmínka jako public-booking).
  const maRezervace = nastaveniZConfigu(config.rezervace).zapnuto;
  // Skript rezervací jde na produkci přes api.appjobi.com (cache na hraně), jinde přímo.
  const skriptRezervaci = url.startsWith(PRODUKCE)
    ? `https://api.appjobi.com/v1/booking.js?service=${encodeURIComponent(slug)}`
    : `${url}/functions/v1/public-booking/embed.js?service=${encodeURIComponent(slug)}`;

  const katalog = sestavKatalog(servis, znacky.data ?? [], kategorie.data ?? [], modely.data ?? [], opravy.data ?? []);
  if (cesta === "/sitemap.xml") {
    return new Response(sitemapWebu(adresaWebu(slug), web, katalog), {
      headers: { ...cors, "Content-Type": "application/xml; charset=utf-8", "X-Jobi-Xml": "1", "Cache-Control": "public, max-age=300" },
    });
  }
  // Stránky modelů jsou jen u webu, který ceník ukazuje.
  const stranka = model && web.sekce.cenik ? strankyModelu(katalog).find((s) => s.adresa === model) ?? null : null;
  if (model && !stranka) return nenalezeno();

  const html = vykresliWeb({
    profil: profilWebu(servis.name, config, pobocky.data ?? []),
    web,
    katalog,
    stranka,
    adresa: adresaWebu(slug),
    objednavkaSkript: maFormular ? `${url}/functions/v1/public-order-form/embed.js?service=${encodeURIComponent(slug)}` : null,
    rezervaceSkript: maRezervace ? skriptRezervaci : null,
    fonty: "/_jobi/fonts/",
  });

  return new Response(html, {
    headers: {
      ...cors,
      "Content-Type": "text/html; charset=utf-8",
      "X-Jobi-Html": "1",
      "X-Jobi-Csp": cspWebu(await otiskSkriptu(), new URL(url).origin, maRezervace),
      "Cache-Control": "public, max-age=300",
    },
  });
});
