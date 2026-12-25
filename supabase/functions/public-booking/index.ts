import { cenaSDphServisu } from "../_shared/ceny.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { otiskKlienta, vyhodnotLimit } from "../_shared/limity.ts";
import { mailServisuHtml, mailZakaznikoviHtml, predmetServisu, predmetZakaznikovi, type RezervaceMail } from "../_shared/bookingMail.ts";
import { resendFetch, type PojistkaKlient } from "../_shared/resend.ts";
import { zamceniServisu } from "../_shared/pristup.ts";
import { tajnyKlic } from "../_shared/klice.ts";
import { chybaTerminu, prazskyDenACas, zavreneDny } from "../_shared/rezervaceTermin.ts";
import { kontaktZConfigu, nastaveniZConfigu, odkazZmeny, type NastaveniRezervaci } from "../_shared/rezervaceServis.ts";
import { adresaRamu, overTurnstile, turnstileKonfig } from "../_shared/turnstile.ts";

/**
 * Online rezervace z webu servisu.
 *
 *   GET  /v1/booking?service=<slug>      → nastavení formuláře (otevírací doba, text)
 *   POST /v1/booking                      → nová rezervace {service, name, phone, email?, device, repair?, preferred_at?, preferred_any_time?, note?}
 *   GET  /v1/booking.js?service=<slug>    → hotový formulář k vložení na web
 *
 * Rezervace má každý tarif (Nastavení → Komunikace se zákazníkem → Online rezervace);
 * výběr opravy z ceníku ve formuláři potřebuje modul veřejného API, protože
 * ceník jde ven přes /v1/catalog. Neexistující servis a vypnuté rezervace
 * vracejí totéž, aby se přes endpoint nedaly hádat slugy.
 *
 * Ochrana: limit 10 rezervací za hodinu a 30 za den z jedné adresy (otisk
 * IP solený dnem, viz limity.ts), 60 za hodinu a 100 za den na servis,
 * skryté pole proti robotům a – když majitel nastaví klíče – Cloudflare
 * Turnstile (_shared/turnstile.ts). Potvrzení zákazníkovi má vlastní limit na e-mail a na servis za
 * den (rezervace_potvrzeni_povol) a neobsahuje volný text z formuláře.
 * Čtení nastavení (GET) má limit jako ceník: 60/min z adresy, 600/min na servis.
 */

/** Produkční projekt – jen pro něj existuje Worker api.appjobi.com. */
const PRODUKCE = "https://ijtvcgolsdsrquqbvjrz.supabase.co";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (telo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(telo), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", ...extra } });

/** Totéž odeslané znovu do deseti minut je opakovaný pokus, ne nová rezervace. */
const OKNO_OPAKOVANI_MS = 10 * 60 * 1000;
const LIMIT_NA_KLIENTA_HOD = 10;
const LIMIT_NA_SERVIS_HOD = 60;
// Za den z jedné adresy (otisk IP je solený dnem, takže je to kalendářní den).
const LIMIT_NA_KLIENTA_DEN = 30;
// Za den na servis (D1) – i malý servis má rezervací jednotky denně; víc je útok.
const LIMIT_NA_SERVIS_DEN = 100;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tabulky nejsou v typech klienta
type Svc = SupabaseClient<any, any, any>;

type Nastaveni = NastaveniRezervaci;

type Servis = { id: string; name: string | null; nastaveni: Nastaveni; email: string | null; telefon: string | null; adresa: string | null };

/** Servis podle slugu, včetně kontroly modulu a zapnutých rezervací. */
async function najdiServis(svc: Svc, slug: string): Promise<Servis | null | "vypadek"> {
  if (!slug) return null;
  // `active` schválně: servis vypnutý majitelem aplikace nesmí přijímat
  // rezervace. Databázová hradba se edge funkcí netýká (jede pod service_role),
  // takže se to musí zkontrolovat tady.
  const { data: servis, error: chybaServisu } = await svc.from("services").select("id, name, active").eq("public_slug", slug).maybeSingle();
  // Výpadek čtení není vypnutý formulář: zákazník má vědět, že to může zkusit znovu.
  if (chybaServisu) return "vypadek";
  if (!servis || servis.active === false) return null;
  // Konec předplatného: rezervace se nepřijímají (stejně jako u vypnutého servisu).
  const zamceni = await zamceniServisu(svc, (servis as { id: string }).id);
  if (zamceni.zamceno) return zamceni.chyba ? "vypadek" : null;
  const { data: nast, error: chybaNastaveni } = await svc.from("service_settings").select("config").eq("service_id", servis.id).maybeSingle();
  if (chybaNastaveni) return "vypadek";
  const config = (nast?.config ?? {}) as Record<string, unknown>;
  const nastaveni = nastaveniZConfigu(config.rezervace);
  if (!nastaveni.zapnuto) return null;
  return { id: servis.id, nastaveni, ...kontaktZConfigu(config, servis.name) };
}

const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Má servis aspoň jeden z nároků (has_entitlement: aktivní a v platnosti)? null = nepodařilo se ověřit. */
async function maNarok(svc: Svc, serviceId: string, moduly: string[]): Promise<boolean | null> {
  let vypadek = false;
  for (const m of moduly) {
    const { data, error } = await svc.rpc("has_entitlement", { p_service_id: serviceId, p_module: m });
    if (data === true) return true;
    if (error) vypadek = true;
  }
  return vypadek ? null : false;
}

/** SHA-256 adresy malými písmeny – do počítadla potvrzení se adresa neukládá. */
async function otiskAdresy(adresa: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(adresa.trim().toLowerCase()));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function pocet(svc: Svc, kanal: string, klic: string, minut: number): Promise<number> {
  const { data, error } = await svc.rpc("pocet_udalosti", { p_kanal: kanal, p_klic: klic, p_minut: minut });
  // Rozbité počítadlo znamená rezervace bez limitu. Nezavírá se kvůli němu
  // veřejný formulář, ale musí být poznat v logu – jinak by se na to přišlo
  // až podle podezřelého počtu rezervací.
  if (error) console.error("[public-booking] počítadlo limitu selhalo:", kanal, error.message);
  return typeof data === "number" ? data : 0;
}

/**
 * Oznámení servisu e-mailem – best effort, rezervace v Jobi je i bez něj.
 *
 * Nesmí vyhodit výjimku: volá se až po zápisu rezervace a spadlý poskytovatel
 * nesmí zákazníkovi vrátit „Rezervaci se nepodařilo uložit“, když uložená je.
 * Šablona i escapování jsou v _shared/bookingMail.ts, ať se dají otestovat.
 */
async function oznamServisu(svc: PojistkaKlient, servis: Servis, r: RezervaceMail) {
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key || !servis.email) return;
  const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
  try {
    const odp = await resendFetch({
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [servis.email], subject: predmetServisu(r), html: mailServisuHtml(r) }),
    }, { svc, serviceId: servis.id, druh: "rezervace" });
    if (!odp.ok) console.warn("[public-booking] e-mail servisu odmítnut", odp.status, await odp.text().catch(() => ""));
  } catch (e) {
    console.warn("[public-booking] e-mail servisu se neposlal", e);
  }
}

