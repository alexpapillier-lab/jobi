import { useState } from "react";
import { Button, Input } from "./ui";
import { showToast } from "./Toast";
import { reportError } from "../lib/reportError";
import { otevritStitek, textPrepravy } from "../lib/prepravaDpd";
import { ChybaPpl, jdeZrusitPpl, jeZiva, odkazSledovaniPpl, sledovatPpl, stavPplText, stitekPpl, zalozitPpl, zrusitPpl, type ZasilkaPpl } from "../lib/prepravaPpl";
import { tr, trN } from "../i18n/preklad";

/**
 * Přeprava PPL v detailu zásilky (Zásilky). Bez zásilky formulář (počet
 * balíků), se zásilkou stav, čísla zásilek, štítek a zrušení. Svoz se
 * neobjednává – z pobočky s pravidelným svozem PPL ho vezme svoz, odjinud
 * se balík podá na výdejním místě. Volá edge funkci zasilka-ppl.
 */
export function PrepravaPpl({
  shipmentId,
  cislo,
  zasilka,
  muzeObjednat,
  pobockaMaSvoz,
  serviceId,
  prepinac,
  onZmena,
}: {
  shipmentId: string;
  cislo: string;
  zasilka: ZasilkaPpl | null;
  /** Zásilka je koncept nebo odeslaná (převzatou ani stornovanou už nikam neposíláme). */
  muzeObjednat: boolean;
  /** Pobočka odeslání má pravidelný svoz PPL. */
  pobockaMaSvoz: boolean;
  serviceId: string | null;
  /** Výběr dopravce (PPL / DPD), když má servis zapnuté oba. */
  prepinac?: React.ReactNode;
  onZmena: () => void;
}) {
  const [baliku, setBaliku] = useState("1");
  const [pracuje, setPracuje] = useState<null | "create" | "label" | "track" | "cancel">(null);
  const ziva = zasilka && jeZiva(zasilka) ? zasilka : null;

  const akce = async (co: "create" | "label" | "track" | "cancel", fn: () => Promise<void>) => {
    if (pracuje) return;
    setPracuje(co);
    try {
      await fn();
    } catch (error) {
      if (error instanceof ChybaPpl && error.kod === "ppl_stitek_pripravuje") {
        showToast(error.message, "info");
      } else {
        reportError({ code: `zasilky.ppl_${co}_failed`, error, userMessage: error instanceof Error ? error.message : tr("Přeprava PPL selhala."), source: "PrepravaPpl", serviceId });
      }
    } finally {
      setPracuje(null);
      onZmena();
    }
  };

  const zalozit = () => akce("create", async () => {
    const r = await zalozitPpl({ shipmentId, parcels: Number(baliku) || 1 });
    if (r.labelBase64) otevritStitek(r.labelBase64, `PPL-${cislo}.pdf`);
    if (r.varovani) showToast(r.varovani, "info");
    else showToast(r.zasilka.statusText ? textPrepravy(r.zasilka.statusText) : tr("Štítek PPL je připravený."), "success");
  });

  const titulek = (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted)" }}>{tr("Přeprava PPL")}</span>
      {prepinac}
    </div>
  );
  const ram: React.CSSProperties = { display: "grid", gap: 8, padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)" };

  if (ziva) {
    return (
      <div data-tour="zasilky-ppl" style={ram}>
        {titulek}
        <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap", fontSize: 13 }}>
          <strong>{tr("Štítek")}</strong>
          <span>· {stavPplText(ziva)}</span>
          <span style={{ color: "var(--muted)" }}>· {trN(ziva.parcels, "{n} balík", "{n} balíky", "{n} balíků")}</span>
        </div>
        {ziva.statusText && ziva.status !== "delivered" && (
          <div style={{ fontSize: 12, color: ziva.status === "in_transit" ? "var(--text)" : "var(--muted)" }}>
            {/* bez-prekladu: jméno dopravce a jeho vlastní text */}
            {ziva.status === "in_transit" ? `PPL: ${ziva.statusText}` : textPrepravy(ziva.statusText)}
          </div>
        )}
        {ziva.lastError && <div style={{ fontSize: 12, color: "var(--danger-text, #c0392b)" }}>{ziva.lastError}</div>}
        {ziva.shipmentNumbers.length > 0 && (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", fontSize: 12 }}>
            {ziva.shipmentNumbers.map((n) => (
              <a key={n} href={odkazSledovaniPpl(n)} target="_blank" rel="noreferrer" style={{ color: "var(--accent-pismo, var(--accent))", fontWeight: 700 }}>{n}</a>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Button size="sm" variant="soft" disabled={!!pracuje} onClick={() => void akce("label", async () => otevritStitek(await stitekPpl(shipmentId), `PPL-${cislo}.pdf`))}>
            {pracuje === "label" ? tr("Stahuji…") : tr("Tisk štítku")}
          </Button>
          {ziva.status !== "delivered" && (
            <Button size="sm" variant="ghost" disabled={!!pracuje} onClick={() => void akce("track", async () => { await sledovatPpl(shipmentId); })} title={tr("Stav se jinak aktualizuje sám každou hodinu")}>
              {pracuje === "track" ? tr("Zjišťuji…") : tr("Aktualizovat stav")}
            </Button>
          )}
          {jdeZrusitPpl(ziva) && (
            <Button size="sm" variant="ghost" disabled={!!pracuje} onClick={() => void akce("cancel", async () => {
              await zrusitPpl(shipmentId);
              showToast(tr("Zásilka u PPL stornována. Štítek už nepoužívejte."), "success");
            })}>
              {pracuje === "cancel" ? tr("Ruším…") : tr("Zrušit zásilku")}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (!muzeObjednat) return null;

  return (
    <div data-tour="zasilky-ppl" style={ram}>
      {titulek}
      {zasilka?.status === "error" && zasilka.lastError && (
        <div style={{ fontSize: 12, color: "var(--danger-text, #c0392b)" }}>{tr("Minulý pokus PPL odmítlo: {duvod}", { duvod: zasilka.lastError })}</div>
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
          {tr("balíků")}
          <Input type="number" min={1} max={20} value={baliku} onChange={(e) => setBaliku(e.target.value.replace(/\D/g, "").slice(0, 2))} style={{ width: 64 }} aria-label={tr("Počet balíků")} />
        </label>
        <Button size="sm" variant="primary" disabled={!!pracuje || !(Number(baliku) >= 1 && Number(baliku) <= 20)} onClick={() => void zalozit()}>
          {pracuje === "create" ? tr("Zakládám…") : tr("Vytvořit štítek PPL")}
        </Button>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)" }}>
        {pobockaMaSvoz
          ? tr("Štítek nalepte na krabici – balík vezme pravidelný svoz PPL.")
          : tr("Pobočka odeslání nemá pravidelný svoz PPL: balík se štítkem podejte na výdejním místě PPL.")}
        {" "}{tr("Číslo zásilky se zapíše do zásilky, stav se pak aktualizuje sám.")}
      </div>
    </div>
  );
}
