import { useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "../../lib/settingsUi";
import { showToast } from "../../components/Toast";
import { reportError } from "../../lib/reportError";
import { nactiVsechnaNastaveniPpl, ulozNastaveniPpl, type NastaveniPpl } from "../../lib/prepravaPpl";

/**
 * Owner → Přeprava PPL: komu je zakládání zásilek PPL ze Zásilek zapnuté
 * a s jakým účtem (CPL API, myAPI2). Jen pro majitele aplikace (RPC
 * preprava_ppl_nastav to hlídá i na serveru). Client secret jde rovnou do
 * Vaultu a zpátky se nečte – pole je prázdné a vyplňuje se jen při zadání
 * nebo výměně.
 */

type Service = { service_id: string; service_name: string };

export function PrepravaPplPanel({ services }: { services: Service[] }) {
  const [vsechna, setVsechna] = useState<NastaveniPpl[]>([]);
  const [serviceId, setServiceId] = useState(() => (services.length === 1 ? services[0].service_id : ""));
  const [zapnuto, setZapnuto] = useState(false);
  const [clientId, setClientId] = useState("");
  const [produkt, setProdukt] = useState("PRIV");
  const [secret, setSecret] = useState("");
  const [ukladam, setUkladam] = useState(false);

  const nacti = useCallback(async () => {
    try {
      setVsechna(await nactiVsechnaNastaveniPpl());
    } catch (error) {
      reportError({ code: "owner.ppl_load_failed", error, userMessage: "Nastavení přepravy PPL se nepodařilo načíst.", source: "PrepravaPplPanel" });
    }
  }, []);
  useEffect(() => { void nacti(); }, [nacti]);

  const aktualni = useMemo(() => vsechna.find((n) => n.serviceId === serviceId) ?? null, [vsechna, serviceId]);
  useEffect(() => {
    setZapnuto(aktualni?.zapnuto ?? false);
    setClientId(aktualni?.clientId ?? "");
    setProdukt(aktualni?.produkt ?? "PRIV");
    setSecret("");
  }, [aktualni, serviceId]);

  const ulozit = async () => {
    if (!serviceId || ukladam) return;
    if (zapnuto && !clientId.trim()) { showToast("Vyplňte client_id PPL.", "error"); return; }
    if (zapnuto && !secret.trim() && !aktualni?.maKlic) { showToast("Zadejte client secret PPL.", "error"); return; }
    setUkladam(true);
    try {
      await ulozNastaveniPpl({ serviceId, zapnuto, clientId, produkt, secret });
      setSecret("");
      showToast(zapnuto ? "Přeprava PPL zapnutá." : "Nastavení uloženo.", "success");
      await nacti();
    } catch (error) {
      reportError({ code: "owner.ppl_save_failed", error, userMessage: error instanceof Error ? error.message : "Uložení se nepodařilo.", source: "PrepravaPplPanel", serviceId });
    } finally {
      setUkladam(false);
    }
  };

  const border = "1px solid var(--border)";
  const pole: React.CSSProperties = { padding: "8px 10px", borderRadius: 10, border, background: "var(--bg)", color: "var(--text)", fontSize: 13 };
  const nazev = (id: string) => services.find((s) => s.service_id === id)?.service_name ?? id.slice(0, 8);
  const zapnute = vsechna.filter((n) => n.zapnuto);

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 950, fontSize: 14, marginBottom: 4, color: "var(--text)" }}>Přeprava PPL</div>
          <div style={{ fontSize: 13, color: "var(--muted)", maxWidth: 560 }}>
            Štítek PPL přímo ze Zásilek mezi pobočkami. Svoz se neobjednává – bere ho pravidelný svoz PPL na pobočce označené v Nastavení → Pobočky, odjinud se balík podá na výdejním místě.
            {zapnute.length > 0 ? ` Zapnuto: ${zapnute.map((n) => nazev(n.serviceId)).join(", ")}.` : " Zatím není zapnuté nikde."}
          </div>
        </div>
        <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} style={{ ...pole, minWidth: 220 }} aria-label="Servis">
          <option value="">Vyber servis…</option>
          {services.map((s) => <option key={s.service_id} value={s.service_id}>{s.service_name}</option>)}
        </select>
      </div>

      {serviceId && (
        <div style={{ display: "grid", gap: 10, maxWidth: 520 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
            <input type="checkbox" checked={zapnuto} onChange={(e) => setZapnuto(e.target.checked)} />
            Zapnout přepravu PPL pro tento servis
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
            Client ID (CPL API)
            <input value={clientId} onChange={(e) => setClientId(e.target.value.replace(/\s/g, ""))} placeholder="přidělí PPL k účtu" autoComplete="off" style={pole} />
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
            Client secret {aktualni?.maKlic ? "(uložený – vyplňte jen při výměně)" : ""}
            <input type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={aktualni?.maKlic ? "••••••••" : "vložte z přístupů PPL"} style={pole} />
          </label>
          <label style={{ display: "grid", gap: 4, fontSize: 12, color: "var(--muted)" }}>
            Typ produktu PPL
            <input value={produkt} onChange={(e) => setProdukt(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))} placeholder="PRIV" style={{ ...pole, width: 120 }} />
            <span>Podle smlouvy s PPL, např. PRIV (soukromá adresa) nebo BUSS (firma).</span>
          </label>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Adresy odesílatele a příjemce se berou z poboček (ulice s číslem, město, PSČ, telefon) a posílají se bez diakritiky. Testovací prostředí PPL se nenabízí – s ostrými údaji nefunguje.
          </div>
          <div>
            <button type="button" onClick={() => void ulozit()} disabled={ukladam} style={{ padding: "8px 14px", borderRadius: 10, border: "none", background: "var(--accent)", color: "var(--accent-fg)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              {ukladam ? "Ukládám…" : "Uložit"}
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
