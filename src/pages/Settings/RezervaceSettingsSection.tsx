import { useCallback, useEffect, useRef, useState } from "react";
import { Advanced, Button, Card, SettingRow, SettingRows, Switch } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { kodRezervace } from "../../lib/webKody";
import { useEntitlements } from "../../hooks/useEntitlements";
import { nactiServiceConfig, ulozZmenuCasti } from "../../lib/serviceSettingsSync";
import { MAX_ZAVRENYCH_OBDOBI, zavrenoZConfigu } from "../../../supabase/functions/_shared/rezervaceTermin";
import { VYCHOZI_NASTAVENI_REZERVACI, nastaveniRezervaciZConfigu, souhrnDnu, type NastaveniRezervaci } from "../../lib/rezervace";
import { zkopirovat } from "../../lib/schranka";
import { PODSEKCE_ADRESY_SERVISU, otevriNastaveni } from "../../lib/adresaServisu";

/**
 * Nastavení → Komunikace se zákazníkem → Online rezervace.
 *
 * Formulář na web servisu je součástí každého tarifu – přivádí zákazníky
 * a nestojí nic. Výběr opravy z ceníku s předběžnou cenou potřebuje modul
 * veřejného API (ceník jde ven přes něj); bez něj formulář funguje s volným
 * textem. Adresa servisu (slug) je společná s veřejným API a mění se jen
 * v Jobi Web a API – tady se jen ukazuje.
 *
 * Rozvržení: stav nahoře, pod ním části Kdy máte otevřeno / Co dostane
 * zákazník / Na váš web (náhled schválený majitelem 10. 12. 2026).
 */
const DNY = ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"];
/** Dnešek v místním čase (YYYY-MM-DD) – pro výběr zavřených dnů. */
const dnesIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const datumCz = (iso: string) => {
  const [r, m, d] = iso.split("-").map(Number);
  return `${d}. ${m}. ${r}`;
};

