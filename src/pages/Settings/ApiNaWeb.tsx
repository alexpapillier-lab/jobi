import { useCallback, useRef, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import { Advanced, Card, Switch } from "../../components/ui";
import { mergeServiceConfig } from "../../lib/serviceSettingsSync";
import { nastaveniFormulare, type NastaveniFormulare } from "../../../supabase/functions/_shared/objednavky";
import { otevriNastaveni } from "../../lib/adresaServisu";
import { VEREJNE_API, kodCeniku, kodFormulare, kodRezervace } from "../../lib/webKody";
import { HlavickaKarty, KodKeZkopirovani, Stav, Tlacitko, stylChyba, stylKod, stylPopis } from "./apiNastaveniUi";
import { tr } from "../../i18n/preklad";
import { Tr } from "../../i18n/Tr";

export type Rezim = "hidden" | "boolean" | "exact";

/**
 * Jobi Web a API → Na váš web: hotové prvky pro web servisu bez programování.
 * Formulář objednávky opravy, online rezervace (nastavení zůstává
 * v Komunikace se zákazníkem → Online rezervace), ceník oprav a sklad.
 */
export function ApiNaWeb(p: {
  activeServiceId: string | null;
  slug: string | null;
  onNastavitAdresu: () => void;
  maCenik: boolean;
  maFormular: boolean;
  maSklad: boolean;
  config: Record<string, unknown> | null;
  onConfig: (c: Record<string, unknown> | null) => void;
  rezim: Rezim;
  onRezim: (r: Rezim) => void;
}) {
  const bezAdresy = !p.slug && (
    <div role="alert" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13, color: stylChyba }}>
      {tr("Kód bude fungovat až s adresou servisu.")}
      <Tlacitko onClick={p.onNastavitAdresu}>{tr("Nastavit adresu")}</Tlacitko>
    </div>
  );
  const rezervaceZapnute = ((p.config?.rezervace as { zapnuto?: boolean } | undefined)?.zapnuto) === true;

  return (
    <>
      {p.maFormular
        ? <FormularObjednavky activeServiceId={p.activeServiceId} slug={p.slug} config={p.config} onConfig={p.onConfig} bezAdresy={bezAdresy} />
        : <MimoTarif nazev={tr("Formulář objednávky opravy")} popis={tr("Zákazník na vašem webu vyplní zařízení a závadu, objednávka přistane v Zakázkách.")} />}

      <Card>
        <div data-tour="api-rezervace">
          <HlavickaKarty
            title={tr("Online rezervace termínu")}
            description={tr("Zákazník si na webu vybere opravu a volný termín, rezervace přijde do Kalendáře.")}
            right={rezervaceZapnute ? <Stav druh="ok">{tr("Zapnuto")}</Stav> : <Stav druh="vypnuto">{tr("Nenastaveno")}</Stav>}
          />
          <p style={stylPopis}>
            {tr("Otevírací dobu, připomínky a zavřené dny nastavíte v Komunikace se zákazníkem → Online rezervace.")}
          </p>
          <div style={{ marginBottom: rezervaceZapnute ? 12 : 0 }}>
            <Tlacitko onClick={() => otevriNastaveni("orders_rezervace")}>{rezervaceZapnute ? tr("Upravit rezervace") : tr("Nastavit rezervace")}</Tlacitko>
          </div>
          {rezervaceZapnute && (p.slug ? <KodKeZkopirovani kod={kodRezervace(p.slug)} /> : bezAdresy)}
        </div>
      </Card>

      {p.maCenik
        ? <CenikNaWeb slug={p.slug} bezAdresy={bezAdresy} />
        : <MimoTarif nazev={tr("Ceník oprav na web")} popis={tr("Tabulka cen podle typu zařízení a modelu, která se na webu aktualizuje sama.")} />}

      <SkladNaWeb activeServiceId={p.activeServiceId} slug={p.slug} maSklad={p.maSklad} rezim={p.rezim} onRezim={p.onRezim} bezAdresy={bezAdresy} />
    </>
  );
}

