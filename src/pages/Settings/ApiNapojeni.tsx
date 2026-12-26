import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import { Advanced, Card } from "../../components/ui";
import { VEREJNE_API } from "../../lib/webKody";
import { vetaServeru } from "../../lib/vetyServeru";
import { ApiFakturyNastaveni } from "./ApiFakturyNastaveni";
import { HlavickaKarty, volejSpravuTokenu, KodKeZkopirovani, OdkazTlacitko, Tlacitko, kdy, stylKod, stylPopis, zkopiruj } from "./apiNastaveniUi";
import { tr, trD, trN, trText, type TextKPrekladu } from "../../i18n/preklad";
import { cisloText } from "../../i18n/format";
import { Tr } from "../../i18n/Tr";

export type TokenRadek = {
  id: string;
  name: string;
  scopes: string[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

/** Oprávnění klíče: popisek a krátké vysvětlení pro majitele servisu. */
const OPRAVNENI: Record<string, { nazev: TextKPrekladu; popis: TextKPrekladu }> = {
  orders: { nazev: trText("Přijímat objednávky oprav z webu"), popis: trText("web pošle objednávku do Příchozích objednávek a zjistí její stav") },
  "catalog:write": { nazev: trText("Měnit ceny a časy oprav"), popis: trText("ceny, názvy a viditelnost oprav, značek a modelů") },
  "inventory:write": { nazev: trText("Měnit počty kusů a ceny produktů"), popis: trText("sklad – počty kusů, ceny a produkty") },
  "invoices:read": { nazev: trText("Číst faktury a stahovat PDF"), popis: trText("seznam, detail a PDF faktur – pro účetnictví") },
  "invoices:write": { nazev: trText("Vystavovat faktury a měnit jejich stav"), popis: trText("nová faktura, zaplaceno, storno; faktura z API je v detailu označená") },
};

const nazevOpravneni = (r: string) => (OPRAVNENI[r] ? trD(OPRAVNENI[r].nazev) : r);

/** 1 dotaz / 2–4 dotazy / 5+ dotazů. */
function dotazy(n: number) {
  return trN(n, "{pocet} dotaz", "{pocet} dotazy", "{pocet} dotazů", { pocet: cisloText(n) });
}

/**
 * Jobi Web a API → Napojení programů: pro webaře a programátory.
 * Klíče (tokeny) s oprávněními, faktury přes API, objednávky přes API,
 * čtení ceníku a skladu a zápis.
 */
export function ApiNapojeni(p: {
  activeServiceId: string | null;
  slug: string | null;
  maCenik: boolean;
  maSklad: boolean;
  maFakturyApi: boolean;
  tokeny: TokenRadek[];
  onTokeny: () => Promise<void> | void;
}) {
  return (
    <>
      <Card>
        <div data-tour="api-dokumentace">
          <HlavickaKarty title={tr("Jak to funguje")} />
          <ol style={{ margin: "0 0 12px", paddingLeft: 20, display: "grid", gap: 4, fontSize: 13, color: "var(--muted)", lineHeight: 1.6 }}>
            <li>{tr("Vytvořte klíč pro program (e-shop, web, účetnictví) a zaškrtněte, co smí.")}</li>
            <li>{tr("Pošlete klíč a odkaz na dokumentaci programátorovi. Klíč uvidíte jen jednou – nikomu jinému ho nedávejte.")}</li>
            <li>{tr("Až klíč nebude potřeba, odvolejte ho – program okamžitě ztratí přístup.")}</li>
          </ol>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <OdkazTlacitko href={`${VEREJNE_API}/docs`}>{tr("Otevřít dokumentaci API")}</OdkazTlacitko>
            <Tlacitko onClick={() => void zkopiruj(`${VEREJNE_API}/docs`)}>{tr("Kopírovat odkaz pro webaře")}</Tlacitko>
            <Tlacitko onClick={() => void zkopiruj(`${VEREJNE_API}/openapi.json`)}>{tr("Kopírovat strojový popis")}</Tlacitko>
          </div>
          <p style={{ ...stylPopis, margin: "8px 0 0", fontSize: 12 }}>
            <Tr t="Strojový popis (<code>openapi.json</code>) jde naimportovat do Postmanu nebo Insomnie a vygenerovat z něj klienta." code={(o) => <code>{o}</code>} />
          </p>
        </div>
      </Card>

      <Klice {...p} />

      {p.maFakturyApi && (
        <ApiFakturyNastaveni
          activeServiceId={p.activeServiceId}
          tokenyFaktur={p.tokeny.filter((t) => !t.revoked_at && t.scopes.some((r) => r.startsWith("invoices:"))).map((t) => t.name)}
        />
      )}

      {p.maCenik && <ObjednavkyPresApi tokeny={p.tokeny} />}

      <CteniAZapis activeServiceId={p.activeServiceId} slug={p.slug} maCenik={p.maCenik} maSklad={p.maSklad} />
    </>
  );
}

function Klice({ activeServiceId, maCenik, maSklad, maFakturyApi, tokeny, onTokeny }: {
  activeServiceId: string | null;
  maCenik: boolean;
  maSklad: boolean;
  maFakturyApi: boolean;
  tokeny: TokenRadek[];
  onTokeny: () => Promise<void> | void;
}) {
  const [novyNazev, setNovyNazev] = useState("");
  const [noveRozsahy, setNoveRozsahy] = useState<string[]>([]);
  const [vytvarim, setVytvarim] = useState(false);
  /* Token se ukáže jen tady a jen jednou – v databázi je od té chvíle
     už jen jeho otisk, takže znovu ho zobrazit nejde. */
  const [cerstvyToken, setCerstvyToken] = useState<string | null>(null);

  const rozsahy = ([] as string[])
    .concat(maCenik ? ["orders", "catalog:write"] : [])
    .concat(maSklad ? ["inventory:write"] : [])
    .concat(maFakturyApi ? ["invoices:read", "invoices:write"] : []);

  const vytvorToken = useCallback(async () => {
    if (!activeServiceId) return;
    setVytvarim(true);
    const { stav, data } = await volejSpravuTokenu({
      action: "create", serviceId: activeServiceId,
      name: novyNazev.trim(), scopes: noveRozsahy,
    });
    setVytvarim(false);
    if (stav !== 200) { showToast(vetaServeru(data.error) ?? tr("Token se nepodařilo vytvořit"), "error"); return; }
    setCerstvyToken(data.token);
    setNovyNazev("");
    setNoveRozsahy([]);
    void onTokeny();
  }, [activeServiceId, novyNazev, noveRozsahy, onTokeny]);

  const odvolejToken = useCallback(async (t: TokenRadek) => {
    if (!activeServiceId) return;
    const { stav, data } = await volejSpravuTokenu({ action: "revoke", serviceId: activeServiceId, tokenId: t.id });
    if (stav !== 200) { showToast(vetaServeru(data.error) ?? tr("Odvolání se nepodařilo"), "error"); return; }
    showToast(tr("Token odvolán"), "success");
    void onTokeny();
  }, [activeServiceId, onTokeny]);

  return (
    <Card>
      <HlavickaKarty
        title={tr("Klíče (API tokeny)")}
        description={tr("Čtení ceníku a skladu klíč nepotřebuje. Klíč je potřeba pro zápis, objednávky a faktury. Vydává ho jen majitel nebo správce servisu.")}
      />

      {cerstvyToken && (
        <div style={{ border: "1px solid var(--accent)", background: "var(--accent-soft)", borderRadius: 10, padding: 12, marginBottom: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 6, color: "var(--text)" }}>{tr("Token vytvořen. Uložte si ho teď.")}</div>
          <pre style={{ ...stylKod, background: "var(--panel)" }}>{cerstvyToken}</pre>
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <Tlacitko onClick={() => void zkopiruj(cerstvyToken)}>{tr("Kopírovat token")}</Tlacitko>
            <Tlacitko onClick={() => setCerstvyToken(null)}>{tr("Mám ho uložený")}</Tlacitko>
          </div>
          <p style={{ ...stylPopis, margin: "8px 0 0" }}>
            {tr("Podruhé se už nezobrazí – v databázi je od téhle chvíle jen jeho otisk. Kdyby se ztratil, vytvořte nový a starý odvolejte.")}
          </p>
        </div>
      )}

      {tokeny.length > 0 ? (
        <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
          {tokeny.map((t) => (
            <div
              key={t.id}
              data-token-radek=""
              style={{
                display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
                padding: "8px 12px", borderRadius: 10, border: "1px solid var(--border)",
                background: "var(--panel)", opacity: t.revoked_at ? 0.55 : 1,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{t.name}</span>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                {t.scopes.map((r) => nazevOpravneni(r)).join(" · ")}
              </span>
              <code style={{ fontSize: 11, color: "var(--muted)" }}>{t.scopes.join(", ")}</code>
              <span style={{ fontSize: 11, color: "var(--muted)", marginLeft: "auto" }}>
                {t.revoked_at ? tr("odvolán {kdy}", { kdy: kdy(t.revoked_at) }) : tr("naposled použit: {kdy}", { kdy: kdy(t.last_used_at) })}
              </span>
              {!t.revoked_at && <Tlacitko onClick={() => void odvolejToken(t)}>{tr("Odvolat", undefined, "klíč")}</Tlacitko>}
            </div>
          ))}
        </div>
      ) : (
        <p style={stylPopis}>{tr("Zatím žádný klíč.")}</p>
      )}

      <div data-tour="api-token" style={{ display: "grid", gap: 10, padding: 12, borderRadius: 12, background: "var(--panel-2)" }}>
        <div style={{ fontWeight: 800, fontSize: 13, color: "var(--text)" }}>{tr("Nový klíč")}</div>
        <input
          className="ui-input"
          placeholder={tr("K čemu token je (např. web, pokladna)…")}
          aria-label={tr("Název klíče")}
          value={novyNazev}
          onChange={(e) => setNovyNazev(e.target.value)}
          maxLength={60}
          style={{ maxWidth: 420 }}
        />
        <div style={{ display: "grid", gap: 6 }}>
          {rozsahy.map((r) => (
            <label key={r} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={noveRozsahy.includes(r)}
                onChange={(e) => setNoveRozsahy((x) => e.target.checked ? [...x, r] : x.filter((y) => y !== r))}
                style={{ marginTop: 3 }}
              />
              <span>
                <span style={{ color: "var(--text)", fontWeight: 600 }}>{nazevOpravneni(r)}</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--muted)" }}>{trD(OPRAVNENI[r].popis)}</span>
              </span>
            </label>
          ))}
        </div>
        <div>
          <Tlacitko hlavni onClick={() => void vytvorToken()} disabled={vytvarim || !novyNazev.trim() || noveRozsahy.length === 0}>
            {vytvarim ? tr("Vytvářím…") : tr("Vytvořit token")}
          </Tlacitko>
        </div>
      </div>
      <p style={{ ...stylPopis, margin: "10px 0 0", fontSize: 12 }}>
        {tr("Odvolání platí okamžitě a nedá se vzít zpět; odvolané klíče zůstávají v seznamu, ať je dohledatelné, co se kdy dělo.")}
      </p>
    </Card>
  );
}

/** Ukázka kódu pro programátora: v každém jazyce stejná. */
// bez-prekladu-od: ukázka kódu
const UKAZKA_OBJEDNAVKY = `curl -X POST ${VEREJNE_API}/orders \\
  -H "Authorization: Bearer jobi_…" \\
  -H "Content-Type: application/json" \\
  -d '{"orders":[{"external_id":"SRV-2026-0123",
    "customer":{"name":"Jan Novák","phone":"+420777123456","email":"jan@example.cz"},
    "device":{"name":"iPhone 13","serial":"356789…","passcode":"1234"},
    "issue":"Prasklý displej",
    "shipping":{"inbound":"DPD","outbound":"Zásilkovna",
      "tracking":[{"carrier":"dpd","number":"13912345678901","direction":"inbound"}]}}]}'`;
// bez-prekladu-do

function ObjednavkyPresApi({ tokeny }: { tokeny: TokenRadek[] }) {
  const platne = tokeny.filter((t) => !t.revoked_at && t.scopes.includes("orders"));
  return (
    <Card>
      <div data-tour="api-objednavky">
        <HlavickaKarty
          title={tr("Objednávky oprav přes API")}
          description={tr("Vlastní formulář „Pošlete nám zařízení“ nebo e-shop pošle objednávku opravy do jobi. Objeví se v Zakázkách v Příchozích objednávkách; o zakázce, která z ní vznikne, se web dozví přes Upozornění.")}
        />
        <p style={stylPopis}>
          <Tr t="Potřebuje klíč s oprávněním <strong>Přijímat objednávky oprav z webu</strong>." strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} />{" "}
          {platne.length > 0
            ? tr("Platné klíče: {klice}.", { klice: platne.map((t) => tr("{nazev} (naposled {kdy})", { nazev: t.name, kdy: kdy(t.last_used_at) })).join(", ") })
            : tr("Zatím žádný takový klíč nemáte.")}
        </p>
        <Advanced label={tr("Ukázka pro programátora")}>
          <div style={{ marginTop: 8 }}>
            <KodKeZkopirovani popisek={tr("Kopírovat ukázku")} kod={UKAZKA_OBJEDNAVKY} />
            <p style={{ ...stylPopis, margin: "8px 0 0" }}>
              <Tr t={"Stejné <code>external_id</code> poslané znovu objednávku jen aktualizuje (třeba <code>\"status\": \"in_transit\"</code>). Stav zjistíte přes <code>GET {VEREJNE_API}/orders?external_id=…</code>."} code={(o) => <code>{o}</code>} VEREJNE_API={VEREJNE_API} />
            </p>
          </div>
        </Advanced>
      </div>
    </Card>
  );
}

function CteniAZapis({ activeServiceId, slug, maCenik, maSklad }: { activeServiceId: string | null; slug: string | null; maCenik: boolean; maSklad: boolean }) {
  const [vyuziti, setVyuziti] = useState<{ dnes: number; tyden: number; podleEndpointu: Record<string, number> } | null>(null);

  /* Počítá se jen to, co se ke funkci opravdu dostalo – odpovědi mají ETag
     a pětiminutovou cache, takže většina opakovaných dotazů z jedné stránky
     se sem nedopočítá. Není to návštěvnost webu. */
  useEffect(() => {
    if (!activeServiceId || !supabase) return;
    let zruseno = false;
    (async () => {
      const tyden = new Date(Date.now() - 7 * 86400_000).toISOString();
      const { data } = await (supabase!.from("api_read_hits" as never) as any)
        .select("minuta, endpoint, pocet")
        .eq("service_id", activeServiceId)
        .eq("klic", "")            // prázdný klíč = souhrn za servis, ne po IP
        .gte("minuta", tyden);
      if (zruseno || !Array.isArray(data)) return;
      const zacatekDne = new Date(); zacatekDne.setHours(0, 0, 0, 0);
      let dnes = 0, celkem = 0;
      const podleEndpointu: Record<string, number> = {};
      for (const r of data as { minuta: string; endpoint: string; pocet: number }[]) {
        celkem += r.pocet;
        podleEndpointu[r.endpoint] = (podleEndpointu[r.endpoint] ?? 0) + r.pocet;
        if (new Date(r.minuta) >= zacatekDne) dnes += r.pocet;
      }
      setVyuziti({ dnes, tyden: celkem, podleEndpointu });
    })();
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const adresy = slug
    ? [maCenik ? `GET ${VEREJNE_API}/catalog?service=${slug}` : null, maSklad ? `GET ${VEREJNE_API}/inventory?service=${slug}` : null].filter(Boolean).join("\n")
    : "";

  return (
    <Card>
      <HlavickaKarty
        title={tr("Čtení ceníku a skladu")}
        description={tr("Pro vlastní web na míru. Klíč není potřeba – data jsou veřejná (jen to, co jste nechali zobrazit). Odpověď je JSON.")}
      />
      {slug ? (
        <KodKeZkopirovani kod={adresy} popisek={tr("Kopírovat adresy")} />
      ) : (
        <p style={stylPopis}>{tr("Adresy se ukážou po vyplnění adresy servisu na záložce Přehled.")}</p>
      )}
      {vyuziti && (
        <p style={{ ...stylPopis, margin: "10px 0 0" }}>
          {vyuziti.tyden > 0
            ? <><Tr t="Za posledních 7 dní <strong>{tyden}</strong>, z toho dnes <strong>{dnes}</strong> ({podleEndpointu})." strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} tyden={dotazy(vyuziti.tyden)} dnes={cisloText(vyuziti.dnes)} podleEndpointu={Object.entries(vyuziti.podleEndpointu)
                .map(([e, n]) => `${e === "catalog" ? tr("ceník") : e === "booking" ? tr("rezervace") : tr("sklad", undefined, "zásoby")} ${cisloText(n)}`)
                .join(", ")} /></>
            : tr("Zatím se nikdo neptal. Až web ceník načte, objeví se tu počty.")}
        </p>
      )}
      <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
        <Advanced label={tr("Limity a cache")}>
          <p style={{ ...stylPopis, marginTop: 8 }}>
            {tr("Odpověď se drží 5 minut v cache a posílá ETag. Po uložení změny v Zařízeních nebo ve Skladu si aplikace cache do několika sekund obnoví sama; tlačítko Vyzkoušet ji obnoví také. Limit čtení je 60 dotazů za minutu z jedné adresy a 600 za minutu na servis; při překročení přijde 429. Počty výše nejsou návštěvnost webu – opakované načtení z cache se nepočítá.")}
          </p>
          <p style={{ ...stylPopis, margin: 0 }}>
            <Tr t="U opravy přijde cena ve třech variantách – <code>price</code> tak, jak ji zadáváte, a k tomu <code>price_incl_vat</code> a <code>price_excl_vat</code>. Neplátce DPH má ve všech třech stejnou hodnotu." code={(o) => <code>{o}</code>} />
          </p>
        </Advanced>
        {(maCenik || maSklad) && (
          <Advanced label={tr("Zápis do ceníku a skladu")}>
            <div style={{ marginTop: 8 }}>
              <p style={stylPopis}>
                <Tr t="Klíč s oprávněním <strong>Měnit ceny a časy oprav</strong> nebo <strong>Měnit počty kusů a ceny produktů</strong> zakládá, upravuje a maže produkty i opravy a zakládá a přejmenovává značky, kategorie a modely. Mazání značek, kategorií a modelů zůstává v aplikaci. Limit je 30 zápisů za minutu na klíč." strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} />
              </p>
              <KodKeZkopirovani popisek={tr("Kopírovat ukázku")} kod={`curl -X POST ${VEREJNE_API}/write \\
  -H "Authorization: Bearer jobi_…" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{"products":[{"sku":"BAT-6S","stock":4,"price":590}]}'`} />
              <p style={{ ...stylPopis, margin: "8px 0 0" }}>
                <Tr t="Produkt se adresuje přes <code>id</code> nebo <code>sku</code>, oprava jen přes <code>id</code>. Hlavička <code>Idempotency-Key</code> zajistí, že dvakrát odeslaný požadavek se provede jen jednou." code={(o) => <code>{o}</code>} />
              </p>
            </div>
          </Advanced>
        )}
      </div>
    </Card>
  );
}
