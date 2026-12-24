/**
 * EET 2.0 – odesílání tržeb a správa certifikátů (zákon č. 180/2026 Sb.).
 *
 * Akce (přihlášený uživatel, token v Authorization):
 *   { action: "odeslat", trzbaId }      → hned po platbě: odešle tu tržbu (člen, který ji vidí)
 *   { action: "odeslat", serviceId }    → „Odeslat čekající“: až 20 tržeb servisu
 *   { action: "certifikat", nastaveniId, p12, heslo, prepsatEic? } → nahraje / vymění certifikát (majitel, správce);
 *       EIČ se doplní z certifikátu, když ještě není vyplněné a certifikát odpovídá IČO firmy (CZ + IČO).
 *       Neodpovídá-li (jiné číslo, fyzická osoba) → 409 { kod: "eic_potvrdit" }; jiné než vyplněné EIČ →
 *       409 { kod: "eic_nesedi" }. S prepsatEic: true (výslovné potvrzení) se EIČ vezme z certifikátu.
 *   { action: "certifikat_smazat", nastaveniId }      → smaže certifikát (majitel, správce)
 * Z cronu (eet_tick, tajemství z Vaultu):
 *   { secret, action: "fronta" }        → doposílá čekající tržby všech servisů
 *
 * Bezpečnost:
 *  - Certifikát se ukládá jen zašifrovaný (_shared/eetSifra.ts, tajemství
 *    EET_SIFROVACI_KLIC); heslo k .p12 se neukládá; nic z toho se neloguje.
 *  - Ostrá EET jen s tajemstvím EET_PRODUKCE=povolena. Bez něj tržby
 *    v produkčním režimu čekají s chybou „není zapnuté“ (nic neodejde).
 *  - Tržby bere atomicky eet_vezmi_k_odeslani (zámek s identitou), po jedné
 *    a jen v časovém rozpočtu, aby zámek (60 s) nevypršel uprostřed dávky.
 *    Těsně před odesláním eet_odesilam ověří zámek a Data a zapíše, že zpráva
 *    mohla odejít – souběh aplikace a cronu tutéž tržbu nepošle dvakrát
 *    a opakované zaslání nese vždy stejná Data (EET ho podle nich spáruje).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verejnyKlic, tajnyKlic } from "../_shared/klice.ts";
import { mfaChybi, odpovedMfa } from "../_shared/pristup.ts";
import { hlavniKlic, rozsifruj, zasifruj } from "../_shared/eetSifra.ts";
import { eicPoNahrani, odesliTrzbu, type TrzbaKOdeslani, type VysledekTrzby } from "../_shared/eetOdeslani.ts";
import { eicProZobrazeni, RE_EIC } from "../_shared/eet.ts";
import { ChybaCertifikatu, rozbalP12 } from "./p12.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

type Svc = SupabaseClient<any, any, any>;
const MAX_P12_BAJTU = 20_000;
/** Po této době běh nebere další tržby (zámek 60 s, odeslání max. 5 s). */
const ROZPOCET_MS = 40_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Chyba extends Error {
  constructor(message: string, public status = 400, public kod: string | null = null) {
    super(message);
  }
}

async function overitTajemstvi(svc: Svc, secret: string): Promise<boolean> {
  const { data } = await svc.rpc("eet_cron_secret");
  const ocekavane = typeof data === "string" ? data : "";
  if (!ocekavane || secret.length !== ocekavane.length) return false;
  let rozdil = 0;
  for (let i = 0; i < secret.length; i++) rozdil |= secret.charCodeAt(i) ^ ocekavane.charCodeAt(i);
  return rozdil === 0;
}

