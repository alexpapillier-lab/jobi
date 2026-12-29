import { useEffect, useState } from "react";
import { useBranches } from "../context/BranchContext";
import { druhStavu, nactiStavTelefonu, telefonyProPobocku, type TelefonStav } from "../lib/smsIphone";
import { datumCasText } from "../i18n/format";
import { tr } from "../i18n/preklad";
import { ConfirmDialog } from "./ConfirmDialog";

const INTERVAL_MS = 30_000;

function popis(t: TelefonStav): string {
  const druh = druhStavu(t);
  const casti = [
    druh === "pripojeno"
      ? tr("Telefon je připravený")
      : druh === "nemuze"
        ? `${tr("Telefon teď nemůže posílat SMS")}. ${tr("Zkontrolujte signál, SIM kartu a že je Jobi SMS v iPhonu nastavená jako výchozí aplikace pro zprávy.")}`
        : `${tr("Telefon se neozývá")}. ${tr("Otevřete v něm aplikaci Jobi SMS a nechte ji puštěnou na nabíječce.")}`,
    druh !== "pripojeno" && t.naposledy_at ? tr("Naposledy se ozval {kdy}.", { kdy: datumCasText(new Date(t.naposledy_at), { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) }) : "",
    t.ceka > 0 ? tr("Čeká na odeslání: {n}", { n: t.ceka }) : "",
  ].filter(Boolean).join(" ");
  return t.pobocka ? `${t.pobocka}: ${casti}` : casti;
}

/**
 * Stav iPhonu, přes který servis posílá SMS (aplikace Jobi SMS). Vidí ho jen
 * servis se spárovaným telefonem; bez něj se po prvním dotazu dál neptá.
 */
export function IphoneStatus({ serviceId, compact = false }: { serviceId: string | null; compact?: boolean }) {
  const { activeBranchId } = useBranches();
  const [stav, setStav] = useState<{ serviceId: string; telefony: TelefonStav[] } | null>(null);
  const [otevreno, setOtevreno] = useState(false);

  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    let bezTelefonu = false;
    const nacti = async () => {
      if (bezTelefonu || document.visibilityState !== "visible") return;
      try {
        const telefony = await nactiStavTelefonu(serviceId);
        if (zruseno) return;
        bezTelefonu = telefony.length === 0;
        setStav({ serviceId, telefony });
      } catch {
        // Výpadek spojení není výpadek telefonu: nechá se poslední známý stav.
      }
    };
    const poZmene = () => { bezTelefonu = false; void nacti(); };
    void nacti();
    const id = window.setInterval(() => void nacti(), INTERVAL_MS);
    const onViditelnost = () => void nacti();
    document.addEventListener("visibilitychange", onViditelnost);
    window.addEventListener("jobi:sms-telefon", poZmene);
    return () => {
      zruseno = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onViditelnost);
      window.removeEventListener("jobi:sms-telefon", poZmene);
    };
  }, [serviceId]);

  const telefony = stav && stav.serviceId === serviceId ? telefonyProPobocku(stav.telefony, activeBranchId) : [];
  if (!telefony.length) return null;

  const spatne = telefony.filter((t) => druhStavu(t) !== "pripojeno");
  const vPoradku = spatne.length === 0;
  const text = vPoradku
    ? tr("iPhone připojen")
    : spatne.some((t) => druhStavu(t) === "probudit") ? tr("Probudit iPhone") : tr("iPhone neposílá SMS");
  const podrobnosti = telefony.map(popis).join("\n\n");
  const barva = vPoradku ? "var(--success)" : "var(--danger)";

  return (
    <>
      <button
        type="button"
        data-testid="iphone-stav"
        data-stav={vPoradku ? "pripojeno" : "problem"}
        aria-label={`${tr("SMS přes iPhone")}: ${text}`}
        title={podrobnosti}
        onClick={() => setOtevreno(true)}
        style={{
          display: "flex", alignItems: "center", justifyContent: compact ? "center" : "flex-start", gap: 6,
          width: "100%", minWidth: 0, boxSizing: "border-box", overflow: "hidden",
          padding: compact ? "8px 4px" : "6px 10px", borderRadius: compact ? 12 : 8,
          border: `1px solid color-mix(in srgb, ${barva} 35%, transparent)`,
          background: `color-mix(in srgb, ${barva} 13%, transparent)`,
          color: barva, fontFamily: "inherit", fontSize: 12, fontWeight: 600, cursor: "pointer",
        }}
      >
        <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <rect x="6" y="2" width="12" height="20" rx="2.5" />
          {/* Tvar se liší i bez barvy: fajfka × vykřičník. */}
          <path d={vPoradku ? "M9.5 12l2 2 3-4" : "M12 7.5v5M12 16.5h.01"} />
        </svg>
        {!compact && <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</span>}
      </button>
      <ConfirmDialog open={otevreno} title={tr("SMS přes iPhone")} message={podrobnosti} confirmLabel={tr("Zavřít")} onConfirm={() => setOtevreno(false)} onDismiss={() => setOtevreno(false)} />
    </>
  );
}
