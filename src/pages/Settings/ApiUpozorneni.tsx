import { zeptejSe } from "../../lib/potvrzeni";
import { useCallback, useEffect, useState } from "react";
import { supabase, supabaseUrl, supabaseAnonKey, supabaseFetch } from "../../lib/supabaseClient";
import { showToast } from "../../components/Toast";
import { Advanced, Card, Switch } from "../../components/ui";
import { POPIS_UDALOSTI, SKUPINY_UDALOSTI, UDALOSTI, VYCHOZI_UDALOSTI, type Udalost } from "../../lib/objednavky";
import { VEREJNE_API } from "../../lib/webKody";
import { HlavickaKarty, Stav, Tlacitko, kdy, stylChyba, stylKod, stylPopis, zkopiruj } from "./apiNastaveniUi";
import { tr, trD, trText } from "../../i18n/preklad";
import { vetaServeru } from "../../lib/vetyServeru";
import { Tr } from "../../i18n/Tr";

export type Webhook = {
  id: string;
  url: string;
  udalosti: string[];
  aktivni: boolean;
  posledni_uspech_at: string | null;
  posledni_chyba: string | null;
  posledni_chyba_at: string | null;
};

export type Doruceni = {
  id: string;
  udalost: string;
  payload: { external_id?: string; ticket_code?: string | null; number?: string | null; status?: { label?: string } | string } | null;
  stav: "ceka" | "odesila" | "odeslano" | "chyba" | "zahozeno";
  pokusy: number;
  http_status: number | null;
  chyba: string | null;
  created_at: string;
  odeslano_at: string | null;
  dalsi_pokus_at: string;
};

const POPIS_STAVU_DORUCENI: Record<Doruceni["stav"], string> = {
  ceka: trText("čeká"),
  odesila: trText("odesílá se"),
  odeslano: trText("doručeno"),
  chyba: trText("nedoručeno"),
  zahozeno: trText("neodesláno"),
};

/** Krátké vysvětlení k události – co s ní web typicky udělá. */
const NAPOVEDA_UDALOSTI: Partial<Record<Udalost, string>> = {
  "catalog.changed": trText("web si obnoví ceny (třeba deploy hook Cloudflare Pages nebo Vercelu)"),
};

function popisUdalosti(u: string): string {
  if (u === "ping") return tr("Zkušební upozornění");
  const popis = (POPIS_UDALOSTI as Record<string, string>)[u];
  return popis ? trD(popis) : u;
}

/**
 * Jobi Web a API → Upozornění: jeden webhook servisu s výběrem událostí.
 *
 * Do 12/2026 měl servis dvě adresy – „upozornění na změnu ceníku“
 * (services.public_webhook_url) a webhook objednávek. Migrace 20270110100000
 * je sloučila: změna ceníku je událost catalog.changed téže fronty
 * (podepsaná, s opakováním, v logu). Webhook nastavuje jen majitel/správce –
 * RPC api_webhook_* to hlídají i na serveru.
 */