// ── Odesílání ───────────────────────────────────────────────────────────────
async function zpracuj(svc: Svc, args: { max: number; trzbaId?: string; serviceId?: string }) {
  const produkcePovolena = Deno.env.get("EET_PRODUKCE") === "povolena";
  let hlavni: Uint8Array | null = null;
  const certy = new Map<string, Awaited<ReturnType<typeof nactiCert>>>();

  async function nactiCert(nastaveniId: string) {
    const [{ data: c, error: e1 }, { data: n, error: e2 }] = await Promise.all([
      svc.from("eet_certifikaty").select("sifra").eq("nastaveni_id", nastaveniId).maybeSingle(),
      svc.from("eet_nastaveni").select("cert_cn, cert_platny_do").eq("id", nastaveniId).maybeSingle(),
    ]);
    // Výpadek databáze ≠ „chybí certifikát“: vyhodit, ať se tržba zkusí znovu sama.
    if (e1 || e2) throw new Error("Certifikát EET se nepodařilo načíst – zkusí se znovu.");
    if (!c?.sifra) return null;
    hlavni ??= hlavniKlic(Deno.env.get("EET_SIFROVACI_KLIC"));
    return {
      tajemstvi: await rozsifruj(hlavni, nastaveniId, c.sifra),
      cn: n?.cert_cn ?? null,
      platnyDo: n?.cert_platny_do ? new Date(n.cert_platny_do) : null,
    };
  }

  const vysledky: Array<Record<string, unknown>> = [];
  const zacatek = Date.now();
  for (let i = 0; i < args.max; i++) {
    if (i > 0 && Date.now() - zacatek > ROZPOCET_MS) break;
    // Po jedné: zámek se bere až těsně před zpracováním, takže nevyprší ve frontě dávky.
    const [t] = await vezmi(svc, { limit: 1, trzbaId: args.trzbaId, serviceId: args.serviceId });
    if (!t) break;
    let v: VysledekTrzby;
    try {
      v = await odesliTrzbu(t, {
        produkcePovolena,
        nactiCertifikat: async (id) => {
          if (!certy.has(id)) certy.set(id, await nactiCert(id));
          return certy.get(id) ?? null;
        },
        predOdeslanim: async (x, d) => {
          const { data, error } = await svc.rpc("eet_odesilam", {
            p_trzba_id: x.id, p_zamek_id: x.zamek_id ?? null, p_prostredi: x.prostredi, p_eic: d.eicPopl,
            p_id_jednotky: d.idJednotky, p_id_pokl: d.idPokl, p_porad_cis: d.poradCis, p_dat_trzby: d.datTrzby,
            p_celk_trzba: Number(x.celk_trzba),
          });
          if (error) throw new Error("eet_odesilam");
          return data === true;
        },
      });
    } catch (e) {
      // odesliTrzbu nevyhazuje; tohle je pojistka, ať tržba nezůstane zamčená.
      console.error("[eet] neočekávaná chyba u tržby", t.id, e instanceof Error ? e.name : "");
      v = { uuidZpravy: crypto.randomUUID(), prvniZaslani: !t.prvni_odeslano_at, vysledek: "odlozeno", kod: null, text: "Neočekávaná chyba při odesílání – zkusí se znovu.", pok: null, test: null, varovani: null, http: null, transakce: null, ms: null };
    }
    if (v.vysledek === "preskoceno") {
      vysledky.push({ id: t.id, stav: null, pok: null, chyba: null });
      continue;
    }
    const { data: ulozeno, error } = await svc.rpc("eet_zapis_vysledek", {
      p_trzba_id: t.id,
      p_uuid_zpravy: v.uuidZpravy,
      p_prvni_zaslani: v.prvniZaslani,
      p_vysledek: v.vysledek,
      p_kod: v.kod,
      p_text: v.text,
      p_pok: v.pok,
      p_test: v.test,
      p_varovani: v.varovani,
      p_http: v.http,
      p_transakce: v.transakce,
      p_ms: v.ms,
      p_zamek_id: t.zamek_id ?? null,
    });
    if (error) console.error("[eet] zápis výsledku selhal", t.id, error.code);
    const u = (ulozeno ?? {}) as Record<string, unknown>;
    vysledky.push({ id: t.id, stav: u.stav ?? null, pok: u.pok ?? null, chyba: u.chyba_text ?? null });
  }
  return vysledky;
}

async function vezmi(svc: Svc, args: { limit: number; trzbaId?: string; serviceId?: string }) {
  const { data, error } = await svc.rpc("eet_vezmi_k_odeslani", {
    p_limit: args.limit,
    p_trzba_id: args.trzbaId ?? null,
    p_service_id: args.serviceId ?? null,
  });
  if (error) throw new Chyba("Frontu EET se nepodařilo načíst.", 500);
  return (data ?? []) as TrzbaKOdeslani[];
}

