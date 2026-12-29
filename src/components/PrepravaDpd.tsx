import { useMemo, useState } from "react";
import { Button, Input, Pill, Segmented } from "./ui";
import { showToast } from "./Toast";
import { reportError } from "../lib/reportError";
import { ConfirmDialog } from "./ConfirmDialog";
import { jePracovniDenCz } from "../../supabase/functions/_shared/svatky";
import { ChybaDpd, jdeZrusit, maStitek, objednatDpd, otevritStitek, sledovatDpd, stavDpdText, stitekDpd, textPrepravy, zrusitDpd, type ObjednavkaDpd, type RezimDpd } from "../lib/prepravaDpd";
import { tr, trN } from "../i18n/preklad";
import { datumText } from "../i18n/format";

/**
 * Přeprava DPD v detailu zásilky (Zásilky). Bez objednávky formulář
 * (štítek / kurýr, počet balíků, den svozu), s objednávkou stav, čísla
 * balíků, štítek a zrušení. Volá edge funkci zasilka-dpd.
 */

/** Pracovní dny pro výběr svozu (dnešek + 5), v pražském čase jako na serveru. */
function nabidkaDnu(): Array<{ value: string; label: string }> {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" });
  const d = new Date(`${fmt.format(new Date())}T12:00:00Z`);
  const out: Array<{ value: string; label: string }> = [];
  while (out.length < 6) {
    const iso = d.toISOString().slice(0, 10);
    // Víkendy i státní svátky DPD nesváží – v nabídce nejsou.
    if (jePracovniDenCz(iso)) {
      out.push({ value: iso, label: datumText(d, { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" }) });
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export function PrepravaDpd({
  shipmentId,
  cislo,
  objednavka,
  muzeObjednat,
  testovaci,
  serviceId,
  prepinac,
  onZmena,
}: {
  shipmentId: string;
  cislo: string;
  objednavka: ObjednavkaDpd | null;
  /** Zásilka je koncept nebo odeslaná (převzatou ani stornovanou už nikam neposíláme). */
  muzeObjednat: boolean;
  testovaci: boolean;
  serviceId: string | null;
  /** Výběr dopravce (PPL / DPD), když má servis zapnuté oba. */
  prepinac?: React.ReactNode;
  onZmena: () => void;
}) {
  const [rezim, setRezim] = useState<RezimDpd>("label");
  const [baliku, setBaliku] = useState("1");
  const [den, setDen] = useState("asap");
  const [pracuje, setPracuje] = useState<null | "create" | "label" | "track" | "cancel">(null);
  /* DPD rušení svozů přes API občas dočasně vypne (403 PickupOrderCancellationDisabled).
     Pak se svoz ruší v MojeDPD / telefonicky a v Jobi se jen označí. */
  const [rucniZruseni, setRucniZruseni] = useState<{ pickupOrderId: string | null } | null>(null);
  const dny = useMemo(nabidkaDnu, []);
  const ziva = objednavka && objednavka.status !== "cancelled" ? objednavka : null;

  const akce = async (co: "create" | "label" | "track" | "cancel", fn: () => Promise<void>) => {
    if (pracuje) return;
    setPracuje(co);
    try {
      await fn();
    } catch (error) {
      reportError({ code: `zasilky.dpd_${co}_failed`, error, userMessage: error instanceof Error ? error.message : tr("Přeprava DPD selhala."), source: "PrepravaDpd", serviceId });
    } finally {
      setPracuje(null);
      onZmena();
    }
  };

  const objednat = () => akce("create", async () => {
    const r = await objednatDpd({ shipmentId, mode: rezim, parcels: Number(baliku) || 1, pickupDate: rezim === "courier" ? den : undefined });
    if (r.labelBase64) otevritStitek(r.labelBase64, `DPD-${cislo}.pdf`);
    if (r.varovani) showToast(r.varovani, "error");
    // Pokyn k předání podle varianty (výdejna / kurýr) posílá funkce.
    else showToast(r.objednavka.statusText ? textPrepravy(r.objednavka.statusText) : (rezim === "courier" ? tr("Přeprava objednána, kurýr přijede pro balík.") : tr("Štítek je připravený.")), "success");
  });

  const titulek = (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>{tr("Přeprava DPD")}</span>
      {testovaci && <Pill>{tr("testovací prostředí")}</Pill>}
      {prepinac && <span style={{ marginLeft: "auto" }}>{prepinac}</span>}
    </div>
  );

  if (ziva) {
    return (
      <div data-tour="zasilky-dpd" style={{ display: "grid", gap: 8, padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
        {titulek}
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap", fontSize: 13 }}>
          <strong>{ziva.mode === "courier" ? tr("Kurýr") : tr("Štítek")}</strong>
          <span>· {stavDpdText(ziva)}</span>
          <span style={{ color: "var(--muted)" }}>· {trN(ziva.parcels, "{n} balík", "{n} balíky", "{n} balíků")}</span>
        </div>
        {ziva.statusText && ziva.status !== "delivered" && (
          // Před prvním pohybem je tu pokyn k předání (z funkce), potom poslední událost DPD.
          <div style={{ fontSize: 12, color: ziva.status === "created" || ziva.status === "pickup_ordered" ? "var(--muted)" : "var(--text)" }}>
            {/* bez-prekladu: jméno dopravce a jeho vlastní text */}
            {ziva.status === "created" || ziva.status === "pickup_ordered" ? textPrepravy(ziva.statusText) : `DPD: ${ziva.statusText}`}
          </div>
        )}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
          {ziva.parcelNumbers.map((n) => (
            <a key={n} href={`https://tracking.dpd.de/status/cs_CZ/parcel/${encodeURIComponent(n)}`} target="_blank" rel="noreferrer" style={{ color: "var(--accent-pismo, var(--accent))", fontWeight: 700 }}>{n}</a>
          ))}
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {/* U svozu z adresy pobočky (Collection) štítek přiveze kurýr, DPD jeho tisk odmítá. */}
          {maStitek(ziva) && (
            <Button size="sm" variant="soft" disabled={!!pracuje} onClick={() => void akce("label", async () => otevritStitek(await stitekDpd(shipmentId), `DPD-${cislo}.pdf`))}>
              {pracuje === "label" ? tr("Stahuji…") : tr("Tisk štítku")}
            </Button>
          )}
          {ziva.status !== "delivered" && (
            <Button size="sm" variant="ghost" disabled={!!pracuje} onClick={() => void akce("track", async () => { await sledovatDpd(shipmentId); })} title={tr("Stav se jinak aktualizuje sám každou hodinu")}>
              {pracuje === "track" ? tr("Zjišťuji…") : tr("Aktualizovat stav")}
            </Button>
          )}
          {jdeZrusit(ziva) && (
            <Button size="sm" variant="ghost" disabled={!!pracuje} onClick={() => void akce("cancel", async () => {
              try {
                const varovani = await zrusitDpd(shipmentId);
                if (varovani) showToast(varovani, "error");
                else showToast(ziva.pickupOrderId ? tr("Svoz u DPD zrušen.") : tr("Objednávka zrušena. Štítek už nepoužívejte."), "success");
              } catch (e) {
                if (e instanceof ChybaDpd && e.kod === "dpd_zruseni_nedostupne") {
                  setRucniZruseni({ pickupOrderId: typeof e.data.pickupOrderId === "string" ? e.data.pickupOrderId : ziva.pickupOrderId });
                  return;
                }
                throw e;
              }
            })}>
              {pracuje === "cancel" ? tr("Ruším…") : ziva.mode === "courier" ? tr("Zrušit svoz") : tr("Zrušit štítek")}
            </Button>
          )}
        </div>
        <ConfirmDialog
          open={!!rucniZruseni}
          title={tr("DPD teď rušení svozu neumožňuje")}
          message={rucniZruseni?.pickupOrderId
            ? tr("DPD má rušení svozů přes aplikace dočasně vypnuté. Zrušte svoz č. {cislo} v MojeDPD (moje.dpd.cz) nebo na +420 225 373 373. Až bude zrušený, označte ho tady – jobi už DPD volat nebude.", { cislo: rucniZruseni.pickupOrderId })
            : tr("DPD má rušení svozů přes aplikace dočasně vypnuté. Zrušte svoz v MojeDPD (moje.dpd.cz) nebo na +420 225 373 373. Až bude zrušený, označte ho tady – jobi už DPD volat nebude.")}
          confirmLabel={tr("Zrušeno v MojeDPD – označit")}
          cancelLabel={tr("Zatím ne")}
          onCancel={() => setRucniZruseni(null)}
          onConfirm={async () => {
            await zrusitDpd(shipmentId, { rucne: true });
            setRucniZruseni(null);
            showToast(tr("Svoz označen jako zrušený."), "success");
            onZmena();
          }}
        />
      </div>
    );
  }

  if (!muzeObjednat) return null;

  return (
    <div data-tour="zasilky-dpd" style={{ display: "grid", gap: 8, padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" }}>
      {titulek}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <Segmented<RezimDpd>
          size="sm"
          ariaLabel={tr("Způsob přepravy")}
          value={rezim}
          onChange={setRezim}
          options={[
            { value: "label", label: tr("Štítek (podám sám)") },
            { value: "courier", label: tr("Kurýr (svoz)") },
          ]}
        />
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
          {tr("balíků")}
          <Input type="number" min={1} max={10} value={baliku} onChange={(e) => setBaliku(e.target.value.replace(/\D/g, "").slice(0, 2))} style={{ width: 64 }} aria-label={tr("Počet balíků")} />
        </label>
        {rezim === "courier" && (
          <select className="ui-input" aria-label={tr("Den svozu")} value={den} onChange={(e) => setDen(e.target.value)} style={{ width: "auto" }}>
            <option value="asap">{tr("co nejdřív")}</option>
            {dny.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
          </select>
        )}
        <Button size="sm" variant="primary" disabled={!!pracuje || !(Number(baliku) >= 1 && Number(baliku) <= 10)} onClick={() => void objednat()}>
          {pracuje === "create" ? tr("Objednávám…") : tr("Objednat DPD")}
        </Button>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)" }}>
        {rezim === "label"
          ? tr("Vytiskne se štítek. Kam s krabicí (výdejna, nebo i kurýr), napíše jobi po objednání – záleží na pobočce odeslání.")
          : tr("DPD pošle kurýra na adresu pobočky odeslání. „Co nejdřív“ zkusí dnešek a další pracovní dny.")}
        {" "}{tr("Číslo balíku se zapíše do zásilky, stav se pak aktualizuje sám.")}
      </div>
    </div>
  );
}