/** Potvrzení zákazníkovi – ať ví, že rezervace dorazila, a má kontakt na servis. Taky nesmí vyhodit výjimku. */
async function potvrdZakaznikovi(svc: PojistkaKlient, servis: Servis, r: RezervaceMail) {
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key || !r.customer_email) return;
  /* Limit na adresu (napříč servisy) a na servis za den – formulář je
     veřejný a bez CAPTCHA, takže by jinak šel použít k zahlcení cizí
     schránky potvrzeními (nález S2). Při chybě počítadla se nepošle nic:
     rezervace je uložená, potvrzení je jen bonus. */
  const otisk = await otiskAdresy(r.customer_email);
  const { data: povoleni, error: chybaLimitu } = await svc.rpc("rezervace_potvrzeni_povol", {
    p_service_id: servis.id,
    p_adresa_otisk: otisk,
  });
  if (chybaLimitu || (povoleni as { ok?: boolean } | null)?.ok !== true) {
    console.warn("[public-booking] potvrzení zákazníkovi vynecháno:", chybaLimitu ? chybaLimitu.message : (povoleni as { duvod?: string } | null)?.duvod);
    return;
  }
  const from = Deno.env.get("RESEND_FROM_EMAIL")?.trim() || "Jobi <onboarding@resend.dev>";
  try {
    const odp = await resendFetch({
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [r.customer_email],
        reply_to: servis.email ?? undefined,
        subject: predmetZakaznikovi(servis),
        html: mailZakaznikoviHtml(servis, r),
      }),
    }, { svc, serviceId: servis.id, druh: "rezervace" });
    if (!odp.ok) console.warn("[public-booking] potvrzení zákazníkovi odmítnuto", odp.status, await odp.text().catch(() => ""));
  } catch (e) {
    console.warn("[public-booking] potvrzení zákazníkovi se neposlalo", e);
  }
}