// ── Certifikát ──────────────────────────────────────────────────────────────
async function nahratCertifikat(svc: Svc, user: Svc, uid: string, body: Record<string, unknown>) {
  const nastaveniId = String(body.nastaveniId ?? "");
  if (!UUID.test(nastaveniId)) throw new Chyba("Chybí nastavení EET.");
  const { data: serviceId } = await user.rpc("eet_smim_spravovat", { p_nastaveni_id: nastaveniId });
  if (!serviceId) throw new Chyba("Certifikát EET nahrává majitel nebo správce servisu.", 403);

  const p12 = typeof body.p12 === "string" ? body.p12.replace(/^data:[^,]*,/, "").trim() : "";
  const heslo = typeof body.heslo === "string" ? body.heslo : "";
  if (!p12) throw new Chyba("Vyberte soubor certifikátu (.p12).");
  if (p12.length > (MAX_P12_BAJTU * 4) / 3 + 4) throw new Chyba("Soubor je na pokladní certifikát příliš velký.");

  const { data: n } = await svc.from("eet_nastaveni").select("id, eic, prostredi, service_id, firma_id, branch_id").eq("id", nastaveniId).maybeSingle();
  if (!n) throw new Chyba("Nastavení EET nenalezeno.", 404);
  // IČO poplatníka – křížová kontrola certifikátu, když EIČ ještě není vyplněné.
  let icoFirmy = "";
  if (!n.eic) {
    if (n.firma_id) {
      const { data: f } = await svc.from("firmy").select("ico").eq("id", n.firma_id).maybeSingle();
      icoFirmy = String(f?.ico ?? "");
    } else if (n.branch_id) {
      const { data: b } = await svc.from("branches").select("ico").eq("id", n.branch_id).maybeSingle();
      icoFirmy = String(b?.ico ?? "");
    } else {
      const { data: ss } = await svc.from("service_settings").select("config").eq("service_id", n.service_id).maybeSingle();
      icoFirmy = String((ss?.config as { companyData?: { ico?: unknown } } | null)?.companyData?.ico ?? "");
    }
    icoFirmy = icoFirmy.replace(/\D/g, "");
  }

  let r;
  try {
    r = rozbalP12(p12, heslo);
  } catch (e) {
    if (e instanceof ChybaCertifikatu) throw new Chyba(e.message);
    throw new Chyba("Certifikát nejde přečíst.");
  }
  // CN mimo tvar EIČ se neopisuje do hlášky (může nést jméno nebo jiný osobní údaj).
  if (!RE_EIC.test(r.cn)) throw new Chyba("Certifikát nepatří poplatníkovi EET – nahrajte pokladní certifikát z DIS+.");
  // Na Playgroundu jde i veřejný testovací certifikát (zkušební provoz); v produkci jen certifikát firmy.
  // EIČ se nezadává předem: prázdné se doplní z certifikátu, jiné se přepíše jen na výslovné přání.
  // Bez vyplněného EIČ se certifikát přijme rovnou jen tehdy, když odpovídá IČO firmy (CZ + IČO);
  // jinak až po výslovném potvrzení – ať se omylem neuloží certifikát jiného poplatníka.
  const rozhodnuti = eicPoNahrani(r.cn, n.eic, n.prostredi === "produkce" ? "produkce" : "playground", { potvrzeno: body.prepsatEic === true, icoFirmy });
  if (!rozhodnuti.ok) {
    if (rozhodnuti.duvod === "nesedi") {
      throw new Chyba(`Certifikát je vydaný pro EIČ ${eicProZobrazeni(r.cn)}, v nastavení je ${eicProZobrazeni(n.eic)}.`, 409, "eic_nesedi");
    }
    // Delší EIČ = fyzická osoba (CZ + rodné číslo): ukazuje se jen konec, k potvrzení to stačí.
    throw new Chyba(
      r.cn.length > 10
        ? `Certifikát je vystaven na EIČ ${eicProZobrazeni(r.cn)}. Potvrďte, že patří této firmě.`
        : `Certifikát je vystaven na jiné číslo (${r.cn}) než IČO firmy (${icoFirmy || "není vyplněné"}).`,
      409, "eic_potvrdit");
  }
  if (r.platnyDo.getTime() < Date.now()) throw new Chyba(`Certifikát vypršel ${r.platnyDo.toISOString().slice(0, 10)}.`);

  const sifra = await zasifruj(hlavniKlic(Deno.env.get("EET_SIFROVACI_KLIC")), nastaveniId, { klic: r.klicPkcs8B64, cert: r.certDerB64 });
  const { error } = await svc.rpc("eet_uloz_certifikat", {
    p_nastaveni_id: nastaveniId,
    p_sifra: sifra,
    p_cn: r.cn,
    p_platny_od: r.platnyOd.toISOString(),
    p_platny_do: r.platnyDo.toISOString(),
    p_otisk: r.otisk,
    p_user_id: uid,
    ...(rozhodnuti.eic ? { p_eic: rozhodnuti.eic } : {}),
  });
  if (error) throw new Chyba("Certifikát se nepodařilo uložit.", 500);
  return json({ ok: true, cn: r.cn, platnyOd: r.platnyOd, platnyDo: r.platnyDo, otisk: r.otisk, eicDoplneno: !!rozhodnuti.eic });
}

