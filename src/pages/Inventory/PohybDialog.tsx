import { useId, useState } from "react";
import { Button, Field, Input, Select } from "../../components/ui";
import { InventoryDialog } from "./InventoryDialog";
import { DUVODY_VYDEJE, pohybSkladu, presunSkladu, type NovyStav } from "../../lib/skladPohyby";
import type { DilSkladu } from "./SeznamDilu";
import { tr, trD, trText } from "../../i18n/preklad";
import { ksText } from "../../i18n/format";

export type DruhPohybu = "prijem" | "vydej" | "presun";

const NADPIS: Record<DruhPohybu, string> = { prijem: trText("Příjem na sklad"), vydej: trText("Výdej ze skladu"), presun: trText("Přesun mezi sklady") };

/**
 * Příjem, výdej nebo přesun jednoho dílu. Jde přes RPC (jedna transakce,
 * kontrola práv a zápis do historie pohybů s důvodem). Vrací nové stavy,
 * rodič je dosadí do dat i do snímku – nic dalšího se neukládá.
 */
export function PohybDialog({
  druh,
  dil,
  sklady,
  vychoziSkladId,
  predZapisem,
  onZavrit,
  onHotovo,
}: {
  druh: DruhPohybu | null;
  dil: DilSkladu | null;
  sklady: { id: string; name: string }[];
  vychoziSkladId: string;
  /** Dopsání rozdělaných změn skladu, ať pohyb nestaví na starém stavu. */
  predZapisem: () => Promise<void>;
  onZavrit: () => void;
  onHotovo: (stavy: NovyStav[], hlaska: string) => void;
}) {
  const open = !!druh && !!dil;
  return (
    <InventoryDialog open={open} onClose={onZavrit} title={druh ? trD(NADPIS[druh]) : ""} subtitle={dil?.name} width={460}>
      {open && (
        <FormularPohybu
          key={`${druh}-${dil.id}`}
          druh={druh}
          dil={dil}
          sklady={sklady}
          vychoziSkladId={vychoziSkladId}
          predZapisem={predZapisem}
          onZavrit={onZavrit}
          onHotovo={onHotovo}
        />
      )}
    </InventoryDialog>
  );
}

