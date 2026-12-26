import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { useEntitlements } from "../../hooks/useEntitlements";
import { showToast } from "../../components/Toast";
import { Card, Segmented } from "../../components/ui";
import { nactiServiceConfig } from "../../lib/serviceSettingsSync";
import { chybaAdresyServisu, upravAdresuServisu } from "../../lib/adresaServisu";
import { HlavickaKarty, Stav, Tlacitko, kdy, stylChyba, stylPopis, volejSpravuTokenu, type DruhStavu } from "./apiNastaveniUi";
import { ApiNaWeb, type Rezim } from "./ApiNaWeb";
import { ApiNapojeni, type TokenRadek } from "./ApiNapojeni";
import { ApiUpozorneni, type Doruceni, type Webhook } from "./ApiUpozorneni";
import { WebServisu } from "./WebServisu";

export type Zalozka = "prehled" | "web" | "stranky" | "napojeni" | "upozorneni";

/**
 * Nastavení → Doplňkové služby → Jobi Web a API.
 *
 * Záložky podle toho, co chce servis udělat (náhled schválený majitelem
 * 9. 12. 2026):
 *   Přehled           – adresa servisu (jediné místo, kde se mění) a co je zapnuté,
 *   Na váš web        – formulář objednávky, rezervace, ceník a sklad: kód ke zkopírování,
 *   Napojení programů – klíče (tokeny), faktury přes API, čtení a zápis pro webaře,
 *   Upozornění        – jeden webhook s výběrem událostí a log doručení,
 *   Web servisu       – hotový web na adrese servisu (jen s nárokem web_stranky).
 *
 * Data se načítají tady a záložky je dostávají – Přehled z nich skládá stav.
 * Jobi Web (web_*) a API (api_*) jsou oddělené nároky: veřejný ceník čte
 * Jobi Web i API, tokeny, zápis a webhooky jen API.
 */