export function ApiUpozorneni({ activeServiceId, webhook, log, onZmena }: {
  activeServiceId: string | null;
  webhook: Webhook | null;
  log: Doruceni[];
  onZmena: () => Promise<void> | void;
}) {
  const [url, setUrl] = useState("");
  const [udalosti, setUdalosti] = useState<Udalost[]>([...VYCHOZI_UDALOSTI]);
  const [aktivni, setAktivni] = useState(true);
  const [ukladam, setUkladam] = useState(false);
  const [tajemstvi, setTajemstvi] = useState<string | null>(null);
  const [zkousim, setZkousim] = useState(false);
  const [vysledekZkousky, setVysledekZkousky] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!webhook) return;
    setUrl(webhook.url);
    setUdalosti(webhook.udalosti.filter((u): u is Udalost => (UDALOSTI as readonly string[]).includes(u)));
    setAktivni(webhook.aktivni);
  }, [webhook]);

  const uloz = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    const adresa = url.trim();
    if (!/^https:\/\/[^\s/?#]+/i.test(adresa)) {
      showToast(tr("Adresa musí začínat https://"), "error");
      return;
    }
    setUkladam(true);
    const { data, error } = await (supabase as any).rpc("api_webhook_ulozit", {
      p_service_id: activeServiceId, p_url: adresa, p_udalosti: udalosti, p_aktivni: aktivni,
    });
    setUkladam(false);
    if (error) { showToast(tr("Upozornění se nepodařilo uložit: {chyba}", { chyba: vetaServeru(error.message) ?? "" }), "error"); return; }
    const t = (data as { tajemstvi?: string } | null)?.tajemstvi;
    if (t) setTajemstvi(t);
    showToast(tr("Uloženo"), "success");
    void onZmena();
  }, [activeServiceId, url, udalosti, aktivni, onZmena]);

  const noveTajemstvi = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    if (!await zeptejSe(tr("Vyměnit tajný klíč podpisu? Starý přestane platit hned – web musí dostat nový, jinak podpis neověří."))) return;
    const { data, error } = await (supabase as any).rpc("api_webhook_nove_tajemstvi", { p_service_id: activeServiceId });
    if (error) { showToast(tr("Nepodařilo se: {chyba}", { chyba: vetaServeru(error.message) ?? "" }), "error"); return; }
    setTajemstvi(String(data));
  }, [activeServiceId]);

  const smaz = useCallback(async () => {
    if (!activeServiceId || !supabase) return;
    if (!await zeptejSe(tr("Smazat upozornění? Web se přestane dozvídat o změnách; nedoručené zprávy se zahodí."))) return;
    const { error } = await (supabase as any).rpc("api_webhook_smazat", { p_service_id: activeServiceId });
    if (error) { showToast(tr("Nepodařilo se: {chyba}", { chyba: vetaServeru(error.message) ?? "" }), "error"); return; }
    setUrl("");
    setUdalosti([...VYCHOZI_UDALOSTI]);
    setAktivni(true);
    setTajemstvi(null);
    showToast(tr("Upozornění smazáno"), "success");
    void onZmena();
  }, [activeServiceId, onZmena]);

  const zkusebni = useCallback(async () => {
    if (!activeServiceId || !supabase || !supabaseAnonKey) return;
    setZkousim(true);
    setVysledekZkousky(null);
    try {
      const { data: obnovena } = await supabase.auth.refreshSession();
      const jwt = obnovena?.session?.access_token ?? (await supabase.auth.getSession()).data?.session?.access_token;
      const r = await supabaseFetch(`${supabaseUrl}/functions/v1/api-webhooks`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}`, apikey: supabaseAnonKey },
        body: JSON.stringify({ action: "test", serviceId: activeServiceId }),
      });
      const d = await r.json().catch(() => ({}));
      setVysledekZkousky(
        d.ok ? { ok: true, text: tr("Server odpověděl {status} – v pořádku.", { status: d.status }) }
        : { ok: false, text: d.error ? tr("Nepovedlo se: {chyba}", { chyba: vetaServeru(d.error) ?? "" }) : tr("Server odpověděl {status}.", { status: d.status ?? r.status }) },
      );
    } catch (e) {
      setVysledekZkousky({ ok: false, text: tr("Nepovedlo se: {chyba}", { chyba: e instanceof Error ? e.message : String(e) }) });
    } finally {
      setZkousim(false);
      void onZmena();
    }
  }, [activeServiceId, onZmena]);

  const zmeneno = !webhook || webhook.url !== url.trim() || webhook.aktivni !== aktivni
    || [...webhook.udalosti].sort().join() !== [...udalosti].sort().join();
  const posledniChyba = webhook?.posledni_chyba && webhook.posledni_chyba_at
    && (!webhook.posledni_uspech_at || webhook.posledni_chyba_at > webhook.posledni_uspech_at);

  return (
    <>
      <Card>
        <div data-tour="api-objednavky-webhook">
          <HlavickaKarty
            title={tr("Upozornění na váš web (webhook)")}
            description={<Tr t="Jobi pošle na adresu vašeho webu zprávu, když se něco stane – web pak třeba zákazníkovi ukáže stav opravy nebo si obnoví ceník. <strong>Jedna adresa pro všechno</strong>, vyberete, o čem chcete vědět." strong={(o) => <strong style={{ color: "var(--text)" }}>{o}</strong>} />}
            right={!webhook ? <Stav druh="vypnuto">{tr("Nenastaveno")}</Stav> : webhook.aktivni ? <Stav druh="ok">{tr("Zapnuto")}</Stav> : <Stav druh="pozor">{tr("Pozastaveno")}</Stav>}
          />
          <div data-tour="api-webhook" style={{ display: "grid", gap: 12 }}>
            <input className="ui-input"
              aria-label={tr("Adresa pro upozornění")}
              placeholder={tr("https://vas-web.cz/jobi-webhook")}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              maxLength={500}
              style={{ maxWidth: 520 }}
            />
            <div style={{ display: "grid", gap: 10 }}>
              {SKUPINY_UDALOSTI.map((sk) => (
                <div key={sk.nazev} role="group" aria-label={trD(sk.nazev)}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 4 }}>{trD(sk.nazev)}</div>
                  <div style={{ display: "grid", gap: 4 }}>
                    {sk.udalosti.map((u) => (
                      <label key={u} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={udalosti.includes(u)}
                          onChange={(e) => setUdalosti((p) => (e.target.checked ? [...p, u] : p.filter((x) => x !== u)))}
                        />
                        <span style={{ color: "var(--text)" }}>{trD(POPIS_UDALOSTI[u])}</span>
                        {NAPOVEDA_UDALOSTI[u] && <span style={{ fontSize: 12, color: "var(--muted)" }}>– {trD(NAPOVEDA_UDALOSTI[u])}</span>}
                        <code style={{ fontSize: 11, color: "var(--muted)" }}>{u}</code>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {webhook && (
              <label style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13, cursor: "pointer" }}>
                <Switch checked={aktivni} onChange={(e) => setAktivni(e.target.checked)} />
                <span style={{ color: "var(--text)" }}>{tr("Posílat (vypnutím upozornění pozastavíte bez smazání)")}</span>
              </label>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Tlacitko hlavni onClick={() => void uloz()} disabled={ukladam || !url.trim() || udalosti.length === 0 || !zmeneno}>
                {ukladam ? tr("Ukládám…") : tr("Uložit")}
              </Tlacitko>
              <Tlacitko dataTour="api-objednavky-zkusebni" onClick={() => void zkusebni()} disabled={zkousim || !webhook}>
                {zkousim ? tr("Posílám…") : tr("Poslat zkušební upozornění")}
              </Tlacitko>
              {webhook && <Tlacitko onClick={() => void noveTajemstvi()}>{tr("Vyměnit tajný klíč podpisu")}</Tlacitko>}
              {webhook && <Tlacitko onClick={() => void smaz()}>{tr("Smazat")}</Tlacitko>}
            </div>
          </div>
          {vysledekZkousky && (
            <p style={{ ...stylPopis, margin: "10px 0 0", color: vysledekZkousky.ok ? "var(--accent-pismo, var(--accent))" : stylChyba }}>{vysledekZkousky.text}</p>
          )}
          {webhook && (
            <p style={{ ...stylPopis, margin: "10px 0 0" }}>
              {tr("Naposled doručeno: {kdy}", { kdy: kdy(webhook.posledni_uspech_at) })}
              {posledniChyba ? ` · ${tr("poslední chyba {kdy}: {chyba}", { kdy: kdy(webhook.posledni_chyba_at), chyba: vetaServeru(webhook.posledni_chyba) ?? "" })}` : ""}
            </p>
          )}

          {tajemstvi && (
            <div style={{ border: "1px solid var(--accent)", background: "var(--accent-soft)", borderRadius: 10, padding: 12, marginTop: 12 }}>
              <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 6, color: "var(--text)" }}>{tr("Tajný klíč pro ověření podpisu. Uložte si ho teď.")}</div>
              <pre style={{ ...stylKod, background: "var(--panel)" }}>{tajemstvi}</pre>
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <Tlacitko onClick={() => void zkopiruj(tajemstvi)}>{tr("Kopírovat klíč")}</Tlacitko>
                <Tlacitko onClick={() => setTajemstvi(null)}>{tr("Mám ho uložený")}</Tlacitko>
              </div>
              <p style={{ ...stylPopis, margin: "8px 0 0" }}>
                {tr("Podruhé se nezobrazí. Kdyby se ztratil, klikněte na Vyměnit tajný klíč podpisu a nový dejte webu.")}
              </p>
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <Advanced label={tr("Pro programátora")}>
              <p style={{ ...stylPopis, marginTop: 8 }}>
                <Tr t="Na adresu přijde <code>POST</code> s JSONem a hlavičkami <code>X-Jobi-Event</code> a <code>X-Jobi-Signature: sha256=…</code> (HMAC tajným klíčem). Nedoručené zkusíme znovu 3× – po 1, 5 a 30 minutách. Jen <code>https</code> a jen veřejné adresy. Tvar zpráv a ověření podpisu popisuje <a>dokumentace API</a>." code={(o) => <code>{o}</code>} a={(o) => <a href={`${VEREJNE_API}/docs`} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-pismo, var(--accent))" }}>{o}</a>} />
              </p>
            </Advanced>
          </div>
        </div>
      </Card>

      <Card>
        <div data-tour="api-objednavky-log">
          <HlavickaKarty title={tr("Poslední doručení")} description={tr("Posledních 20 zpráv. Nedoručené zkusíme znovu po 1, 5 a 30 minutách.")} />
          {log.length === 0 ? (
            <p style={{ ...stylPopis, margin: 0 }}>{tr("Zatím nic neodešlo.")}</p>
          ) : (
            <div style={{ display: "grid", gap: 4 }}>
              {log.map((d) => {
                const stav = typeof d.payload?.status === "object" ? d.payload?.status?.label : undefined;
                return (
                  <div
                    key={d.id}
                    style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "baseline", fontSize: 12, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--panel)" }}
                  >
                    <span style={{ color: "var(--muted)", minWidth: 96 }}>{kdy(d.created_at)}</span>
                    <span style={{ color: "var(--text)", fontWeight: 600 }}>{popisUdalosti(d.udalost)}</span>
                    <span style={{ color: "var(--muted)" }}>
                      {d.payload?.external_id ?? ""}{d.payload?.ticket_code ? ` → ${d.payload.ticket_code}` : ""}
                      {stav && d.udalost !== "ping" ? ` · ${stav}` : ""}
                    </span>
                    <span style={{ marginLeft: "auto", fontWeight: 700, color: d.stav === "odeslano" ? "var(--accent-pismo, var(--accent))" : d.stav === "chyba" ? stylChyba : "var(--muted)" }}>
                      {trD(POPIS_STAVU_DORUCENI[d.stav])}
                      {d.http_status ? ` (${d.http_status})` : ""}
                      {d.pokusy > 1 ? ` · ${tr("{n}. pokus", { n: d.pokusy })}` : ""}
                      {d.stav === "ceka" && d.pokusy > 0 ? ` · ${tr("znovu {kdy}", { kdy: kdy(d.dalsi_pokus_at) })}` : ""}
                    </span>
                    {d.chyba && d.stav !== "odeslano" && <span style={{ flexBasis: "100%", color: "var(--muted)" }}>{vetaServeru(d.chyba)}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