function embedSkript(slug: string): string {
  // Nastavení formuláře se čte přes api.appjobi.com (Worker s cache na hraně),
  // protože se načítá při každém zobrazení stránky servisu. Když Worker
  // nepomůže, zkusí se edge funkce přímo. Odeslání rezervace jde vždy přímo:
  // je jich pár denně a limit na IP potřebuje skutečnou adresu návštěvníka.
  const api = `${Deno.env.get("SUPABASE_URL")}/functions/v1`;
  // Worker míří jen na produkční projekt – lokálně a ve stagingu se jde přímo.
  const brana = api.startsWith(PRODUKCE) ? "https://api.appjobi.com/v1/booking" : "";
  // Styly jsou v jednom bloku s vlastní předponou, aby se nepotkaly se
  // stylem webu servisu. Barvy jdou přebít proměnnou --jobi-akcent.
  const styl = `
.jobi-rez{--jobi-akcent:#0e7c86;--jobi-ram:rgba(128,128,128,.4);--jobi-tlum:currentColor;--jobi-plocha:transparent;font:inherit;color:inherit;max-width:640px;display:grid;gap:18px}
@supports (color:color-mix(in srgb,red,blue)){.jobi-rez{--jobi-ram:color-mix(in srgb,currentColor 20%,transparent);--jobi-tlum:color-mix(in srgb,currentColor 68%,transparent);--jobi-plocha:color-mix(in srgb,currentColor 3%,transparent)}}
.jobi-rez option{color:#111;background:#fff}
.jobi-rez *{box-sizing:border-box}
.jobi-rez [hidden]{display:none!important}
.jobi-rez__uvod{margin:0;color:var(--jobi-tlum);line-height:1.5}
.jobi-rez__blok{display:grid;gap:12px;padding:16px;border:1px solid var(--jobi-ram);border-radius:14px;background:var(--jobi-plocha)}
.jobi-rez__nadpis{font-weight:700;font-size:.95em;letter-spacing:.01em}
.jobi-rez__radek{display:grid;gap:12px;grid-template-columns:1fr 1fr}
@media (max-width:520px){.jobi-rez__radek{grid-template-columns:1fr}}
.jobi-rez__pole{display:grid;gap:6px;font-size:.9em}
.jobi-rez__pole>span{color:var(--jobi-tlum)}
.jobi-rez input[type=text],.jobi-rez input[type=tel],.jobi-rez input[type=email],.jobi-rez input[type=date],.jobi-rez select,.jobi-rez textarea{width:100%;padding:11px 12px;border:1px solid var(--jobi-ram);border-radius:10px;background:transparent;color:inherit;font:inherit;transition:border-color .15s,box-shadow .15s}
.jobi-rez input:focus,.jobi-rez select:focus,.jobi-rez textarea:focus{outline:none;border-color:var(--jobi-akcent);box-shadow:0 0 0 3px rgba(14,124,134,.18)}
.jobi-rez textarea{min-height:84px;resize:vertical}
.jobi-rez__opravy{display:grid;gap:8px}
.jobi-rez__oprava{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--jobi-ram);border-radius:10px;cursor:pointer}
.jobi-rez__oprava:hover{border-color:var(--jobi-akcent)}
.jobi-rez__oprava input{width:18px;height:18px;accent-color:var(--jobi-akcent);flex:0 0 auto}
.jobi-rez__oprava-nazev{flex:1;min-width:0}
.jobi-rez__oprava-cas{display:block;font-size:.82em;color:var(--jobi-tlum)}
.jobi-rez__oprava-cena{font-weight:700;white-space:nowrap}
.jobi-rez__souhrn{display:flex;justify-content:space-between;gap:12px;padding:12px;border-radius:10px;background:rgba(14,124,134,.1);font-size:.92em}
.jobi-rez__souhrn b{white-space:nowrap}
.jobi-rez__patka{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.jobi-rez__odeslat{padding:13px 22px;border:none;border-radius:10px;background:var(--jobi-akcent);color:#fff;font:inherit;font-weight:700;cursor:pointer;transition:opacity .15s}
.jobi-rez__odeslat:disabled{opacity:.6;cursor:progress}
.jobi-rez__overeni{display:block;border:0;width:100%;max-width:340px;height:72px;margin:0 0 12px;background:transparent}
.jobi-rez__pozn{margin:0;font-size:.85em;color:var(--jobi-tlum);line-height:1.5}
.jobi-rez__chyba{color:#dc2626;font-size:.9em}
.jobi-rez [aria-invalid=true]{border-color:#dc2626}
.jobi-rez__hotovo{display:grid;gap:8px;padding:20px;border-radius:14px;background:rgba(14,124,134,.1)}
.jobi-rez__hotovo h3{margin:0;font-size:1.1em}
.jobi-rez__past{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}
`;
  return `(function () {
  "use strict";
  var SLUG = ${JSON.stringify(slug)};
  var API = ${JSON.stringify(api)};
  var BRANA = ${JSON.stringify(brana)};
  var cil = document.getElementById("jobi-rezervace");
  if (!cil) { return; }

  var styl = document.createElement("style");
  styl.textContent = ${JSON.stringify(styl)};
  document.head.appendChild(styl);

  function el(tag, attrs, deti) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) { if (k === "text") { e.textContent = attrs[k]; } else { e.setAttribute(k, attrs[k]); } }
    (deti || []).forEach(function (d) { e.appendChild(d); });
    return e;
  }
  function pole(nazev, typ, placeholder, povinne) {
    var vstup = el(typ === "textarea" ? "textarea" : (typ === "select" ? "select" : "input"), { placeholder: placeholder || "" });
    if (typ !== "textarea" && typ !== "select") { vstup.type = typ; }
    if (povinne) { vstup.required = true; }
    var obal = el("label", { class: "jobi-rez__pole" }, [el("span", { text: nazev + (povinne ? " *" : "") }), vstup]);
    return { obal: obal, vstup: vstup };
  }
  function blok(nadpis, deti) {
    return el("div", { class: "jobi-rez__blok" }, [el("div", { class: "jobi-rez__nadpis", text: nadpis })].concat(deti));
  }
  function fmt(c) {
    return (Math.round(c) === c ? c.toLocaleString("cs-CZ") : c.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + " Kč";
  }
  // Zákazník vidí cenu s DPH, i když si servis vede ceník bez něj.
  function cenaSDph(r) { return typeof r.price_incl_vat === "number" ? r.price_incl_vat : r.price; }
  function cas(minut) {
    if (!minut) { return ""; }
    if (minut < 60) { return minut + " min"; }
    var h = Math.floor(minut / 60), m = minut % 60;
    return h + " h" + (m ? " " + m + " min" : "");
  }

  /* Otevírací doba i termín jsou v pražském čase – ne v čase prohlížeče
     zákazníka (dovolená, firemní notebook v jiném pásmu). */
  function praha(d) {
    try {
      var c = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
      var v = function (t) { return (c.filter(function (p) { return p.type === t; })[0] || {}).value; };
      return { datum: v("year") + "-" + v("month") + "-" + v("day"), minuta: parseInt(v("hour"), 10) * 60 + parseInt(v("minute"), 10) };
    } catch (e) {
      var m = d.getMonth() + 1, dd = d.getDate();
      return { datum: d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (dd < 10 ? "0" : "") + dd, minuta: d.getHours() * 60 + d.getMinutes() };
    }
  }
  function prazskyTermin(datum, cas) {
    try {
      var z = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Prague", timeZoneName: "longOffset" }).formatToParts(new Date(datum + "T" + cas + ":00Z"));
      var posun = ((z.filter(function (p) { return p.type === "timeZoneName"; })[0] || {}).value || "").replace("GMT", "");
      var d = new Date(datum + "T" + cas + ":00" + (posun || "+00:00"));
      if (!isNaN(d.getTime())) { return d.toISOString(); }
    } catch (e) { /* starý prohlížeč – čas prohlížeče */ }
    var l = new Date(datum + "T" + cas + ":00");
    return isNaN(l.getTime()) ? null : l.toISOString();
  }
  function denVTydnu(datum) {
    var c = String(datum).split("-");
    var d = new Date(Date.UTC(parseInt(c[0], 10), parseInt(c[1], 10) - 1, parseInt(c[2], 10))).getUTCDay();
    return d === 0 ? 7 : d;
  }

  function nactiNastaveni() {
    function z(adresa) {
      return fetch(adresa).then(function (r) { if (!r.ok) { var e = new Error("nedostupné"); e.status = r.status; throw e; } return r.json(); });
    }
    var prima = API + "/public-booking?service=" + encodeURIComponent(SLUG);
    if (!BRANA) { return z(prima); }
    return z(BRANA + "?service=" + encodeURIComponent(SLUG))
      .catch(function (e) {
        // 404 (servis rezervace nemá) a 429 (limit) platí i pro přímou cestu.
        if (e && (e.status === 404 || e.status === 429)) { throw e; }
        return z(prima);
      });
  }

  function nactiCenik() {
    return fetch("https://api.appjobi.com/v1/catalog?service=" + encodeURIComponent(SLUG))
      .then(function (r) { if (!r.ok) { throw new Error(); } return r.json(); })
      .catch(function () {
        return fetch(API + "/public-catalog?service=" + encodeURIComponent(SLUG)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
      });
  }

  Promise.all([
    nactiNastaveni(),
    nactiCenik(),
  ])
    .then(function (vysledky) {
      var n = vysledky[0];
      var cenik = vysledky[1];
      var maCenik = cenik && cenik.models && cenik.models.length > 0 && cenik.repairs && cenik.repairs.length > 0;

      var form = el("form", { class: "jobi-rez", novalidate: "" });
      if (n.uvod) { form.appendChild(el("p", { class: "jobi-rez__uvod", text: n.uvod })); }

      // ── Kontakt ──────────────────────────────────────────────────────────
      var jmeno = pole("Jméno a příjmení", "text", "Jan Novák", true);
      var telefon = pole("Telefon", "tel", "+420 777 123 456", true);
      var email = pole("E-mail", "email", "jan@email.cz", false);
      // Delší text by server uřízl bez upozornění.
      jmeno.vstup.maxLength = 120; telefon.vstup.maxLength = 40; email.vstup.maxLength = 160;
      jmeno.vstup.autocomplete = "name"; jmeno.vstup.name = "name";
      telefon.vstup.autocomplete = "tel"; telefon.vstup.name = "tel";
      email.vstup.autocomplete = "email"; email.vstup.name = "email";
      form.appendChild(blok("Kontakt", [jmeno.obal, el("div", { class: "jobi-rez__radek" }, [telefon.obal, email.obal])]));

      // ── Zařízení a oprava ────────────────────────────────────────────────
      var zarizeni = pole("Zařízení", "text", "např. iPhone 13, notebook Lenovo", true);
      var popis = pole("Co je potřeba opravit", "text", "prasklý displej, nedrží baterie…", false);
      zarizeni.vstup.maxLength = 160; popis.vstup.maxLength = 200;
      var popisPlaceholder = popis.vstup.placeholder;
      // Zařízení doplněné z výběru modelu – při změně modelu se přepíše,
      // ručně napsané ne.
      var zarizeniZModelu = "";
      var modelSel = null, opravyBox = null, souhrn = null, vybrane = [];
      var deti = [];

      if (maCenik) {
        var znacky = {}; (cenik.brands || []).forEach(function (b) { znacky[b.id] = b.name; });
        var kategorie = {}; (cenik.categories || []).forEach(function (c) { kategorie[c.id] = c; });
        var m = pole("Model z ceníku", "select", "", false);
        modelSel = m.vstup;
        modelSel.appendChild(el("option", { value: "", text: "– vyberte model (nepovinné) –" }));
        cenik.models.slice().sort(function (a, b) {
          var ka = kategorie[a.category_id] || {}, kb = kategorie[b.category_id] || {};
          return ((znacky[ka.brand_id] || "") + a.name).localeCompare((znacky[kb.brand_id] || "") + b.name, "cs");
        }).forEach(function (mo) {
          var k = kategorie[mo.category_id] || {}; var z = znacky[k.brand_id];
          modelSel.appendChild(el("option", { value: mo.id, text: (z ? z + " " : "") + mo.name }));
        });
        opravyBox = el("div", { class: "jobi-rez__opravy" });
        souhrn = el("div", { class: "jobi-rez__souhrn" });
        souhrn.hidden = true;
        deti = [m.obal, opravyBox, souhrn, zarizeni.obal, popis.obal];
      } else {
        deti = [zarizeni.obal, popis.obal];
      }
      form.appendChild(blok("Zařízení a oprava", deti));

      // ── Termín ───────────────────────────────────────────────────────────
      var datum = pole("Kdy se vám to hodí", "date", "", false);
      var casSel = pole("Čas", "select", "", false);
      var dnes = praha(new Date());
      // Minulost a víc než rok dopředu server stejně odmítne – kalendář je nenabídne.
      datum.vstup.min = dnes.datum;
      datum.vstup.max = praha(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)).datum;
      function nabidniCasy() {
        var zvoleny = casSel.vstup.value;
        casSel.vstup.innerHTML = "";
        casSel.vstup.appendChild(el("option", { value: "", text: "Kdykoliv během otevírací doby" }));
        var od = n.od.split(":"), doo = n.do.split(":");
        var m2 = parseInt(od[0], 10) * 60 + parseInt(od[1], 10), konec = parseInt(doo[0], 10) * 60 + parseInt(doo[1], 10);
        // Dnes se nenabízí, co už uplynulo (s rezervou čtvrt hodiny).
        var prah = datum.vstup.value === praha(new Date()).datum ? praha(new Date()).minuta + 15 : -1;
        for (; m2 < konec; m2 += n.krokMin) {
          if (m2 < prah) { continue; }
          var t = (Math.floor(m2 / 60) < 10 ? "0" : "") + Math.floor(m2 / 60) + ":" + (m2 % 60 < 10 ? "0" : "") + (m2 % 60);
          casSel.vstup.appendChild(el("option", { value: t, text: t }));
        }
        casSel.vstup.value = zvoleny;
        if (casSel.vstup.value !== zvoleny) { casSel.vstup.value = ""; }
      }
      nabidniCasy();
      // Svátky a dovolená ze serveru (starší odpověď z cache pole nemá).
      var zavreneDny = Array.isArray(n.zavreno) ? n.zavreno : [];
      var terminChyba = el("p", { class: "jobi-rez__chyba", role: "alert" });
      /** Text chyby zvoleného dne, nebo "" když je den v pořádku. */
      function chybaDne() {
        var v = datum.vstup.value;
        if (!v) { return ""; }
        if (v < datum.vstup.min) { return "Tenhle den už je pryč, vyberte prosím jiný."; }
        if (v > datum.vstup.max) { return "Rezervovat jde nejvýš rok dopředu."; }
        if (n.dny.length > 0 && n.dny.indexOf(denVTydnu(v)) === -1) { return "V tento den máme zavřeno, vyberte prosím jiný den."; }
        if (zavreneDny.indexOf(v) !== -1) { return "V tento den máme výjimečně zavřeno (svátek nebo dovolená), vyberte prosím jiný den."; }
        if (v === praha(new Date()).datum && casSel.vstup.options.length <= 1) { return "Dnes už máme zavřeno, vyberte prosím jiný den."; }
        return "";
      }
      function zkontrolujDen() {
        nabidniCasy();
        var ch = chybaDne();
        terminChyba.textContent = ch;
        if (ch) { datum.vstup.setAttribute("aria-invalid", "true"); } else { datum.vstup.removeAttribute("aria-invalid"); }
        return !ch;
      }
      var hotovoInfo = el("p", { class: "jobi-rez__pozn" });
      var dnyTxt = ["", "Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
      /* Nejbližší zavřené dny (do 6 týdnů), ať je zákazník vidí dřív, než
         na ně v kalendáři narazí. Souvislé dny se spojí: „24.–26. 12.“. */
      var blizke = (function () {
        var hranice = praha(new Date(Date.now() + 42 * 24 * 60 * 60 * 1000)).datum;
        var dny = zavreneDny.filter(function (d) { return d >= dnes.datum && d <= hranice; });
        var useky = [];
        dny.forEach(function (d) {
          var posl = useky[useky.length - 1];
          var pred = new Date(d + "T12:00:00Z"); pred.setUTCDate(pred.getUTCDate() - 1);
          var predIso = pred.toISOString().slice(0, 10);
          // Spojí i přes zavřené víkendy (pátek–pondělí dovolené).
          var mezi = posl ? (function () { var x = new Date(posl[1] + "T12:00:00Z"); for (var i = 0; i < 4; i++) { x.setUTCDate(x.getUTCDate() + 1); var iso = x.toISOString().slice(0, 10); if (iso === d) { return true; } if (n.dny.indexOf(denVTydnu(iso)) !== -1) { return false; } } return false; })() : false;
          if (posl && (posl[1] === predIso || mezi)) { posl[1] = d; } else { useky.push([d, d]); }
        });
        function kratce(iso) { var c = iso.split("-"); return parseInt(c[2], 10) + ". " + parseInt(c[1], 10) + "."; }
        return useky.slice(0, 4).map(function (u) {
          if (u[0] === u[1]) { return kratce(u[0]); }
          // Stejný měsíc: „24.–26. 12.“, jinak „30. 12. – 2. 1.“
          return u[0].slice(0, 7) === u[1].slice(0, 7) ? parseInt(u[0].slice(8), 10) + ".–" + kratce(u[1]) : kratce(u[0]) + " – " + kratce(u[1]);
        }).join(", ");
      })();
      var oteviraci = el("p", { class: "jobi-rez__pozn", text: "Otevřeno: " + n.dny.map(function (d) { return dnyTxt[d]; }).join(", ") + " " + n.od + "–" + n.do + "." + (blizke ? " Zavřeno: " + blizke + (blizke.slice(-1) === "." ? "" : ".") : "") + " Rezervace je nezávazná, ozveme se vám s potvrzením." });
      form.appendChild(blok("Termín", [el("div", { class: "jobi-rez__radek" }, [datum.obal, casSel.obal]), terminChyba, hotovoInfo, oteviraci]));

      // ── Poznámka a odeslání ──────────────────────────────────────────────
      var poznVstup = el("textarea", { placeholder: "cokoliv, co bychom měli vědět dopředu", "aria-label": "Poznámka", maxlength: "1000" });
      var pozn = { vstup: poznVstup };
      form.appendChild(blok("Poznámka", [poznVstup]));

      var past = el("input", { name: "web", type: "text", tabindex: "-1", autocomplete: "off" });
      var pastObal = el("div", { class: "jobi-rez__past", "aria-hidden": "true" }, [past]);
      var tlacitko = el("button", { type: "submit", class: "jobi-rez__odeslat", text: "Odeslat rezervaci" });
      var zprava = el("div", { class: "jobi-rez__chyba", role: "alert" });

      // Ověření, že nejste robot (Cloudflare Turnstile v rámu na appjobi.com) –
      // jen když ho Jobi zapnulo; token přijde z rámu přes postMessage.
      var ramec = null, overeniToken = "";
      if (typeof n.overeni === "string" && (n.overeni.indexOf("https://") === 0 || n.overeni.indexOf("http://localhost:") === 0)) {
        var puvodRamu = n.overeni.split("/").slice(0, 3).join("/");
        ramec = el("iframe", { src: n.overeni, title: "Ověření, že nejste robot", class: "jobi-rez__overeni" });
        form.appendChild(ramec);
        window.addEventListener("message", function (ev) {
          if (ev.origin !== puvodRamu || !ramec || ev.source !== ramec.contentWindow) { return; }
          var d = ev.data || {};
          if (d.typ !== "jobi-overeni") { return; }
          overeniToken = typeof d.token === "string" ? d.token : "";
          if (typeof d.vyska === "number" && d.vyska > 0) { ramec.style.height = Math.min(Math.max(d.vyska, 65), 160) + "px"; }
          if (overeniToken && zprava.textContent === CEKAM_NA_OVERENI) { zprava.textContent = ""; }
        });
      }
      var CEKAM_NA_OVERENI = "Počkejte prosím, až se dokončí ověření, že nejste robot (nad tlačítkem).";
      function obnovOvereni() {
        if (!ramec) { return; }
        overeniToken = "";
        ramec.src = n.overeni + "&r=" + Date.now();
      }

      form.appendChild(el("div", { class: "jobi-rez__patka" }, [tlacitko, zprava]));
      form.appendChild(pastObal);

      // ── Chování ceníku ───────────────────────────────────────────────────
      function opravyModelu(mid) {
        return cenik.repairs.filter(function (r) { return (r.model_ids || []).indexOf(mid) !== -1; });
      }
      function prepocitej() {
        var cena = 0, minut = 0;
        vybrane.forEach(function (r) { cena += cenaSDph(r) || 0; minut += typeof r.estimated_time === "number" ? r.estimated_time : 0; });
        souhrn.innerHTML = "";
        souhrn.hidden = vybrane.length === 0;
        if (vybrane.length > 0) {
          var levy = el("span", { text: vybrane.length === 1 ? "Vybraná oprava" : (vybrane.length < 5 ? "Vybrány " + vybrane.length + " opravy" : "Vybráno " + vybrane.length + " oprav") });
          var pravy = el("b", { text: (cena > 0 ? "cca " + fmt(cena) : "") + (minut ? (cena > 0 ? " · " : "") + cas(minut) : "") });
          souhrn.appendChild(levy); souhrn.appendChild(pravy);
        }
        popis.vstup.placeholder = vybrane.length > 0 ? vybrane.map(function (r) { return r.name; }).join(" + ") : popisPlaceholder;
        hotovo();
      }
      /* Odhad dokončení. Délka opravy se rozpočítá do otevírací doby: co se
         nevejde do dneška, pokračuje další otevřený den. Oprava na čtyři dny
         proto řekne konkrétní den, ne „další den“. Když u vybraných oprav
         není odhad délky, termín neslíbíme žádný. */
      function minuty(t) { var c = String(t || "").split(":"); return parseInt(c[0], 10) * 60 + parseInt(c[1], 10); }
      function hhmm(m) {
        var h = Math.floor(m / 60), mi = Math.round(m % 60);
        return (h < 10 ? "0" : "") + h + ":" + (mi < 10 ? "0" : "") + mi;
      }
      function jeOtevreno(d) {
        var iso = d.getDay() === 0 ? 7 : d.getDay();
        var m = d.getMonth() + 1, dd = d.getDate();
        var datumIso = d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (dd < 10 ? "0" : "") + dd;
        return n.dny.indexOf(iso) !== -1 && zavreneDny.indexOf(datumIso) === -1;
      }
      function hotovo() {
        hotovoInfo.textContent = "";
        if (vybrane.length === 0) { return; }
        var minut = 0, chybiOdhad = false;
        vybrane.forEach(function (r) {
          if (typeof r.estimated_time === "number" && r.estimated_time > 0) { minut += r.estimated_time; }
          else { chybiOdhad = true; }
        });
        if (!minut) {
          hotovoInfo.textContent = "U vybraných oprav nemáme odhad délky – termín dokončení potvrdíme, až zařízení uvidíme.";
          return;
        }
        if (!casSel.vstup.value || !datum.vstup.value) { return; }

        var odMin = minuty(n.od), doMin = minuty(n.do);
        var denKap = doMin - odMin;
        if (!(denKap > 0)) { return; }
        var zacatek = Math.max(minuty(casSel.vstup.value), odMin);
        var zbyva = minut;
        var den = new Date(datum.vstup.value + "T00:00:00");
        var konecMin = zacatek + zbyva;
        var dnuNavic = 0;
        var dnesVolno = doMin - zacatek;
        if (zbyva > dnesVolno) {
          zbyva -= Math.max(0, dnesVolno);
          var pojistka = 0;
          while (zbyva > 0 && pojistka < 400) {
            pojistka += 1;
            den.setDate(den.getDate() + 1);
            if (!jeOtevreno(den)) { continue; }
            dnuNavic += 1;
            if (zbyva <= denKap) { konecMin = odMin + zbyva; zbyva = 0; }
            else { zbyva -= denKap; }
          }
          if (zbyva > 0) { hotovoInfo.textContent = "Práce je zhruba na " + cas(minut) + " – termín dokončení s vámi domluvíme."; return; }
        }

        var pozn = chybiOdhad ? " U některých vybraných oprav odhad délky nemáme, může to trvat dél." : "";
        if (dnuNavic === 0) {
          hotovoInfo.textContent = "Při příchodu v " + casSel.vstup.value + " počítáme s dokončením kolem " + hhmm(konecMin) + "." + pozn;
          return;
        }
        var kdy = ["v neděli", "v pondělí", "v úterý", "ve středu", "ve čtvrtek", "v pátek", "v sobotu"][den.getDay()] + " " + den.getDate() + ". " + (den.getMonth() + 1) + ".";
        hotovoInfo.textContent = "Práce je zhruba na " + cas(minut) + ". Při příchodu v " + casSel.vstup.value
          + " počítáme s dokončením " + kdy + " kolem " + hhmm(konecMin) + "." + pozn;
      }
      if (maCenik) {
        modelSel.addEventListener("change", function () {
          vybrane = [];
          opravyBox.innerHTML = "";
          var mid = modelSel.value;
          if (!mid) { prepocitej(); return; }
          var opr = opravyModelu(mid);
          if (opr.length === 0) {
            opravyBox.appendChild(el("p", { class: "jobi-rez__pozn", text: "K tomuto modelu zatím nemáme ceník – popište závadu níže." }));
          } else {
            opravyBox.appendChild(el("p", { class: "jobi-rez__pozn", text: "Vyberte, co je potřeba. Můžete zaškrtnout i víc oprav." }));
            opr.forEach(function (r) {
              var check = el("input", {});
              check.type = "checkbox";
              check.setAttribute("data-oprava", r.id);
              var text = el("span", { class: "jobi-rez__oprava-nazev" }, [el("span", { text: r.name })]);
              if (typeof r.estimated_time === "number" && r.estimated_time > 0) { text.appendChild(el("span", { class: "jobi-rez__oprava-cas", text: "trvá cca " + cas(r.estimated_time) })); }
              var radek = el("label", { class: "jobi-rez__oprava" }, [check, text, el("span", { class: "jobi-rez__oprava-cena", text: typeof cenaSDph(r) === "number" ? fmt(cenaSDph(r)) : "" })]);
              check.addEventListener("change", function () {
                if (check.checked) { vybrane.push(r); } else { vybrane = vybrane.filter(function (x) { return x.id !== r.id; }); }
                prepocitej();
              });
              opravyBox.appendChild(radek);
            });
          }
          var mo = cenik.models.filter(function (x) { return x.id === mid; })[0];
          var ruckou = zarizeni.vstup.value.trim() && zarizeni.vstup.value !== zarizeniZModelu;
          if (mo && !ruckou) {
            var k = (cenik.categories || []).filter(function (c) { return c.id === mo.category_id; })[0] || {};
            var zn = (cenik.brands || []).filter(function (b) { return b.id === k.brand_id; })[0];
            zarizeni.vstup.value = (zn ? zn.name + " " : "") + mo.name;
            zarizeniZModelu = zarizeni.vstup.value;
          }
          prepocitej();
        });
      }
      casSel.vstup.addEventListener("change", hotovo);
      datum.vstup.addEventListener("change", function () { zkontrolujDen(); hotovo(); });

      // Předvyplnění z ceníku na stejné stránce (web servisu): událost
      // jobi:rezervovat s { model_id, repair_id } vybere model a zaškrtne opravu.
      function predvypln(v) {
        if (!maCenik || !v || !v.model_id) { return; }
        modelSel.value = v.model_id;
        if (modelSel.value !== v.model_id) { return; }
        modelSel.dispatchEvent(new Event("change"));
        var boxy = opravyBox.querySelectorAll("input[data-oprava]");
        for (var i = 0; i < boxy.length; i++) {
          if (boxy[i].getAttribute("data-oprava") === v.repair_id && !boxy[i].checked) {
            boxy[i].checked = true;
            boxy[i].dispatchEvent(new Event("change"));
          }
        }
      }
      document.addEventListener("jobi:rezervovat", function (e) { predvypln(e.detail); });
      if (window.__jobiRezervovat) { predvypln(window.__jobiRezervovat); }

      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var chybi = [jmeno.vstup, telefon.vstup, zarizeni.vstup].filter(function (v) { return !v.value.trim(); });
        [jmeno.vstup, telefon.vstup, zarizeni.vstup, email.vstup].forEach(function (v) { v.removeAttribute("aria-invalid"); });
        chybi.forEach(function (v) { v.setAttribute("aria-invalid", "true"); });
        if (chybi.length > 0) {
          zprava.textContent = "Vyplňte prosím jméno, telefon a zařízení.";
          chybi[0].focus();
          return;
        }
        if (email.vstup.value.trim() && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email.vstup.value.trim())) {
          email.vstup.setAttribute("aria-invalid", "true");
          zprava.textContent = "E-mail nevypadá platně.";
          email.vstup.focus();
          return;
        }
        if (!zkontrolujDen()) {
          zprava.textContent = terminChyba.textContent;
          datum.vstup.focus();
          return;
        }
        if (ramec && !overeniToken) {
          zprava.textContent = CEKAM_NA_OVERENI;
          return;
        }
        // „Kdykoliv“ dnes = nejbližší volný čas. Začátek otevírací doby už je
        // pryč a server by celou rezervaci odmítl jako termín v minulosti.
        var prvniCas = casSel.vstup.options.length > 1 ? casSel.vstup.options[1].value : n.od;
        var preferred = datum.vstup.value ? prazskyTermin(datum.vstup.value, casSel.vstup.value || prvniCas) : null;
        tlacitko.disabled = true;
        var puvodni = tlacitko.textContent;
        tlacitko.textContent = "Odesílám…";
        zprava.textContent = "";
        fetch(API + "/public-booking", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            service: SLUG,
            name: jmeno.vstup.value,
            phone: telefon.vstup.value,
            email: email.vstup.value,
            device: zarizeni.vstup.value,
            repair: popis.vstup.value,
            repair_ids: vybrane.map(function (r) { return r.id; }),
            model_id: modelSel ? modelSel.value : "",
            preferred_at: preferred,
            // Čas výš je jen zástupný (server ho potřebuje kvůli dni) – servis uvidí „kdykoliv“.
            preferred_any_time: !!preferred && !casSel.vstup.value,
            note: pozn.vstup.value,
            web: past.value,
            turnstile: overeniToken,
          }),
        })
          // Chyba bez JSON těla (výpadek, 502 z proxy) nesmí zákazníkovi
          // ukázat „Unexpected token <“ ani anglické „Failed to fetch“.
          .then(function (r) { return r.json().catch(function () { return null; }).then(function (b) { return { ok: r.ok, status: r.status, b: b }; }); },
            function () { var e = new Error("Rezervaci se nepodařilo odeslat – zkontrolujte připojení k internetu a zkuste to znovu."); e.nase = true; throw e; })
          .then(function (res) {
            if (!res.ok) {
              var e = new Error(res.b && res.b.error ? res.b.error
                : res.status === 429 ? "Příliš mnoho rezervací, zkuste to prosím později."
                : "Rezervaci se teď nepodařilo odeslat. Zkuste to prosím za chvíli, nebo nám zavolejte.");
              e.nase = true;
              throw e;
            }
            var kdy = null;
            if (datum.vstup.value) {
              var den = new Date(datum.vstup.value + "T12:00:00").toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
              kdy = casSel.vstup.value ? den + " v " + casSel.vstup.value : den + " kdykoliv během otevírací doby";
            }
            form.innerHTML = "";
            form.appendChild(el("div", { class: "jobi-rez__hotovo" }, [
              el("h3", { text: "Děkujeme, rezervaci máme." }),
              el("p", { class: "jobi-rez__pozn", text: kdy ? "Termín " + kdy + " vám potvrdíme telefonicky nebo e-mailem." : "Ozveme se vám s potvrzením termínu." }),
            ]));
          })
          .catch(function (e) {
            // Token z ověření je jednorázový – pro další pokus nový.
            obnovOvereni();
            tlacitko.disabled = false;
            tlacitko.textContent = puvodni;
            zprava.textContent = e && e.nase ? e.message : "Rezervaci se nepodařilo odeslat. Zkuste to prosím znovu, nebo nám zavolejte.";
          });
      });

      cil.innerHTML = "";
      cil.appendChild(form);
    })
    .catch(function () { cil.textContent = "Online rezervace momentálně není dostupná. Zavolejte nám prosím."; });
})();`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const svc: Svc = createClient(Deno.env.get("SUPABASE_URL")!, tajnyKlic()!);

  if (req.method === "GET") {
    const slug = (url.searchParams.get("service")?.trim().toLowerCase() ?? "").slice(0, 80);
    if (url.pathname.endsWith("/embed.js")) {
      // Kratší cache: po úpravě formuláře se změna projeví do minuty, ne za pět.
      return new Response(embedSkript(slug), { headers: { ...cors, "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=60" } });
    }
    const servis = await najdiServis(svc, slug);
    if (servis === "vypadek") return json({ error: "Rezervace se teď nepodařilo načíst. Zkuste to prosím za chvíli znovu." }, 503, { "Retry-After": "30" });
    if (!servis) return json({ error: "Rezervace nejsou k dispozici" }, 404);
    // Stejný limit jako ceník (60/min z adresy, 600/min na servis). Počítá se
    // až po nalezení servisu, aby cizí slug nešel použít k vyčerpání limitu.
    // Rozbité počítadlo formulář nezavře.
    const { data: pocty, error: chybaPoctu } = await svc.rpc("api_zapocitej_cteni", {
      p_service_id: servis.id,
      p_klic: await otiskKlienta(req),
      p_endpoint: "booking",
    });
    if (chybaPoctu) console.error("[public-booking] počítadlo čtení selhalo:", chybaPoctu.message);
    const radek = Array.isArray(pocty) ? pocty[0] : pocty;
    const limit = vyhodnotLimit(Number(radek?.za_servis ?? 0), Number(radek?.za_klic ?? 0));
    if (limit.prekroceno) return json({ error: limit.duvod }, 429, { "Retry-After": "60" });
    const n = servis.nastaveni;
    // Zavřené dny (svátky, dovolená) na rok dopředu – formulář je nenabídne.
    // Seznam je jen v otevírací dny, takže zůstává krátký (~15 svátků + dovolená).
    const zavreno = zavreneDny(n, prazskyDenACas(new Date()).datum, 370);
    // Rám s Turnstile (D1), jen když majitel nastavil klíče.
    const turnstile = turnstileKonfig((k) => Deno.env.get(k));
    return json({ service: servis.name, dny: n.dny, od: n.od, do: n.do, krokMin: n.krokMin, uvod: n.uvod, zavreno, overeni: turnstile ? adresaRamu(turnstile) : null }, 200, { "Cache-Control": "public, max-age=300" });
  }

  if (req.method !== "POST") return json({ error: "Podporováno je GET a POST" }, 405);

  let telo: Record<string, unknown>;
  try {
    telo = await req.json();
  } catch {
    return json({ error: "Tělo musí být JSON" }, 400);
  }
  // Skryté pole vyplní jen robot; odpovíme jako by se povedlo, ať nezkouší dál.
  if (s(telo.web, 10)) return json({ ok: true }, 201);

  const slug = s(telo.service, 80).toLowerCase();
  const servis = await najdiServis(svc, slug);
  if (servis === "vypadek") return json({ error: "Rezervace se teď nepodařilo načíst. Zkuste to prosím za chvíli znovu." }, 503, { "Retry-After": "30" });
  if (!servis) return json({ error: "Rezervace nejsou k dispozici" }, 404);

  // Limit návštěvníka se započítá hned – i nevalidní pokusy stojí dotazy do
  // databáze. Limit celého servisu až po kontrole údajů: jinak by jedna adresa
  // nesmyslnými požadavky zavřela formulář všem ostatním zákazníkům.
  const klic = await otiskKlienta(req);
  const prilis = () => json({ error: "Příliš mnoho rezervací, zkuste to prosím později." }, 429, { "Retry-After": "3600" });
  await svc.rpc("zapocitej_udalost", { p_kanal: "booking", p_klic: klic });
  const [zaKlic, zaKlicDen] = await Promise.all([pocet(svc, "booking", klic, 60), pocet(svc, "booking", klic, 24 * 60)]);
  if (zaKlic > LIMIT_NA_KLIENTA_HOD || zaKlicDen > LIMIT_NA_KLIENTA_DEN) return prilis();

  /* Turnstile (D1) – jen když majitel nastavil klíče. Nedostupný Cloudflare
     rezervaci nezavře (limity platí dál), neplatný token ano. */
  const turnstile = turnstileKonfig((k) => Deno.env.get(k));
  if (turnstile) {
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
    const overeni = await overTurnstile(turnstile, s(telo.turnstile, 2048), ip);
    if (!overeni.ok && overeni.nedostupne) console.warn("[public-booking] Turnstile nedostupný, rezervace bez ověření:", overeni.duvod);
    else if (!overeni.ok) {
      console.warn("[public-booking] Turnstile odmítl:", overeni.duvod);
      return json({ error: "Ověření, že nejste robot, se nepovedlo. Zkuste to prosím znovu.", code: "overeni" }, 400);
    }
  }

  const name = s(telo.name, 120);
  const phone = s(telo.phone, 40);
  const email = s(telo.email, 160);
  const device = s(telo.device, 160);
  const repair = s(telo.repair, 200);
  let note = s(telo.note, 1000);
  if (name.length < 2) return json({ error: "Vyplňte jméno" }, 400);
  if (phone.replace(/\D/g, "").length < 9) return json({ error: "Vyplňte platný telefon" }, 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "E-mail nevypadá platně" }, 400);
  // Oprava a model z ceníku – ověřují se v databázi, cena se bere odtud.
  let repairId: string | null = null;
  let repairName: string | null = repair || null;
  const docasne = () => json({ error: "Rezervaci se teď nepodařilo uložit. Zkuste to prosím za chvíli znovu." }, 503);
  let priceEstimate: number | null = null;
  /** Totéž s DPH – do e-mailu zákazníkovi. V Jobi zůstává cena, jak ji má servis v ceníku. */
  let cenaProZakaznika: number | null = null;
  let durationMin: number | null = null;
  let modelName: string | null = null;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  // Zákazník může vybrat víc oprav najednou (displej i baterie).
  const vstupOprav: string[] = Array.isArray(telo.repair_ids)
    ? (telo.repair_ids as unknown[]).map((x) => s(x, 40)).filter((x) => uuid.test(x))
    : [];
  const rid = s(telo.repair_id, 40);
  if (rid && uuid.test(rid) && !vstupOprav.includes(rid)) vstupOprav.unshift(rid);
  let repairIds: string[] = [];
  // Výběr opravy s cenou z ceníku je součást Jobi Webu (rezervace_ceny) nebo
  // API (api_catalog). Bez nich se vybrané opravy ignorují a rezervace vznikne
  // jen s textem, který zákazník napsal – i kdyby někdo poslal repair_ids ručně.
  if (vstupOprav.length > 0) {
    const narok = await maNarok(svc, servis.id, ["rezervace_ceny", "api_catalog"]);
    if (narok === null) return docasne();
    if (!narok) vstupOprav.length = 0;
  }
  if (vstupOprav.length > 0) {
    // Jen opravy a modely, které servis ukazuje ve veřejném ceníku – skrytá
    // oprava by jinak i s cenou přišla v potvrzení komukoli, kdo zná její id.
    const { data: opravy, error: chybaOprav } = await svc.from("repairs").select("id, name, price, estimated_time").eq("service_id", servis.id).eq("public_visible", true).in("id", vstupOprav.slice(0, 10));
    // Rezervace bez vybrané opravy a ceny by vypadala v pořádku. Radši ať to zákazník zkusí znovu.
    if (chybaOprav) return docasne();
    const nalezene = (opravy ?? []) as Array<{ id: string; name: string; price: number | string | null; estimated_time: number | null }>;
    // Pořadí podle toho, jak je zákazník vybral.
    const serazene = vstupOprav.map((id) => nalezene.find((o) => o.id === id)).filter((o): o is typeof nalezene[number] => !!o);
    if (serazene.length > 0) {
      repairIds = serazene.map((o) => o.id);
      repairId = serazene[0].id;
      repairName = serazene.map((o) => o.name).join(" + ");
      const cena = serazene.reduce((a, o) => a + (Number(o.price) || 0), 0);
      priceEstimate = cena > 0 ? Math.round(cena * 100) / 100 : null;
      if (priceEstimate !== null) {
        const { data: dph, error: chybaDph } = await svc.from("services").select("vat_payer, default_vat_rate, prices_include_vat").eq("id", servis.id).maybeSingle();
        if (chybaDph) return docasne();
        const d = (dph ?? {}) as { vat_payer?: boolean | null; default_vat_rate?: unknown; prices_include_vat?: boolean | null };
        cenaProZakaznika = cenaSDphServisu(serazene.map((o) => Number(o.price) || 0), d);
      }
      // Co zákazník napsal vlastními slovy, se s výběrem z ceníku nesmí ztratit.
      if (repair) note = [`Popis od zákazníka: ${repair}`, note].filter(Boolean).join("\n");
      const minut = serazene.reduce((a, o) => a + (Number(o.estimated_time) || 0), 0);
      durationMin = minut > 0 ? minut : null;
    }
  }
  const mid = s(telo.model_id, 40);
  if (mid && uuid.test(mid)) {
    const { data: m, error: chybaModelu } = await svc.from("device_models").select("name").eq("id", mid).eq("service_id", servis.id).eq("public_visible", true).maybeSingle();
    if (chybaModelu) return docasne();
    if (m?.name) modelName = String(m.name);
  }
  // Zařízení může zůstat prázdné jen s modelem z ceníku – pak se doplní jeho
  // název. Neplatný model_id dřív propustil rezervaci s prázdným zařízením.
  const zarizeni = device.length >= 2 ? device : (modelName ?? "");
  if (zarizeni.length < 2) return json({ error: "Vyplňte zařízení" }, 400);
  let preferred: string | null = null;
  const p = s(telo.preferred_at, 40);
  if (p) {
    const d = new Date(p);
    if (Number.isNaN(d.getTime())) return json({ error: "Termín nevypadá platně" }, 400);
    // Minulost a víc než rok dopředu nedávají smysl (překlep v roce).
    if (d.getTime() < Date.now() - 60 * 60 * 1000) return json({ error: "Termín je v minulosti" }, 400);
    if (d.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) return json({ error: "Termín je příliš daleko" }, 400);
    // Zavřený den nebo čas mimo otevírací dobu (v pražském čase).
    const mimo = chybaTerminu(d, servis.nastaveni);
    if (mimo) return json({ error: mimo }, 400);
    preferred = d.toISOString();
  }
  // Nepovinné: starší vložené formuláře a vlastní napojení ho neposílají.
  const kdykoliv = preferred !== null && telo.preferred_any_time === true;

  const radek = {
    service_id: servis.id, customer_name: name, customer_phone: phone, customer_email: email || null,
    device_label: zarizeni, repair_name: repairName, repair_id: repairId, repair_ids: repairIds.length > 0 ? repairIds : null, model_name: modelName, price_estimate: priceEstimate, duration_min: durationMin,
    note: note || null, preferred_at: preferred, preferred_kdykoliv: kdykoliv, source: "web",
    // Odkaz pro zákazníka (změna termínu / zrušení) – token jde jen do jeho potvrzení.
    zmena_token: crypto.randomUUID(),
  };
  // Odpověď se cestou ztratila a zákazník odeslal totéž znovu: druhá rezervace
  // ani druhé e-maily nevzniknou.
  let stejna = svc.from("bookings").select("id, customer_email, note, zmena_token").eq("service_id", servis.id)
    .eq("customer_phone", phone).eq("customer_name", name).eq("device_label", zarizeni).in("status", ["new", "confirmed"])
    .gte("created_at", new Date(Date.now() - OKNO_OPAKOVANI_MS).toISOString());
  stejna = preferred ? stejna.eq("preferred_at", preferred) : stejna.is("preferred_at", null);
  stejna = stejna.eq("preferred_kdykoliv", kdykoliv);
  stejna = repairName ? stejna.eq("repair_name", repairName) : stejna.is("repair_name", null);
  const { data: drivejsi } = await stejna.limit(1).maybeSingle();
  if (drivejsi) {
    // Stejná rezervace s opraveným e-mailem nebo poznámkou: doplnit ji, ne tiše zahodit.
    const jinyEmail = (drivejsi.customer_email ?? null) !== radek.customer_email;
    if (jinyEmail || (drivejsi.note ?? null) !== radek.note) {
      const { error: opravaErr } = await svc.from("bookings").update({ customer_email: radek.customer_email, note: radek.note }).eq("id", drivejsi.id);
      if (opravaErr) {
        console.error("[public-booking] oprava", opravaErr);
        return json({ error: "Rezervaci se nepodařilo uložit" }, 500);
      }
      if (jinyEmail && radek.customer_email) {
        const { zmena_token: _nepouzity, ...proZakaznika } = radek;
        await potvrdZakaznikovi(svc, servis, { ...proZakaznika, price_estimate: cenaProZakaznika, oprava_z_ceniku: repairIds.length > 0, odkaz_zmeny: drivejsi.zmena_token ? odkazZmeny(drivejsi.zmena_token) : "" });
      }
    }
    return json({ ok: true }, 201);
  }

  await svc.rpc("zapocitej_udalost", { p_kanal: "booking", p_klic: `servis:${servis.id}` });
  const [zaServis, zaServisDen] = await Promise.all([
    pocet(svc, "booking", `servis:${servis.id}`, 60),
    pocet(svc, "booking", `servis:${servis.id}`, 24 * 60),
  ]);
  if (zaServis > LIMIT_NA_SERVIS_HOD || zaServisDen > LIMIT_NA_SERVIS_DEN) return prilis();

  const { error } = await svc.from("bookings").insert(radek);
  if (error) {
    console.error("[public-booking] insert", error);
    return json({ error: "Rezervaci se nepodařilo uložit" }, 500);
  }
  const { zmena_token, ...proServis } = radek;
  await Promise.all([
    oznamServisu(svc, servis, proServis),
    potvrdZakaznikovi(svc, servis, { ...proServis, price_estimate: cenaProZakaznika, oprava_z_ceniku: repairIds.length > 0, odkaz_zmeny: odkazZmeny(zmena_token) }),
  ]);
  return json({ ok: true }, 201);
});