function MimoTarif({ nazev, popis }: { nazev: string; popis: string }) {
  return (
    <Card>
      <HlavickaKarty title={nazev} description={popis} right={<Stav druh="vypnuto">{tr("Není ve vašem tarifu")}</Stav>} />
      <Tlacitko onClick={() => otevriNastaveni("service_subscription")}>{tr("Předplatné")}</Tlacitko>
    </Card>
  );
}

function FormularObjednavky({ activeServiceId, slug, config, onConfig, bezAdresy }: {
  activeServiceId: string | null;
  slug: string | null;
  config: Record<string, unknown> | null;
  onConfig: (c: Record<string, unknown> | null) => void;
  bezAdresy: React.ReactNode;
}) {
  /* service_settings.config.objednavky.formular. Bez načteného nastavení
     se nic neukládá (přepsalo by úvodní text). */
  const [formular, setFormular] = useState<NastaveniFormulare | null>(() =>
    config ? nastaveniFormulare((config.objednavky as Record<string, unknown> | undefined)?.formular) : null);
  const akcentCasovac = useRef<number | undefined>(undefined);

  const ulozFormular = useCallback(async (dalsi: NastaveniFormulare) => {
    if (!activeServiceId || !config) return;
    if (dalsi.podminkyUrl && !/^https:\/\/\S+$/i.test(dalsi.podminkyUrl)) {
      showToast(tr("Odkaz na podmínky musí začínat https://"), "error");
      return;
    }
    setFormular(dalsi);
    const objednavky = (config.objednavky as Record<string, unknown> | undefined) ?? {};
    const r = await mergeServiceConfig(activeServiceId, { objednavky: { ...objednavky, formular: dalsi } } as never);
    if (r.error) { showToast(tr("Nastavení formuláře se nepodařilo uložit: {error}", { error: r.error }), "error"); return; }
    onConfig({ ...config, objednavky: { ...objednavky, formular: dalsi } });
  }, [activeServiceId, config, onConfig]);

  return (
    <Card>
      <div data-tour="api-objednavky-formular">
        <HlavickaKarty
          title={tr("Formulář objednávky opravy")}
          description={<Tr t="Zákazník na vašem webu vyplní zařízení (s výběrem z vašeho ceníku), závadu a jestli zařízení přinese, nebo pošle. Objednávka přistane v <strong>Zakázkách → Příchozí objednávky</strong>; po doručení z ní jedním klikem založíte zakázku." strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} />}
          right={formular ? (formular.zapnuto ? <Stav druh="ok">{tr("Zapnuto")}</Stav> : <Stav druh="vypnuto">{tr("Vypnuto")}</Stav>) : null}
        />
        {!formular ? (
          <p style={{ ...stylPopis, color: stylChyba }}>{tr("Nastavení formuláře se nepodařilo načíst – měnit ho teď nejde.")}</p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
              <Switch checked={formular.zapnuto} onChange={(e) => void ulozFormular({ ...formular, zapnuto: e.target.checked })} />
              <span style={{ color: "var(--text)", fontWeight: 700 }}>{tr("Formulář je zapnutý")}</span>
            </label>
            {formular.zapnuto && (
              <>
                <div style={{ display: "grid", gap: 8 }}>
                  <textarea className="ui-input"
                    aria-label={tr("Úvodní text nad formulářem")}
                    placeholder={tr("Úvodní text nad formulářem (nepovinné)")}
                    defaultValue={formular.uvod}
                    maxLength={400}
                    onBlur={(e) => { if (e.target.value.trim() !== formular.uvod) void ulozFormular({ ...formular, uvod: e.target.value.trim() }); }}
                    style={{ minHeight: 60, fontFamily: "inherit" }}
                  />
                  <input className="ui-input"
                    aria-label={tr("Odkaz na obchodní podmínky")}
                    placeholder={tr("Odkaz na obchodní podmínky (https://…, nepovinné)")}
                    defaultValue={formular.podminkyUrl ?? ""}
                    maxLength={500}
                    onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== formular.podminkyUrl) void ulozFormular({ ...formular, podminkyUrl: v }); }}
                  />
                  <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, cursor: "pointer" }}>
                    <Switch checked={formular.potvrzeni} onChange={(e) => void ulozFormular({ ...formular, potvrzeni: e.target.checked })} />
                    <span>
                      <span style={{ color: "var(--text)", fontWeight: 700 }}>{tr("Poslat zákazníkovi potvrzení e-mailem")}</span>
                      <span style={{ ...stylPopis, display: "block", margin: "2px 0 0" }}>
                        {tr("Když zákazník vyplní e-mail, přijde mu číslo objednávky, oprava z ceníku a váš kontakt. Text, který do formuláře napsal, v e-mailu není.")}
                      </span>
                    </span>
                  </label>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
                    <label htmlFor="formular-akcent" style={{ color: "var(--text)" }}>{tr("Barva tlačítek")}</label>
                    <input id="formular-akcent" type="color"
                      value={formular.akcent ?? "#0e7c86"}
                      onChange={(e) => {
                        // Výběr barvy posílá změny průběžně – uloží se až po chvíli klidu.
                        const dalsi = { ...formular, akcent: e.target.value.toLowerCase() };
                        setFormular(dalsi);
                        window.clearTimeout(akcentCasovac.current);
                        akcentCasovac.current = window.setTimeout(() => void ulozFormular(dalsi), 700);
                      }}
                      style={{ width: 44, height: 30, padding: 0, border: "1px solid var(--border)", borderRadius: 6, background: "transparent", cursor: "pointer" }}
                    />
                    {formular.akcent && <Tlacitko onClick={() => void ulozFormular({ ...formular, akcent: null })}>{tr("Výchozí")}</Tlacitko>}
                    <span style={{ ...stylPopis, margin: 0 }}>{tr("Písmo i světlý/tmavý vzhled se přizpůsobí samy.")}</span>
                  </div>
                </div>
                {slug ? (
                  <>
                    <div style={{ fontSize: 13, color: "var(--muted)" }}>{tr("Zkopírujte kód a vložte ho na stránku webu, kde má formulář být:")}</div>
                    <KodKeZkopirovani kod={kodFormulare(slug)} />
                    <p style={{ ...stylPopis, margin: 0 }}>
                      {tr("Máte na stejné stránce i ceník z jobi? Tlačítko Objednat u opravy v ceníku formulář rovnou předvyplní. Zaškrtnutý souhlas s podmínkami se uloží jako elektronické odsouhlasení a vytiskne se na zakázkovém listu.")}
                    </p>
                  </>
                ) : bezAdresy}
              </>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Vyzkoušení veřejné adresy – vždy čerstvě, mimo paměť prohlížeče. */
