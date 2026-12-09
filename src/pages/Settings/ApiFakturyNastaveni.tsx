import { useEffect, useState } from "react";
import { showToast } from "../../components/Toast";
import { mergeServiceConfig, nactiServiceConfig } from "../../lib/serviceSettingsSync";
import { zkopirovat } from "../../lib/schranka";

const VEREJNE_API = "https://api.appjobi.com/v1";

type VychoziStav = "draft" | "issued";

/** Klíč v service_settings.config – čte ho edge funkce api-invoices. */
const KLIC_VYCHOZI_STAV = "apiFakturyVychoziStav";

function vychoziStavZConfigu(config: Record<string, unknown> | null | undefined): VychoziStav {
  return config?.[KLIC_VYCHOZI_STAV] === "issued" ? "issued" : "draft";
}

const UKAZKA = `curl -X POST ${VEREJNE_API}/invoices \\
  -H "Authorization: Bearer jobi_…" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: eshop-objednavka-0042" \\
  -d '{"external_id":"ESHOP-0042",
       "customer":{"name":"Jan Novák","email":"jan@example.cz"},
       "items":[{"name":"Výměna displeje","qty":1,"unit_price":2490,"vat_rate":21}]}'`;

/**
 * Nastavení → Jobi Web a API → Faktury přes API.
 *
 * Co to je, výchozí stav nové faktury z API (koncept / rovnou vystavit) a
 * ukázka pro programátora. Token s oprávněním se vydává výš v části tokenů.
 * Ukazuje se jen servisu, který má doplněk API i Fakturaci.
 */
export function ApiFakturyNastaveni({ activeServiceId, tokenyFaktur }: { activeServiceId: string | null; tokenyFaktur: string[] }) {
  const [stav, setStav] = useState<VychoziStav | null>(null);
  const [chybaNacteni, setChybaNacteni] = useState(false);

  useEffect(() => {
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") { setChybaNacteni(true); return; }
      setStav(vychoziStavZConfigu(r.stav === "ok" ? r.config : null));
    });
    return () => { zruseno = true; };
  }, [activeServiceId]);

  const uloz = async (novy: VychoziStav) => {
    if (!activeServiceId || novy === stav) return;
    const puvodni = stav;
    setStav(novy);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_VYCHOZI_STAV]: novy });
    if (error) {
      setStav(puvodni);
      showToast(`Nastavení se nepodařilo uložit: ${error}`, "error");
      return;
    }
    showToast(novy === "issued" ? "Faktury z API se budou rovnou vystavovat" : "Faktury z API se uloží jako koncept", "success");
  };

  return (
    <div data-tour="api-faktury">
      <div style={nadpis}>Faktury přes API</div>
      <p style={popis}>
        E-shop, vlastní web nebo účetní program může v jobi <strong style={{ color: "var(--text)" }}>vystavit fakturu</strong>,
        číst faktury, stáhnout PDF a označit fakturu jako zaplacenou nebo ji stornovat. Faktura dostane
        číslo z vaší řady, údaje vaší firmy a stejnou šablonu jako faktura z aplikace. Zákazníkovi se
        nic samo neposílá a v detailu faktury uvidíte, že vznikla přes API.
      </p>
      <p style={popis}>
        Program potřebuje token se zaškrtnutým <strong style={{ color: "var(--text)" }}>Vystavovat faktury</strong>{" "}
        (<code>invoices:write</code>), pro účetnictví stačí <strong style={{ color: "var(--text)" }}>Číst faktury</strong>{" "}
        (<code>invoices:read</code>).
        {tokenyFaktur.length > 0 ? ` Platné tokeny pro faktury: ${tokenyFaktur.join(", ")}.` : " Zatím žádný takový token nemáte."}
      </p>

      <div style={{ ...popis, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>Když program neřekne, co s fakturou udělat:</div>
      {chybaNacteni ? (
        <p style={{ ...popis, color: "var(--danger-text)" }}>Nastavení se nepodařilo načíst. Zkuste stránku obnovit.</p>
      ) : (
        <div style={{ display: "grid", gap: 8, marginBottom: 10 }}>
          {([
            ["draft", "Uložit jako koncept", "Fakturu zkontrolujete a vystavíte v jobi. Doporučeno."],
            ["issued", "Rovnou vystavit", "Faktura hned dostane číslo z řady a je vystavená."],
          ] as [VychoziStav, string, string][]).map(([hodnota, nazev, vysvetleni]) => (
            <label
              key={hodnota}
              style={{
                display: "flex", gap: 10, alignItems: "flex-start", cursor: stav ? "pointer" : "wait",
                padding: "10px 12px", borderRadius: 8,
                border: `1px solid ${stav === hodnota ? "var(--accent)" : "var(--border)"}`,
                background: stav === hodnota ? "var(--accent-soft)" : "transparent",
              }}
            >
              <input type="radio" name="api-faktury-vychozi-stav" checked={stav === hodnota} disabled={!stav} onChange={() => void uloz(hodnota)} style={{ marginTop: 3 }} />
              <span>
                <span style={{ display: "block", fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{nazev}</span>
                <span style={{ display: "block", fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>{vysvetleni}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      <p style={popis}>Program může stav určit sám v každém požadavku (<code>"status": "draft"</code> nebo <code>"issued"</code>).</p>

      <div style={{ ...popis, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>Ukázka pro programátora</div>
      <pre style={kod}>{UKAZKA}</pre>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 10px" }}>
        <Tlacitko onClick={() => void zkopirovat(UKAZKA).then((ok) => showToast(ok ? "Zkopírováno" : "Kopírování se nepodařilo", ok ? "success" : "error"))}>Kopírovat ukázku</Tlacitko>
        <a href={`${VEREJNE_API}/docs`} target="_blank" rel="noopener noreferrer" style={{ ...tlacitko, textDecoration: "none" }}>Dokumentace API</a>
      </div>
      <p style={popis}>
        <code>Idempotency-Key</code> je u nové faktury povinný: když se požadavek po výpadku sítě pošle znovu,
        druhá faktura nevznikne. <code>external_id</code> (číslo objednávky v e-shopu) navíc zajistí, že k jedné
        objednávce nevzniknou dvě faktury. PDF: <code>GET /v1/invoices/pdf?external_id=…</code>, změna stavu:
        <code> POST /v1/invoices/status</code>. O zaplacení nebo stornu se váš web může dozvědět webhookem – události
        faktur zaškrtnete u webhooku níže.
      </p>
    </div>
  );
}

const kod: React.CSSProperties = {
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  fontSize: 12, background: "var(--panel-2)", padding: "10px 12px",
  borderRadius: 8, border: "1px solid var(--border)",
  overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all", margin: 0,
};
const nadpis: React.CSSProperties = { fontWeight: 950, fontSize: 14, margin: "20px 0 8px", color: "var(--text)" };
const popis: React.CSSProperties = { fontSize: 13, color: "var(--muted)", lineHeight: 1.6, margin: "0 0 10px" };
const tlacitko: React.CSSProperties = {
  display: "inline-flex", alignItems: "center",
  padding: "8px 14px", borderRadius: 10, border: "1px solid var(--border)",
  background: "var(--panel)", color: "var(--text)", fontWeight: 600,
  fontFamily: "inherit", fontSize: 13, cursor: "pointer",
};

function Tlacitko({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} style={tlacitko}>{children}</button>;
}