export function ApiNastaveni({ activeServiceId }: { activeServiceId: string | null }) {
  const { has, loading: modulyLoading } = useEntitlements(activeServiceId);
  const [zalozka, setZalozka] = useState<Zalozka>("prehled");
  const [slug, setSlug] = useState<string | null>(null);
  const [chybaSlugu, setChybaSlugu] = useState(false);
  const [rezim, setRezim] = useState<Rezim>("boolean");
  const [nacitam, setNacitam] = useState(true);
  const [config, setConfig] = useState<Record<string, unknown> | null>(null);
  const [tokeny, setTokeny] = useState<TokenRadek[]>([]);
  const [webhook, setWebhook] = useState<Webhook | null>(null);
  const [log, setLog] = useState<Doruceni[]>([]);
  const [objednavek30, setObjednavek30] = useState<number | null>(null);

  const maApiCenik = has("api_catalog");
  const maSklad = has("api_inventory");
  const maApi = maApiCenik || maSklad;
  const maCenik = maApiCenik || has("web_cenik") || has("rezervace_ceny");
  const maFormular = maApiCenik || has("web_formulare");
  /* Faktury přes API: doplněk API + modul Fakturace, bez další ceny. */
  const maFakturyApi = maApiCenik && has("invoices");
  /* Webhooky odesílá api-webhooks jen servisu s api_catalog. */
  const maUpozorneni = maApiCenik;
  /* Hotový web servisu: samostatný nárok, zatím ho uděluje jen majitel aplikace. */
  const maStranky = has("web_stranky");

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setNacitam(false);
      return;
    }
    let zruseno = false;
    (async () => {
      const od = new Date(Date.now() - 30 * 86400_000).toISOString();
      const [sluzba, nastaveni, objednavky] = await Promise.all([
        supabase!.from("services").select("public_slug, inventory_availability_mode").eq("id", activeServiceId).maybeSingle(),
        nactiServiceConfig(activeServiceId),
        (supabase!.from("web_objednavky" as never) as any)
          .select("id", { count: "exact", head: true })
          .eq("service_id", activeServiceId)
          .gte("created_at", od),
      ]);
      if (zruseno) return;
      const d = sluzba.data as { public_slug?: string | null; inventory_availability_mode?: Rezim } | null;
      // Nenačtená adresa vypadá jako prázdná – uložením by se zrušila.
      setChybaSlugu(!!sluzba.error);
      setSlug(d?.public_slug ?? null);
      setRezim(d?.inventory_availability_mode ?? "boolean");
      setConfig(nastaveni.stav === "chyba" ? null : nastaveni.stav === "ok" ? (nastaveni.config as Record<string, unknown>) : {});
      setObjednavek30(typeof objednavky?.count === "number" ? objednavky.count : null);
      setNacitam(false);
    })();
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const nactiTokeny = useCallback(async () => {
    if (!activeServiceId) return;
    const { stav, data } = await volejSpravuTokenu({ action: "list", serviceId: activeServiceId });
    // 403 = přihlášený není owner ani admin; seznam prostě nebude
    if (stav === 200) setTokeny(data.tokens ?? []);
  }, [activeServiceId]);

  useEffect(() => { void nactiTokeny(); }, [nactiTokeny]);

  const nactiWebhook = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    const [w, l] = await Promise.all([
      (supabase.from("api_webhooky" as never) as any)
        .select("id, url, udalosti, aktivni, posledni_uspech_at, posledni_chyba, posledni_chyba_at")
        .eq("service_id", activeServiceId)
        .maybeSingle(),
      (supabase.from("api_webhook_doruceni" as never) as any)
        .select("id, udalost, payload, stav, pokusy, http_status, chyba, created_at, odeslano_at, dalsi_pokus_at")
        .eq("service_id", activeServiceId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    setWebhook((w?.data ?? null) as Webhook | null);
    setLog(Array.isArray(l?.data) ? (l.data as Doruceni[]) : []);
  }, [activeServiceId]);

  useEffect(() => { if (maUpozorneni) void nactiWebhook(); }, [maUpozorneni, nactiWebhook]);

  if (modulyLoading || nacitam) return <div style={{ color: "var(--muted)" }}>Načítám…</div>;

  if (!maCenik && !maSklad && !maFormular && !maStranky) {
    return (
      <Card>
        <div style={{ color: "var(--muted)", fontSize: 13, lineHeight: 1.6 }}>
          Jobi Web ani API nejsou pro tenhle servis zapnuté. Jobi Web je v ceně Business a Enterprise
          (ke Starteru doplněk), API v ceně Enterprise (k Businessu doplněk) – Nastavení → Předplatné.
        </div>
      </Card>
    );
  }

  const zalozky: { value: Zalozka; label: string; dataTour: string }[] = [
    { value: "prehled", label: "Přehled", dataTour: "api-zalozka-prehled" },
    { value: "web", label: "Na váš web", dataTour: "api-zalozka-web" },
    ...(maStranky ? [{ value: "stranky" as const, label: "Web servisu", dataTour: "api-zalozka-stranky" }] : []),
    ...(maApi ? [{ value: "napojeni" as const, label: "Napojení programů", dataTour: "api-zalozka-napojeni" }] : []),
    ...(maUpozorneni ? [{ value: "upozorneni" as const, label: "Upozornění (webhooky)", dataTour: "api-zalozka-upozorneni" }] : []),
  ];

  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", lineHeight: 1.5, marginBottom: "var(--space-3)" }}>
          Propojte jobi s vaším webem nebo jiným programem. Vyberte, co chcete udělat – u každé věci najdete,
          k čemu je, jak ji zapnout a kód ke zkopírování.
        </div>
        <Segmented value={zalozka} options={zalozky} onChange={setZalozka} ariaLabel="Části Jobi Web a API" dataTour="api-zalozky" />
      </div>

      {zalozka === "prehled" && (
        <Prehled
          activeServiceId={activeServiceId}
          slug={slug}
          chybaSlugu={chybaSlugu}
          onSlug={setSlug}
          onZalozka={setZalozka}
          maCenik={maCenik}
          maFormular={maFormular}
          maSklad={maSklad}
          maApi={maApi}
          maFakturyApi={maFakturyApi}
          maUpozorneni={maUpozorneni}
          config={config}
          rezim={rezim}
          tokeny={tokeny}
          webhook={webhook}
          objednavek30={objednavek30}
        />
      )}
      {zalozka === "web" && (
        <ApiNaWeb
          activeServiceId={activeServiceId}
          slug={slug}
          onNastavitAdresu={() => setZalozka("prehled")}
          maCenik={maCenik}
          maFormular={maFormular}
          maSklad={maSklad}
          config={config}
          onConfig={setConfig}
          rezim={rezim}
          onRezim={setRezim}
        />
      )}
      {zalozka === "stranky" && maStranky && (
        <WebServisu
          activeServiceId={activeServiceId}
          slug={slug}
          config={config}
          onConfig={setConfig}
          maFormular={maFormular}
          onNastavitAdresu={() => setZalozka("prehled")}
        />
      )}
      {zalozka === "napojeni" && maApi && (
        <ApiNapojeni
          activeServiceId={activeServiceId}
          slug={slug}
          maCenik={maCenik}
          maSklad={maSklad}
          maFakturyApi={maFakturyApi}
          tokeny={tokeny}
          onTokeny={nactiTokeny}
        />
      )}
      {zalozka === "upozorneni" && maUpozorneni && (
        <ApiUpozorneni
          activeServiceId={activeServiceId}
          webhook={webhook}
          log={log}
          onZmena={nactiWebhook}
        />
      )}
    </div>
  );
}