export function RezervaceSettingsSection({ activeServiceId }: { activeServiceId: string | null }) {
  const { has } = useEntitlements(activeServiceId);
  const maCenik = has("rezervace_ceny") || has("api_catalog");
  const [nastaveni, setNastaveni] = useState<NastaveniRezervaci>(VYCHOZI_NASTAVENI_REZERVACI);
  const [slugUlozeny, setSlugUlozeny] = useState("");
  /* Nové zavřené období (dovolená) – ukládá se až tlačítkem Přidat. */
  const [noveOd, setNoveOd] = useState("");
  const [noveDo, setNoveDo] = useState("");
  const [nacitam, setNacitam] = useState(true);
  const [chybaNacteni, setChybaNacteni] = useState(false);

  /* Naposledy uložený stav: podle něj se pozná, co se změnilo. */
  const ulozene = useRef<NastaveniRezervaci>(VYCHOZI_NASTAVENI_REZERVACI);

  useEffect(() => {
    if (!activeServiceId || !supabase) {
      setNacitam(false);
      return;
    }
    let zruseno = false;
    void (async () => {
      const [nactene, sluzba] = await Promise.all([
        nactiServiceConfig(activeServiceId),
        (supabase!.from("services") as never as { select: (c: string) => { eq: (a: string, b: string) => { maybeSingle: () => Promise<{ data: { public_slug?: string | null } | null }> } } })
          .select("public_slug").eq("id", activeServiceId).maybeSingle(),
      ]);
      if (zruseno) return;
      if (nactene.stav === "chyba") {
        // Bez načteného nastavení by se uložila výchozí otevírací doba
        // a smazal ručně psaný úvodní text.
        setChybaNacteni(true);
        setNacitam(false);
        return;
      }
      setChybaNacteni(false);
      const zDb = nastaveniRezervaciZConfigu(nactene.stav === "ok" ? (nactene.config as any)?.rezervace : undefined);
      ulozene.current = zDb;
      setNastaveni(zDb);
      setSlugUlozeny(sluzba?.data?.public_slug ?? "");
      setNacitam(false);
    })();
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const uloz = useCallback(async (next: NastaveniRezervaci) => {
    setNastaveni(next);
    if (!activeServiceId) return;
    try {
      // Chyba se vrací, nevyhazuje – `catch` sám by ji minul.
      const r = await ulozZmenuCasti(activeServiceId, "rezervace", ulozene.current, next);
      if (r.error) throw new Error(r.error);
      if (!r.hodnota) return;
      const zapsane = nastaveniRezervaciZConfigu(r.hodnota);
      ulozene.current = zapsane;
      setNastaveni((ted) => (ted === next ? zapsane : ted));
    } catch (e) {
      console.error("[Rezervace] uložení selhalo", e);
      showToast("Nastavení se nepodařilo uložit", "error");
    }
  }, [activeServiceId]);

  const zkopiruj = async (text: string) => {
    try {
      if (!(await zkopirovat(text))) throw new Error("Zápis do schránky se nepovedl");
      showToast("Zkopírováno", "success");
    } catch {
      showToast("Kopírování se nepodařilo, označte text ručně.", "error");
    }
  };

  if (nacitam) return <div style={{ color: "var(--muted)" }}>Načítám…</div>;
  if (chybaNacteni) {
    return (
      <div style={{ color: "var(--danger, #dc2626)" }}>
        Nastavení rezervací se nepodařilo načíst. Zkuste to za chvíli – měnit ho teď nejde, uložila by se výchozí otevírací doba.
      </div>
    );
  }

  const input: React.CSSProperties = { width: "auto" };
  const kod = kodRezervace(slugUlozeny);
  const souhrnOtevreno = nastaveni.dny.length === 0
    ? "Není vybraný žádný den"
    : `Otevřeno ${souhrnDnu(nastaveni.dny)} ${nastaveni.od}–${nastaveni.do}`;
  const chybaCasu = nastaveni.dny.length === 0 || nastaveni.od >= nastaveni.do;

  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <Card>
        <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>Online rezervace</div>
        <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)", margin: "2px 0 var(--space-3)", lineHeight: 1.5 }}>
          Formulář na váš web, ve kterém si zákazník vybere termín. Rezervace přistane v Kalendáři.
        </div>
        <SettingRows>
          <SettingRow
            clickable
            dataTour="settings-rezervace-zapnout"
            label="Přijímat rezervace z webu"
            description={nastaveni.zapnuto
              ? `Zapnuto · ${souhrnOtevreno}. Rezervaci v Kalendáři potvrdíte, přesunete nebo z ní jedním kliknutím založíte zakázku. Na e-mail firmy přijde upozornění.`
              : "Vypnuto. Rezervaci v Kalendáři potvrdíte, přesunete nebo z ní jedním kliknutím založíte zakázku. Na e-mail firmy přijde upozornění."}
            control={<Switch checked={nastaveni.zapnuto} onChange={(e) => void uloz({ ...nastaveni, zapnuto: e.target.checked })} />}
          />
        </SettingRows>
      </Card>

      {nastaveni.zapnuto && (
        <>
          <Card>
            <div style={nadpisKarty}>Kdy máte otevřeno</div>
            <div style={{ display: "grid", gap: 14 }}>
              <div data-tour="settings-rezervace-dny" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                <span style={{ color: "var(--muted)", minWidth: 110 }}>Otevírací dny</span>
                {DNY.map((d, i) => {
                  const den = i + 1;
                  const aktivni = nastaveni.dny.includes(den);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={aktivni}
                      onClick={() => void uloz({ ...nastaveni, dny: aktivni ? nastaveni.dny.filter((x) => x !== den) : [...nastaveni.dny, den].sort() })}
                      style={{ padding: "4px 10px", borderRadius: 999, border: `1px solid ${aktivni ? "var(--accent)" : "var(--border)"}`, background: aktivni ? "var(--accent-soft)" : "transparent", color: aktivni ? "var(--accent)" : "var(--muted)", fontWeight: 700, fontSize: 12, cursor: "pointer" }}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>

              <div data-tour="settings-rezervace-hodiny" style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
                <span style={{ color: "var(--muted)", minWidth: 110 }}>Hodiny</span>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  {/* Ukládá se až po opuštění pole: při psaní času odchází několik
                      zápisů za sebou a vyhrát může starší mezistav (např. „0:30“). */}
                  Od <input className="ui-input ui-input--sm" type="time" value={nastaveni.od} onChange={(e) => setNastaveni({ ...nastaveni, od: e.target.value || nastaveni.od })} onBlur={() => void uloz(nastaveni)} style={input} />
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  Do <input className="ui-input ui-input--sm" type="time" value={nastaveni.do} onChange={(e) => setNastaveni({ ...nastaveni, do: e.target.value || nastaveni.do })} onBlur={() => void uloz(nastaveni)} style={input} />
                </label>
                <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  termíny po
                  <select className="ui-input ui-input--sm" value={nastaveni.krokMin} onChange={(e) => void uloz({ ...nastaveni, krokMin: Number(e.target.value) })} style={input}>
                    {[15, 30, 60].map((k) => <option key={k} value={k}>{k} min</option>)}
                  </select>
                </label>
              </div>

              {chybaCasu && (
                <div role="alert" style={{ fontSize: 13, color: "#dc2626" }}>
                  {nastaveni.dny.length === 0
                    ? "Není vybraný žádný otevřený den – zákazník ve formuláři nebude mít z čeho vybrat."
                    : "Čas „Od“ musí být dřív než „Do“, jinak formulář nenabídne žádný čas."}
                </div>
              )}

              <div data-tour="settings-rezervace-zavreno" style={{ display: "grid", gap: 8, fontSize: 13 }}>
                <SettingRows>
                  <SettingRow
                    clickable
                    label="O státních svátcích zavřeno"
                    description="Nový rok, Velikonoce, Vánoce…"
                    control={<Switch checked={nastaveni.svatky} onChange={(e) => void uloz({ ...nastaveni, svatky: e.target.checked })} />}
                  />
                </SettingRows>
                <div>
                  <div style={{ fontWeight: 700, color: "var(--text)" }}>Zavřeno navíc</div>
                  <div style={{ color: "var(--muted)", fontSize: 12 }}>Dovolená, inventura. Tyto dny formulář nenabídne.</div>
                </div>
                {nastaveni.zavreno.length > 0 && (
                  <ul aria-label="Zavřené dny" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {nastaveni.zavreno.map((z) => {
                      const text = z.od === z.do ? datumCz(z.od) : `${datumCz(z.od)} – ${datumCz(z.do)}`;
                      const minule = z.do < dnesIso();
                      return (
                        <li key={`${z.od}-${z.do}`} style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 4px 3px 10px", borderRadius: 999, border: "1px solid var(--border)", color: minule ? "var(--muted)" : "var(--text)" }}>
                          {text}
                          <button
                            type="button"
                            aria-label={`Odebrat zavřeno ${text}`}
                            onClick={() => void uloz({ ...nastaveni, zavreno: nastaveni.zavreno.filter((x) => x !== z) })}
                            style={{ border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer", fontSize: 15, lineHeight: 1, padding: "0 4px" }}
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    Od <input className="ui-input ui-input--sm" type="date" value={noveOd} min={dnesIso()} onChange={(e) => { setNoveOd(e.target.value); if (!noveDo || noveDo < e.target.value) setNoveDo(e.target.value); }} style={input} />
                  </label>
                  <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    Do <input className="ui-input ui-input--sm" type="date" value={noveDo} min={noveOd || dnesIso()} onChange={(e) => setNoveDo(e.target.value)} style={input} />
                  </label>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={!noveOd || nastaveni.zavreno.length >= MAX_ZAVRENYCH_OBDOBI}
                    onClick={() => {
                      const doo = noveDo && noveDo >= noveOd ? noveDo : noveOd;
                      // Stejná očista jako na serveru (platná data, nejvýš rok, seřazeno).
                      const zavreno = zavrenoZConfigu([...nastaveni.zavreno, { od: noveOd, do: doo }]);
                      if (zavreno.length === nastaveni.zavreno.length) {
                        showToast("Období nejde přidat – nejvýš rok dlouhé a nejvýš 30 období.", "error");
                        return;
                      }
                      void uloz({ ...nastaveni, zavreno });
                      setNoveOd("");
                      setNoveDo("");
                    }}
                  >
                    Přidat zavřeno
                  </Button>
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <div style={nadpisKarty}>Co dostane zákazník</div>
            <SettingRows>
              <SettingRow
                label="Potvrzení, že rezervace dorazila"
                description="E-mailem hned po odeslání, s odkazem na změnu termínu nebo zrušení. Posílá se, když zákazník vyplní e-mail."
                control={<span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>Vždy</span>}
              />
              <SettingRow
                clickable
                dataTour="settings-rezervace-pripominka"
                label="Připomínka den předem"
                description="E-mailem, jen potvrzeným rezervacím, ráno den předem. V e-mailu je odkaz na změnu termínu nebo zrušení – změnu uvidíte v Kalendáři a přijde vám e-mail."
                control={<Switch checked={nastaveni.pripominka} onChange={(e) => void uloz({ ...nastaveni, pripominka: e.target.checked, pripominkaSms: e.target.checked && nastaveni.pripominkaSms })} />}
              />
              {nastaveni.pripominka && has("sms") && (
                <SettingRow
                  clickable
                  label="…a také SMS"
                  description="Jen zákazníkům se souhlasem se servisními SMS; čerpá z balíčku."
                  control={<Switch checked={nastaveni.pripominkaSms} onChange={(e) => void uloz({ ...nastaveni, pripominkaSms: e.target.checked })} />}
                />
              )}
              <SettingRow
                label="Text nad formulářem"
                description="Nepovinné, například že je rezervace nezávazná."
                control={
                  <input className="ui-input ui-input--sm"
                    type="text"
                    aria-label="Text nad formulářem"
                    defaultValue={nastaveni.uvod}
                    onBlur={(e) => { if (e.target.value !== nastaveni.uvod) void uloz({ ...nastaveni, uvod: e.target.value.slice(0, 400) }); }}
                    placeholder="např. Rezervace je nezávazná, ozveme se s potvrzením."
                    style={{ width: 320, maxWidth: "100%" }}
                  />
                }
              />
            </SettingRows>
          </Card>

          <Card>
            <div style={nadpisKarty}>Na váš web</div>
            <div data-tour="settings-rezervace-adresa" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 13, marginBottom: 10 }}>
              <span>
                Adresa servisu: <strong style={{ color: "var(--text)" }}>{slugUlozeny || "nevyplněná"}</strong>
                <span style={{ color: "var(--muted)" }}> · stejná pro rezervace, formulář objednávky a ceník</span>
              </span>
              <Button size="sm" variant="ghost" onClick={() => otevriNastaveni(PODSEKCE_ADRESY_SERVISU)}>
                {slugUlozeny ? "Změnit v Jobi Web a API" : "Nastavit v Jobi Web a API"}
              </Button>
            </div>
            {!slugUlozeny && <div role="alert" style={{ fontSize: 13, color: "#dc2626", marginBottom: 10 }}>Bez adresy servisu formulář nebude fungovat – nastavte ji v Jobi Web a API.</div>}

            <div data-tour="settings-rezervace-kod">
              <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 6 }}>Vložte na web tam, kde má formulář být:</div>
              <code style={{ display: "block", padding: 10, borderRadius: 8, background: "var(--panel-2)", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{kod}</code>
              <div style={{ marginTop: 8 }}>
                <Button size="sm" variant="soft" onClick={() => void zkopiruj(kod)}>Kopírovat kód</Button>
              </div>
            </div>

            <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6, margin: "10px 0 0" }}>
              {maCenik
                ? "Formulář nabídne model a opravu z vašeho ceníku i s předběžnou cenou a délkou opravy."
                : "Zákazník popíše závadu vlastními slovy. S jobi Webem formulář nabídne opravy z ceníku s cenou a délkou opravy."}
            </p>
            <div style={{ marginTop: 8 }}>
              <Advanced label="Pro webaře">
                <p style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.6, margin: "8px 0 0" }}>
                  Ochrana proti robotům (ověření Cloudflare Turnstile) a limity – 10 rezervací za hodinu z jedné adresy,
                  100 za den na servis – jsou součástí. Pokud má váš web přísnou bezpečnostní politiku (CSP),
                  povolte v ní skript a rámy z appjobi.com.
                </p>
              </Advanced>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

const nadpisKarty: React.CSSProperties = { fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)", marginBottom: "var(--space-3)" };