function useVyzkouset() {
  const [test, setTest] = useState<{ stav: number; telo: string; zCache: boolean } | null>(null);
  const [testuji, setTestuji] = useState(false);
  /* Odpověď má max-age=300, takže obyčejný fetch by po skrytí modelu ještě
     pět minut ukazoval starý ceník z paměti prohlížeče. `reload` obejde
     paměť a pošle Cache-Control: no-cache, na který Worker odpoví z původu
     a uloženou odpověď nahradí. */
  const vyzkousej = useCallback(async (adresa: string) => {
    setTestuji(true);
    try {
      const r = await fetch(adresa, { cache: "reload" });
      const t = await r.text();
      setTest({ stav: r.status, telo: t.slice(0, 1200), zCache: r.headers.get("x-jobi-cache") === "HIT" });
    } catch (e) {
      setTest({ stav: 0, telo: String(e), zCache: false });
    } finally {
      setTestuji(false);
    }
  }, []);
  return { test, testuji, vyzkousej };
}

export function VysledekZkousky({ test, co }: { test: { stav: number; telo: string; zCache: boolean } | null; co: "cenik" | "sklad" }) {
  if (!test) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 12, color: test.stav === 200 ? "var(--accent-pismo, var(--accent))" : stylChyba, marginBottom: 4 }}>
        {tr("Odpověď {stav}", { stav: test.stav })}
        {test.stav === 404 && ` – ${co === "cenik" ? tr("servis s touhle adresou nemá zapnutý ceník, nebo adresa nesedí") : tr("servis s touhle adresou nemá zapnutý modul skladu, nebo adresa nesedí")}`}
        {test.zCache && ` – ${tr("z mezipaměti, změny z posledních minut v ní ještě nemusí být")}`}
      </div>
      <pre style={{ ...stylKod, maxHeight: 220, overflowY: "auto" }}>{test.telo}</pre>
    </div>
  );
}