const POPIS_REZIMU: Record<Rezim, string> = {
  boolean: "Skladem / není skladem",
  exact: "Přesný počet kusů",
  hidden: "Dostupnost se neposílá",
};

function pocetObjednavek(n: number): string {
  if (n === 1) return "1 objednávka za 30 dní";
  if (n >= 2 && n <= 4) return `${n} objednávky za 30 dní`;
  return `${n.toLocaleString("cs-CZ")} objednávek za 30 dní`;
}

function Prehled(p: {
  activeServiceId: string | null;
  slug: string | null;
  chybaSlugu: boolean;
  onSlug: (s: string | null) => void;
  onZalozka: (z: Zalozka) => void;
  maCenik: boolean;
  maFormular: boolean;
  maSklad: boolean;
  maApi: boolean;
  maFakturyApi: boolean;
  maUpozorneni: boolean;
  config: Record<string, unknown> | null;
  rezim: Rezim;
  tokeny: TokenRadek[];
  webhook: Webhook | null;
  objednavek30: number | null;
}) {
  const formularZapnuty = ((p.config?.objednavky as { formular?: { zapnuto?: boolean } } | undefined)?.formular?.zapnuto) === true;
  const rezervaceZapnute = ((p.config?.rezervace as { zapnuto?: boolean } | undefined)?.zapnuto) === true;
  const klicuFaktur = p.tokeny.filter((t) => !t.revoked_at && t.scopes.some((r) => r.startsWith("invoices:"))).length;
  const bezAdresy = !p.slug;
  const mimoTarif: [DruhStavu, string] = ["vypnuto", "Není ve vašem tarifu"];

  const dlazdice: { nazev: string; popis: string; stav: [DruhStavu, string]; kam: Zalozka; videt: boolean }[] = [
    {
      nazev: "Formulář objednávky opravy", popis: "Zákazník vyplní na vašem webu, objednávka přijde do Zakázek.", kam: "web", videt: true,
      stav: !p.maFormular ? mimoTarif
        : !formularZapnuty ? ["vypnuto", "Vypnuto"]
        : bezAdresy ? ["pozor", "Chybí adresa servisu"]
        : ["ok", p.objednavek30 !== null ? `Zapnuto · ${pocetObjednavek(p.objednavek30)}` : "Zapnuto"],
    },
    {
      nazev: "Online rezervace", popis: "Zákazník si vybere termín, rezervace přijde do Kalendáře.", kam: "web", videt: true,
      stav: !rezervaceZapnute ? ["vypnuto", "Nenastaveno"] : bezAdresy ? ["pozor", "Chybí adresa servisu"] : ["ok", "Zapnuto"],
    },
    {
      nazev: "Ceník na webu", popis: "Ceny oprav z jobi se na webu aktualizují samy.", kam: "web", videt: true,
      stav: !p.maCenik ? mimoTarif : bezAdresy ? ["pozor", "Chybí adresa servisu"] : ["ok", "Zapnuto"],
    },
    {
      nazev: "Sklad na webu / e-shopu", popis: "Dostupnost dílů a příslušenství.", kam: "web", videt: true,
      stav: !p.maSklad ? ["vypnuto", "Součást doplňku API"] : bezAdresy ? ["pozor", "Chybí adresa servisu"] : ["ok", POPIS_REZIMU[p.rezim]],
    },
    {
      nazev: "Faktury přes API", popis: "E-shop nebo účetní program vystaví a čte faktury.", kam: "napojeni", videt: p.maFakturyApi,
      stav: klicuFaktur === 0 ? ["vypnuto", "Žádný klíč s oprávněním"] : ["ok", klicuFaktur === 1 ? "1 klíč" : `${klicuFaktur} klíče`],
    },
    {
      nazev: "Upozornění na váš web", popis: "Jobi dá vašemu webu vědět o změnách.", kam: "upozorneni", videt: p.maUpozorneni,
      stav: !p.webhook ? ["vypnuto", "Nenastaveno"]
        : !p.webhook.aktivni ? ["pozor", "Pozastaveno"]
        : ["ok", `Zapnuto · naposled ${kdy(p.webhook.posledni_uspech_at)}`],
    },
  ];

  return (
    <>
      <AdresaServisu activeServiceId={p.activeServiceId} slug={p.slug} chybaNacteni={p.chybaSlugu} onSlug={p.onSlug} />

      <Card>
        <HlavickaKarty title="Co máte zapnuté" description="Klikněte na řádek a přejdete tam, kde se to nastavuje." />
        <div data-tour="api-stav" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 8 }}>
          {dlazdice.filter((d) => d.videt).map((d) => (
            <button
              key={d.nazev}
              type="button"
              onClick={() => p.onZalozka(d.kam)}
              style={{ display: "grid", gap: 6, textAlign: "left", padding: "12px 14px", borderRadius: 12, border: "1px solid var(--border)", background: "var(--panel)", color: "var(--text)", cursor: "pointer", fontFamily: "inherit" }}
            >
              <span style={{ fontWeight: 800, fontSize: 13 }}>{d.nazev}</span>
              <span style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.45 }}>{d.popis}</span>
              <span><Stav druh={d.stav[0]}>{d.stav[1]}</Stav></span>
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <HlavickaKarty title="Nevíte, co potřebujete?" />
        <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>
          <li>
            Chcete na web formulář nebo ceník a nemáte programátora → záložka{" "}
            <ZalozkaOdkaz onClick={() => p.onZalozka("web")}>Na váš web</ZalozkaOdkaz>: zkopírujete kód
            a vložíte ho do webu (WordPress, Webnode, Shoptet…).
          </li>
          {p.maApi && (
            <li>
              Programátor napojuje e-shop, vlastní web nebo účetnictví → záložka{" "}
              <ZalozkaOdkaz onClick={() => p.onZalozka("napojeni")}>Napojení programů</ZalozkaOdkaz>: vytvoříte
              mu klíč a pošlete odkaz na dokumentaci.
            </li>
          )}
        </ul>
      </Card>
    </>
  );
}