function FormularPohybu({
  druh,
  dil,
  sklady,
  vychoziSkladId,
  predZapisem,
  onZavrit,
  onHotovo,
}: {
  druh: DruhPohybu;
  dil: DilSkladu;
  sklady: { id: string; name: string }[];
  vychoziSkladId: string;
  predZapisem: () => Promise<void>;
  onZavrit: () => void;
  onHotovo: (stavy: NovyStav[], hlaska: string) => void;
}) {
  const ks = (id: string) => dil.stockByWarehouse[id] ?? 0;
  /* U výdeje a přesunu má smysl začít skladem, kde něco leží. */
  const prvniSKusy = sklady.find((s) => ks(s.id) > 0)?.id;
  const [sklad, setSklad] = useState(() =>
    druh === "prijem" ? vychoziSkladId || sklady[0]?.id || "" : (ks(vychoziSkladId) > 0 ? vychoziSkladId : prvniSKusy) || vychoziSkladId || sklady[0]?.id || "",
  );
  const [cil, setCil] = useState(() => sklady.find((s) => s.id !== sklad)?.id ?? "");
  const [pocet, setPocet] = useState("1");
  const [duvod, setDuvod] = useState(DUVODY_VYDEJE[0]);
  const [poznamka, setPoznamka] = useState("");
  const [pracuje, setPracuje] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);
  const idPoctu = useId();

  const n = Math.round(Number(pocet));
  const maxKs = druh === "prijem" ? 100000 : ks(sklad);
  const platne = Number.isFinite(n) && n >= 1 && n <= maxKs && !!sklad && (druh !== "presun" || (!!cil && cil !== sklad));

  const potvrdit = async () => {
    if (!platne || pracuje) return;
    setPracuje(true);
    setChyba(null);
    try {
      await predZapisem();
      const r =
        druh === "presun"
          ? await presunSkladu(dil.id, sklad, cil, n)
          : await pohybSkladu(sklad, [{ productId: dil.id, qty: n }], druh, druh === "vydej" ? [duvod, poznamka.trim()].filter(Boolean).join(" – ") : poznamka);
      if (!r.data) {
        setChyba(r.error);
        return;
      }
      const jmeno = (id: string) => sklady.find((s) => s.id === id)?.name ?? tr("sklad");
      const hlaska =
        druh === "prijem" ? tr("Přijato {ks}", { ks: ksText(n) }) : druh === "vydej" ? tr("Vydáno {ks}", { ks: ksText(n) }) : tr("Přesunuto {ks}: {sklad} → {cil}", { ks: ksText(n), sklad: jmeno(sklad), cil: jmeno(cil) });
      onHotovo(r.data, sklady.length > 1 && druh !== "presun" ? `${hlaska} (${jmeno(sklad)})` : hlaska);
      onZavrit();
    } finally {
      setPracuje(false);
    }
  };

  return (
    <form
      style={{ display: "grid", gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault();
        void potvrdit();
      }}
    >
      {sklady.length > 1 && (
        <div style={{ display: "grid", gridTemplateColumns: druh === "presun" ? "1fr 1fr" : "1fr", gap: 10 }}>
          <Field label={druh === "presun" ? tr("Ze skladu") : druh === "prijem" ? tr("Do skladu") : tr("Ze skladu")}>
            {({ id }) => (
              <Select id={id} value={sklad} onChange={(e) => setSklad(e.target.value)}>
                {sklady.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}{druh !== "prijem" ? ` (${ksText(ks(s.id))})` : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {druh === "presun" && (
            <Field label={tr("Do skladu")}>
              {({ id }) => (
                <Select id={id} value={cil} onChange={(e) => setCil(e.target.value)}>
                  {sklady.filter((s) => s.id !== sklad).map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({ksText(ks(s.id))})</option>
                  ))}
                </Select>
              )}
            </Field>
          )}
        </div>
      )}

      <Field
        label={tr("Počet kusů")}
        htmlFor={idPoctu}
        hint={druh === "prijem" ? tr("Teď skladem {ks} ks, po příjmu {po}.", { ks: ks(sklad), po: ksText(ks(sklad) + (platne ? n : 0)) }) : tr("Ve skladu je {ks}.", { ks: ksText(ks(sklad)) })}
      >
        <div className="sk-krokovac sk-krokovac--velky">
          <button type="button" aria-label={tr("O kus méně")} disabled={!(n > 1)} onClick={() => setPocet(String(Math.max(1, (n || 1) - 1)))}>−</button>
          <input
            id={idPoctu}
            inputMode="numeric"
            value={pocet}
            onChange={(e) => setPocet(e.target.value.replace(/[^\d]/g, ""))}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" aria-label={tr("O kus více")} disabled={n >= maxKs} onClick={() => setPocet(String((n || 0) + 1))}>+</button>
        </div>
      </Field>

      {druh === "vydej" && (
        <Field label={tr("Důvod výdeje")} hint={tr("Díly na zakázku se odepisují samy při dokončení zakázky.")}>
          {({ id }) => (
            <Select id={id} value={duvod} onChange={(e) => setDuvod(e.target.value)}>
              {DUVODY_VYDEJE.map((d) => <option key={d} value={d}>{trD(d)}</option>)}
            </Select>
          )}
        </Field>
      )}
      {druh !== "presun" && (
        <Field label={tr("Poznámka")} optional>
          {({ id }) => (
            <Input
              id={id}
              value={poznamka}
              maxLength={300}
              placeholder={druh === "prijem" ? tr("Např. číslo dodacího listu") : ""}
              onChange={(e) => setPoznamka(e.target.value)}
            />
          )}
        </Field>
      )}

      {druh !== "prijem" && ks(sklad) === 0 && (
        <div className="sk-rada">{tr("V tomhle skladu není žádný kus.")}</div>
      )}
      {chyba && <div className="sk-rada" role="alert" style={{ background: "var(--danger-soft)", color: "var(--danger-text)" }}>{chyba}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button variant="ghost" onClick={onZavrit}>{tr("Zrušit")}</Button>
        <Button type="submit" variant={druh === "vydej" ? "danger" : "primary"} disabled={!platne || pracuje}>
          {pracuje ? tr("Ukládám…") : druh === "prijem" ? tr("Přijmout {ks}", { ks: ksText(platne ? n : "") }) : druh === "vydej" ? tr("Vydat {ks}", { ks: ksText(platne ? n : "") }) : tr("Přesunout {ks}", { ks: ksText(platne ? n : "") })}
        </Button>
      </div>
    </form>
  );
}