function CenikNaWeb({ slug, bezAdresy }: { slug: string | null; bezAdresy: React.ReactNode }) {
  const { test, testuji, vyzkousej } = useVyzkouset();
  const adresa = slug ? `${VEREJNE_API}/catalog?service=${slug}` : null;
  return (
    <Card>
      <div data-tour="api-cenik">
        <HlavickaKarty
          title={tr("Ceník oprav na web")}
          description={tr("Zákazník vybere typ zařízení a model a uvidí opravy s cenou a dobou opravy. Když změníte cenu v jobi, na webu se změní do 5 minut.")}
          right={slug ? <Stav druh="ok">{tr("Zapnuto")}</Stav> : <Stav druh="pozor">{tr("Chybí adresa servisu")}</Stav>}
        />
        {slug && adresa ? (
          <>
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>{tr("Vložte na web tam, kde má ceník být:")}</div>
            <KodKeZkopirovani
              kod={kodCeniku(slug)}
              dalsi={<Tlacitko onClick={() => void vyzkousej(adresa)} disabled={testuji}>{testuji ? tr("Zkouším…") : tr("Vyzkoušet")}</Tlacitko>}
            />
            <VysledekZkousky test={test} co="cenik" />
          </>
        ) : bezAdresy}
        <div style={{ marginTop: 10 }}>
          <Advanced label={tr("Co se na web dostane a co ne")}>
            <p style={{ ...stylPopis, marginTop: 8 }}>
              {tr("Ven jde: typy zařízení, značky, modely, opravy, cena (s DPH i bez DPH podle nastavení ve Fakturaci a DPH) a odhad délky opravy. Nikdy: náklady na opravu (vaše marže), interní poznámky a skryté položky.")}
            </p>
            <p style={{ ...stylPopis, margin: 0 }}>
              {tr("U každé značky, kategorie, modelu i opravy jde v Zařízeních zvlášť určit, jestli se posílá ven. Skrytá značka skryje i všechno pod sebou.")}
            </p>
          </Advanced>
        </div>
      </div>
    </Card>
  );
}