function ZalozkaOdkaz({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} style={{ border: "none", background: "none", padding: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", font: "inherit" }}>
      {children}
    </button>
  );
}

/**
 * Adresa servisu (public_slug) – jediné místo v aplikaci, kde se mění.
 * Online rezervace jen ukazuje a odkazuje sem; Fakturace a DPH ji nemá.
 */
function AdresaServisu({ activeServiceId, slug, chybaNacteni, onSlug }: { activeServiceId: string | null; slug: string | null; chybaNacteni: boolean; onSlug: (s: string | null) => void }) {
  const [zadani, setZadani] = useState(slug ?? "");
  const [ukladam, setUkladam] = useState(false);
  useEffect(() => { setZadani(slug ?? ""); }, [slug]);

  const adresa = upravAdresuServisu(zadani);
  const chyba = chybaAdresyServisu(adresa);
  const zmeneno = adresa !== (slug ?? "");

  const uloz = async () => {
    if (!activeServiceId || !supabase || chybaNacteni) return;
    if (chyba) { showToast(chyba, "error"); return; }
    if (slug && !adresa && !await zeptejSe("Smazat adresu servisu? Ceník, formulář objednávky, rezervace i sklad na vašem webu přestanou fungovat.")) return;
    if (slug && adresa && !await zeptejSe(`Změnit adresu z „${slug}“ na „${adresa}“? Kód, který už máte vložený na webu, přestane fungovat – vložte ho tam znovu.`)) return;
    setUkladam(true);
    const { data: zmenene, error } = await (supabase.from("services") as never as { update: (v: unknown) => { eq: (a: string, b: string) => { select: (s: string) => Promise<{ data: unknown[] | null; error: { message: string } | null }> } } })
      .update({ public_slug: adresa || null }).eq("id", activeServiceId).select("id");
    setUkladam(false);
    if (error) {
      showToast("Adresu se nepodařilo uložit – nejspíš ji už používá jiný servis.", "error");
      return;
    }
    if (!zmenene?.length) {
      showToast("Změna se neuložila – nemáte k ní oprávnění, nebo je servis jen pro čtení.", "error");
      return;
    }
    onSlug(adresa || null);
    showToast("Adresa uložena", "success");
  };

  return (
    <Card>
      <HlavickaKarty
        title="Adresa servisu"
        description="Krátký název bez mezer, podle kterého váš web najde právě váš servis. Stejný pro formulář objednávky, rezervace, ceník, sklad i API."
        right={slug ? <Stav druh="ok">Nastaveno</Stav> : <Stav druh="pozor">Nevyplněno</Stav>}
      />
      {chybaNacteni ? (
        <p style={{ ...stylPopis, color: stylChyba }}>Adresu se nepodařilo načíst – měnit ji teď nejde, ať se omylem nezruší.</p>
      ) : (
        <div data-tour="api-adresa" style={{ display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              className="ui-input"
              aria-label="Adresa servisu"
              value={zadani}
              onChange={(e) => setZadani(e.target.value)}
              placeholder="nazev-servisu"
              spellCheck={false}
              maxLength={50}
              style={{ maxWidth: 280 }}
            />
            <Tlacitko onClick={() => void uloz()} disabled={ukladam || !zmeneno || !!chyba} hlavni>{ukladam ? "Ukládám…" : "Uložit adresu"}</Tlacitko>
          </div>
          {chyba && zadani.trim() ? (
            <span role="alert" style={{ fontSize: 12, color: stylChyba }}>{chyba}</span>
          ) : (
            <span style={{ fontSize: 12, color: "var(--muted)" }}>Malá písmena, číslice a pomlčky, např. „servis-brno“.</span>
          )}
          {!slug && (
            <span role="alert" style={{ fontSize: 13, color: stylChyba }}>Bez adresy se ceník, formulář, rezervace ani sklad na web nedostanou.</span>
          )}
        </div>
      )}
    </Card>
  );
}