async function smazatCertifikat(svc: Svc, user: Svc, uid: string, body: Record<string, unknown>) {
  const nastaveniId = String(body.nastaveniId ?? "");
  if (!UUID.test(nastaveniId)) throw new Chyba("Chybí nastavení EET.");
  const { data: serviceId } = await user.rpc("eet_smim_spravovat", { p_nastaveni_id: nastaveniId });
  if (!serviceId) throw new Chyba("Certifikát EET maže majitel nebo správce servisu.", 403);
  const { error } = await svc.rpc("eet_uloz_certifikat", {
    p_nastaveni_id: nastaveniId, p_sifra: null, p_cn: null, p_platny_od: null, p_platny_do: null, p_otisk: null, p_user_id: uid,
  });
  if (error) throw new Chyba("Certifikát se nepodařilo smazat.", 500);
  return json({ ok: true });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const svc: Svc = createClient(supabaseUrl, tajnyKlic()!);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (typeof body.secret === "string" && body.secret) {
      if (!(await overitTajemstvi(svc, body.secret))) return json({ error: "Unauthorized" }, 401);
      if (body.action !== "fronta") return json({ error: "Neznámá akce" }, 400);
      const vysledky = await zpracuj(svc, { max: 50 });
      return json({ ok: true, zpracovano: vysledky.length });
    }

    const authHeader = req.headers.get("Authorization") ?? req.headers.get("authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const user: Svc = createClient(supabaseUrl, verejnyKlic()!, { global: { headers: { Authorization: authHeader } } });
    const { data: u } = await user.auth.getUser();
    if (!u?.user?.id) return json({ error: "Unauthorized" }, 401);
    if (mfaChybi(req, u.user)) return odpovedMfa(corsHeaders);
    const uid = u.user.id;

    switch (body.action) {
      case "odeslat": {
        const trzbaId = typeof body.trzbaId === "string" ? body.trzbaId : "";
        const serviceId = typeof body.serviceId === "string" ? body.serviceId : "";
        if (trzbaId) {
          if (!UUID.test(trzbaId)) throw new Chyba("Neplatná tržba.");
          // Vidí ji (RLS: člen servisu s přístupem k pokladně) = smí ji popohnat.
          const { data: t } = await user.from("eet_trzby").select("id").eq("id", trzbaId).maybeSingle();
          if (!t) throw new Chyba("Tržba nenalezena.", 404);
          const vysledky = (await zpracuj(svc, { max: 1, trzbaId })).filter((v) => v.stav !== null);
          if (!vysledky.length) {
            // Právě ji posílá někdo jiný (cron) nebo je hotová – vrátí se aktuální stav.
            const { data: s } = await user.from("eet_trzby").select("id, stav, pok, chyba_text").eq("id", trzbaId).maybeSingle();
            return json({ ok: true, trzby: s ? [{ id: s.id, stav: s.stav, pok: s.pok, chyba: s.chyba_text }] : [] });
          }
          return json({ ok: true, trzby: vysledky });
        }
        if (serviceId) {
          if (!UUID.test(serviceId)) throw new Chyba("Neplatný servis.");
          const { data: n } = await user.from("eet_nastaveni").select("id").eq("service_id", serviceId).limit(1);
          if (!n?.length) throw new Chyba("Servis nenalezen.", 404);
          return json({ ok: true, trzby: await zpracuj(svc, { max: 20, serviceId }) });
        }
        throw new Chyba("Chybí tržba nebo servis.");
      }
      case "stav": {
        // Jen ano/ne pro člena servisu, který vidí nastavení EET (RLS). Hodnota tajemství se nevrací.
        const serviceId = typeof body.serviceId === "string" ? body.serviceId : "";
        if (!UUID.test(serviceId)) throw new Chyba("Neplatný servis.");
        const { data: n } = await user.from("eet_nastaveni").select("id").eq("service_id", serviceId).limit(1);
        if (!n?.length) throw new Chyba("Servis nenalezen.", 404);
        return json({ ok: true, ostreOdesilaniPovoleno: Deno.env.get("EET_PRODUKCE") === "povolena" });
      }
      case "certifikat": return await nahratCertifikat(svc, user, uid, body);
      case "certifikat_smazat": return await smazatCertifikat(svc, user, uid, body);
      default: return json({ error: "Neznámá akce" }, 400);
    }
  } catch (e) {
    if (e instanceof Chyba) return json(e.kod ? { error: e.message, kod: e.kod } : { error: e.message }, e.status);
    // Bez detailu: chyba může nést část vstupu (soubor certifikátu, heslo).
    console.error("[eet]", e instanceof Error ? e.name : "chyba");
    return json({ error: "Interní chyba EET." }, 500);
  }
});