function SkladNaWeb({ activeServiceId, slug, maSklad, rezim, onRezim, bezAdresy }: {
  activeServiceId: string | null;
  slug: string | null;
  maSklad: boolean;
  rezim: Rezim;
  onRezim: (r: Rezim) => void;
  bezAdresy: React.ReactNode;
}) {
  const { test, testuji, vyzkousej } = useVyzkouset();
  const adresa = slug ? `${VEREJNE_API}/inventory?service=${slug}` : null;

  /* Režim dostupnosti si mění servis sám – sloupcový GRANT na
     inventory_availability_mode je v migraci 20260902250000. */
  const ulozRezim = async (novy: Rezim) => {
    if (!activeServiceId || !supabase) return;
    const puvodni = rezim;
    onRezim(novy);
    const { data: zmenene, error } = await (supabase.from("services") as never as { update: (v: unknown) => { eq: (a: string, b: string) => { select: (s: string) => Promise<{ data: unknown[] | null; error: { message: string } | null }> } } })
      .update({ inventory_availability_mode: novy })
      .eq("id", activeServiceId)
      .select("id");
    if (error || !zmenene?.length) {
      onRezim(puvodni);
      showToast(error ? tr("Režim se nepodařilo uložit: ") + error.message : tr("Změna se neuložila – nemáte k ní oprávnění, nebo je servis jen pro čtení."), "error");
    } else {
      showToast(tr("Uloženo"), "success");
    }
  };

  if (!maSklad) {
    return (
      <Card>
        <HlavickaKarty title={tr("Sklad na web / do e-shopu")} description={tr("Produkty a příslušenství s cenou a dostupností.")} right={<Stav druh="vypnuto">{tr("Součást doplňku API")}</Stav>} />
        <Tlacitko onClick={() => otevriNastaveni("service_subscription")}>{tr("Předplatné")}</Tlacitko>
      </Card>
    );
  }

  return (
    <Card>
      <div data-tour="api-sklad">
        <HlavickaKarty
          title={tr("Sklad na web / do e-shopu")}
          description={tr("Produkty a příslušenství s cenou a dostupností. Načítá ho váš web nebo e-shop – kód pro vložení pro sklad není, potřebuje programátora.")}
          right={<Stav druh="ok">{tr("Zapnuto")}</Stav>}
        />
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>{tr("Kolik o skladu prozradit")}</div>
        <div role="radiogroup" aria-label={tr("Kolik o skladu prozradit")} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, marginBottom: 12 }}>
          {([
            ["boolean", tr("Skladem / není skladem"), tr("Web se dozví jen to, jestli položku máte. Doporučeno.")],
            ["exact", tr("Přesný počet kusů"), tr("Konkurence uvidí, co a kolik máte.")],
            ["hidden", tr("Dostupnost neposílat"), tr("Ceny a popisy ano, dostupnost ne.")],
          ] as [Rezim, string, string][]).map(([hodnota, nazev, vysvetleni]) => (
            <label
              key={hodnota}
              style={{
                display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer",
                padding: "10px 12px", borderRadius: 10,
                border: `1px solid ${rezim === hodnota ? "var(--accent)" : "var(--border)"}`,
                background: rezim === hodnota ? "var(--accent-soft)" : "transparent",
              }}
            >
              <input type="radio" name="rezim-dostupnosti" checked={rezim === hodnota} onChange={() => void ulozRezim(hodnota)} style={{ marginTop: 3 }} />
              <span>
                <span style={{ display: "block", fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{nazev}</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>{vysvetleni}</span>
              </span>
            </label>
          ))}
        </div>
        {slug && adresa ? (
          <>
            <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>{tr("Adresa pro programátora (bez klíče, jen to, co jste nechali zobrazit):")}</div>
            <KodKeZkopirovani
              kod={adresa}
              popisek={tr("Kopírovat adresu")}
              dalsi={<Tlacitko onClick={() => void vyzkousej(adresa)} disabled={testuji}>{testuji ? tr("Zkouším…") : tr("Vyzkoušet")}</Tlacitko>}
            />
            <VysledekZkousky test={test} co="sklad" />
          </>
        ) : bezAdresy}
        <div style={{ marginTop: 10 }}>
          <Advanced label={tr("Co se na web dostane a co ne")}>
            <p style={{ ...stylPopis, marginTop: 8 }}>
              {tr("Kategorie a produkty – název, popis, katalogové číslo, obrázek a cena (s DPH i bez DPH). Podle volby výše i dostupnost. Nikdy: počty kusů (pokud nezvolíte přesný počet), nákupní ceny, vazby produktů na opravy a skryté položky – skrytí přepínáte ve Skladu štítkem u položky.")}
            </p>
          </Advanced>
        </div>
      </div>
    </Card>
  );
}
