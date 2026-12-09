import { useCallback, useEffect, useState } from "react";
import { Card, Button } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { supabase, supabaseUrl } from "../../lib/supabaseClient";
import { useEntitlements } from "../../hooks/useEntitlements";
import { nactiServiceConfig, mergeServiceConfig } from "../../lib/serviceSettingsSync";
import { MAX_ZAVRENYCH_OBDOBI, zavrenoZConfigu } from "../../../supabase/functions/_shared/rezervaceTermin";
import { VYCHOZI_NASTAVENI_REZERVACI, nastaveniRezervaciZConfigu, type NastaveniRezervaci } from "../../lib/rezervace";
import { zkopirovat } from "../../lib/schranka";

/**
 * Nastavení → Komunikace se zákazníkem → Online rezervace.
 *
 * Formulář na web servisu je součástí každého tarifu – přivádí zákazníky
 * a nestojí nic. Výběr opravy z ceníku s předběžnou cenou potřebuje modul
 * veřejného API (ceník jde ven přes něj); bez něj formulář funguje s volným
 * textem. Adresa servisu (slug) je společná s veřejným API.
 */
// Na produkci přes api.appjobi.com (Worker): adresa nezávislá na Supabase a
// skript z cache. Lokálně a ve stagingu přímo na edge funkci.
const SKRIPT = supabaseUrl?.includes("ijtvcgolsdsrquqbvjrz")
  ? "https://api.appjobi.com/v1/booking.js"
  : `${supabaseUrl}/functions/v1/public-booking/embed.js`;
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
  const [slug, setSlug] = useState("");
  const [slugUlozeny, setSlugUlozeny] = useState("");
  /* Nové zavřené období (dovolená) – ukládá se až tlačítkem Přidat. */
  const [noveOd, setNoveOd] = useState("");
  const [noveDo, setNoveDo] = useState("");
  const [nacitam, setNacitam] = useState(true);
  const [chybaNacteni, setChybaNacteni] = useState(false);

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
      setNastaveni(nastaveniRezervaciZConfigu(nactene.stav === "ok" ? (nactene.config as any)?.rezervace : undefined));
      const s = sluzba?.data?.public_slug ?? "";
      setSlug(s);
      setSlugUlozeny(s);
      setNacitam(false);
    })();
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const uloz = useCallback(async (next: NastaveniRezervaci) => {
    setNastaveni(next);
    if (!activeServiceId) return;
    try {
      // Chyba se vrací, nevyhazuje – `catch` sám by ji minul.
      const r = await mergeServiceConfig(activeServiceId, { rezervace: next });
      if (r.error) throw new Error(r.error);
    } catch (e) {
      console.error("[Rezervace] uložení selhalo", e);
      showToast("Nastavení se nepodařilo uložit", "error");
    }
  }, [activeServiceId]);

  const ulozSlug = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    const adresa = slug.trim().toLowerCase();
    if (adresa && !/^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])?$/.test(adresa)) {
      showToast("Adresa smí obsahovat jen malá písmena, číslice a pomlčky (2–50 znaků).", "error");
      return;
    }
    const { error } = await (supabase.from("services") as never as { update: (v: unknown) => { eq: (a: string, b: string) => Promise<{ error: unknown }> } })
      .update({ public_slug: adresa || null }).eq("id", activeServiceId);
    if (error) {
      showToast("Adresu se nepodařilo uložit – nejspíš ji už používá jiný servis.", "error");
      return;
    }
    setSlug(adresa);
    setSlugUlozeny(adresa);
    showToast("Adresa uložena", "success");
  }, [activeServiceId, slug]);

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
  const popis: React.CSSProperties = { fontSize: 13, color: "var(--muted)", lineHeight: 1.6, margin: "0 0 10px" };
  const kod = `<div id="jobi-rezervace"></div>\n<script src="${SKRIPT}?service=${slugUlozeny || "vase-adresa"}"></script>`;

  return (
    <Card>
      <div style={{ fontWeight: 800, fontSize: 15 }}>Online rezervace</div>
      <p style={{ ...popis, marginTop: 4 }}>
        Formulář na váš web: zákazník napíše, co má za zařízení, co je potřeba opravit a kdy chce přijít.
        Rezervace přistane v <strong style={{ color: "var(--text)" }}>Kalendáři</strong>, kde ji potvrdíte, přesunete
        nebo z ní jedním kliknutím založíte zakázku – zákazníkovi přitom rovnou pošlete e-mail (se souhlasem i SMS). Na e-mail firmy přijde upozornění o nové rezervaci.
      </p>

      <label data-tour="settings-rezervace-zapnout" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 12, cursor: "pointer" }}>
        <input type="checkbox" checked={nastaveni.zapnuto} onChange={(e) => void uloz({ ...nastaveni, zapnuto: e.target.checked })} />
        Přijímat rezervace z webu
      </label>

      {nastaveni.zapnuto && (
        <div style={{ display: "grid", gap: 12 }}>
          <label data-tour="settings-rezervace-adresa" style={{ display: "grid", gap: 4, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>Adresa servisu ve formuláři (stejná jako u veřejného API)</span>
            <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input className="ui-input ui-input--sm" type="text" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="nazev-servisu" style={{ ...input, minWidth: 220 }} />
              <Button size="sm" variant="soft" onClick={() => void ulozSlug()} disabled={slug.trim().toLowerCase() === slugUlozeny}>Uložit adresu</Button>
            </span>
          </label>
          {!slugUlozeny && <div role="alert" style={{ fontSize: 13, color: "#dc2626" }}>Bez adresy formulář nebude fungovat – vyplňte ji a uložte.</div>}

          <div data-tour="settings-rezervace-dny" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>Otevřeno:</span>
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
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {/* Ukládá se až po opuštění pole: při psaní času odchází několik
                  zápisů za sebou a vyhrát může starší mezistav (např. „0:30“). */}
              Od <input className="ui-input ui-input--sm" type="time" value={nastaveni.od} onChange={(e) => setNastaveni({ ...nastaveni, od: e.target.value || nastaveni.od })} onBlur={() => void uloz(nastaveni)} style={input} />
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              Do <input className="ui-input ui-input--sm" type="time" value={nastaveni.do} onChange={(e) => setNastaveni({ ...nastaveni, do: e.target.value || nastaveni.do })} onBlur={() => void uloz(nastaveni)} style={input} />
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              Krok
              <select className="ui-input ui-input--sm" value={nastaveni.krokMin} onChange={(e) => void uloz({ ...nastaveni, krokMin: Number(e.target.value) })} style={input}>
                {[15, 30, 60].map((k) => <option key={k} value={k}>{k} min</option>)}
              </select>
            </label>
          </div>

          {(nastaveni.dny.length === 0 || nastaveni.od >= nastaveni.do) && (
            <div role="alert" style={{ fontSize: 13, color: "#dc2626" }}>
              {nastaveni.dny.length === 0
                ? "Není vybraný žádný otevřený den – zákazník ve formuláři nebude mít z čeho vybrat."
                : "Čas „Od“ musí být dřív než „Do“, jinak formulář nenabídne žádný čas."}
            </div>
          )}

          <div data-tour="settings-rezervace-pripominka" style={{ display: "grid", gap: 6, fontSize: 13 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input type="checkbox" checked={nastaveni.pripominka} onChange={(e) => void uloz({ ...nastaveni, pripominka: e.target.checked, pripominkaSms: e.target.checked && nastaveni.pripominkaSms })} />
              Den před termínem poslat zákazníkovi připomínku e-mailem
            </label>
            {nastaveni.pripominka && has("sms") && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", marginLeft: 24 }}>
                <input type="checkbox" checked={nastaveni.pripominkaSms} onChange={(e) => void uloz({ ...nastaveni, pripominkaSms: e.target.checked })} />
                …a SMS (jen zákazníkům se souhlasem se servisními SMS; čerpá z balíčku)
              </label>
            )}
            <div style={{ color: "var(--muted)" }}>
              Jen potvrzeným rezervacím, ráno den předem. V e-mailu je odkaz, kterým si zákazník termín sám změní nebo rezervaci zruší – změnu uvidíte v Kalendáři a přijde vám e-mail.
            </div>
          </div>

          <div data-tour="settings-rezervace-zavreno" style={{ display: "grid", gap: 8, fontSize: 13 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input type="checkbox" checked={nastaveni.svatky} onChange={(e) => void uloz({ ...nastaveni, svatky: e.target.checked })} />
              O státních svátcích zavřeno (Nový rok, Velikonoce, Vánoce…)
            </label>
            <div style={{ color: "var(--muted)" }}>Zavřeno navíc – dovolená, inventura. Formulář tyto dny zákazníkům nenabídne.</div>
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

          <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
            <span style={{ color: "var(--muted)" }}>Text nad formulářem (nepovinné)</span>
            <input className="ui-input ui-input--sm"
              type="text"
              defaultValue={nastaveni.uvod}
              onBlur={(e) => { if (e.target.value !== nastaveni.uvod) void uloz({ ...nastaveni, uvod: e.target.value.slice(0, 400) }); }}
              placeholder="např. Rezervace je nezávazná, ozveme se s potvrzením."
              style={input}
            />
          </label>

          <div data-tour="settings-rezervace-kod">
            <div style={{ ...popis, marginBottom: 6 }}>Tohle vložte na svůj web tam, kde má formulář být:</div>
            <code style={{ display: "block", padding: 10, borderRadius: 8, background: "var(--panel-2)", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{kod}</code>
            <div style={{ marginTop: 8 }}>
              <Button size="sm" variant="soft" onClick={() => void zkopiruj(kod)}>Kopírovat kód</Button>
            </div>
          </div>

          <p style={popis}>
            {maCenik
              ? "Formulář nabídne model a opravu z vašeho ceníku i s předběžnou cenou a délkou opravy."
              : "Zákazník popíše závadu vlastními slovy. Výběr opravy z ceníku s cenou a délkou opravy přidá modul veřejného API (Nastavení → Firma → API)."}
            {" "}Ochrana proti robotům (ověření Cloudflare Turnstile) a limity – 10 rezervací za hodinu z jedné adresy, 100 za den na servis – jsou součástí. Pokud má váš web přísnou bezpečnostní politiku (CSP), povolte v ní rámy z appjobi.com.
          </p>
        </div>
      )}
    </Card>
  );
}
