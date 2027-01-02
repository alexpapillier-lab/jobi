import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { createPortal } from "react-dom";
import { Button, Input, Label } from "../../../components/ui";
import { XIcon } from "../../../components/icons";
import { useIsNarrow } from "../../../hooks/useIsNarrow";
import type { StatusMeta } from "../../../state/StatusesStore";
import {
  ACTION_LABELS,
  DRUHY_PREDANI,
  DRUH_PREDANI_LABELS,
  EVENT_LABELS,
  SPECIAL_TRIGGERS,
  TEMPLATE_VARIABLES,
  TRIGGER_LABELS,
  automatickyNazev,
  popisekPromenne,
  describeRule,
  druhPredani,
  predaniPlatiProAkci,
  substituteTemplate,
  type ActionType,
  type AutomationEvent,
  type AutomationRule,
  type TriggerType,
} from "../../../lib/automations";
import { zkratit } from "../../../lib/rychleOdpovedi";
import { getHandoffOptions } from "../../../lib/handoffOptions";
import { nactiServiceConfig } from "../../../lib/serviceSettingsSync";
import { rozborSms, hlaskaPrilisDlouha, useSmsNastaveni, type DoplnkySms, type UcelSms } from "../../../lib/smsNahled";
import { useCisloSms } from "../../../lib/smsIphone";
import {
  SAMPLE_VARS,
  SMS_SINGLE_LIMIT,
  SMS_UNICODE_LIMIT,
  draftToRulePayload,
  validateDraft,
  type HourUnit,
  type RuleDraft,
} from "./helpers";
import { tr, trD } from "../../../i18n/preklad";
import { Tr } from "../../../i18n/Tr";

// bez-prekladu-od: vzory textů pro zákazníka a na doklad, píšou se v jazyce zpráv servisu
const VZOR_ODPOVEDI = "Dobrý den, zakázka {{code}} je hotová. {{service_name}}, {{service_address}}";
const VZOR_SMS = "Dobrý den, zakázka {{code}} je ve stavu {{status}}.";
const VZOR_PREDMETU = "Zakázka {{code}} – {{status}}";
const VZOR_EMAILU = "Dobrý den {{customer_name}}, …";
const VZOR_POPLATKU = "Skladné";
// bez-prekladu-do

const selectStyle: React.CSSProperties = { width: "100%" };

const textareaStyle: React.CSSProperties = {
  ...selectStyle,
  resize: "vertical",
  lineHeight: 1.45,
  minHeight: 88,
};

const checkboxLabelStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  fontSize: "var(--text-base)",
  color: "var(--text)",
  cursor: "pointer",
  minHeight: 28,
};

function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", minWidth: 0 }}>
      <Label>{label}</Label>
      {children}
      {hint ? <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>{hint}</div> : null}
    </div>
  );
}

/**
 * Způsoby převzetí z Nastavení servisu (Zakázky → Způsoby předání).
 * Jen pro zobrazení, ke kterému druhu který způsob patří – pravidlo ukládá druh.
 */
function useZpusobyPrevzeti(serviceId: string | undefined): string[] {
  const [zpusoby, setZpusoby] = useState<string[]>(() => getHandoffOptions().receiveMethods);
  useEffect(() => {
    if (!serviceId) return;
    let zruseno = false;
    void nactiServiceConfig(serviceId).then((r) => {
      if (zruseno || r.stav !== "ok") return;
      const prijem = (r.config as { handoffOptions?: { receiveMethods?: unknown } }).handoffOptions?.receiveMethods;
      if (Array.isArray(prijem)) setZpusoby(prijem.filter((v): v is string => typeof v === "string"));
    });
    return () => { zruseno = true; };
  }, [serviceId]);
  return zpusoby;
}

function StatusSelect({ value, onChange, statuses }: { value: string; onChange: (v: string) => void; statuses: StatusMeta[] }) {
  return (
    <select aria-label={tr("Stav")} className="ui-input" value={value} onChange={(e) => onChange(e.target.value)} style={selectStyle}>
      {!value && <option value="">{tr("– vyberte stav –")}</option>}
      {value && !statuses.some((s) => s.key === value) && <option value={value}>{tr("(neznámý stav: {value})", { value })}</option>}
      {statuses.map((s) => (
        <option key={s.key} value={s.key}>{s.isFinal ? tr("{stav} (koncový)", { stav: s.label }) : s.label}</option>
      ))}
    </select>
  );
}

function HoursInput({
  value, unit, onValue, onUnit, placeholder,
}: { value: string; unit: HourUnit; onValue: (v: string) => void; onUnit: (u: HourUnit) => void; placeholder?: string }) {
  return (
    <div style={{ display: "flex", gap: "var(--space-2)", minWidth: 0 }}>
      <Input aria-label={tr("Počet")} type="number" min={1} step={1} inputMode="numeric" value={value} placeholder={placeholder} onChange={(e) => onValue(e.target.value)} style={{ flex: "1 1 80px", minWidth: 0 }} />
      <select aria-label={tr("Jednotka času")} className="ui-input" value={unit} onChange={(e) => onUnit(e.target.value as HourUnit)} style={{ ...selectStyle, width: "auto", flex: "0 0 auto" }}>
        <option value="hours">{tr("hodin")}</option>
        <option value="days">{tr("dní")}</option>
      </select>
    </div>
  );
}

/**
 * Textové pole se šablonou: čipy proměnných vloží `{{klíč}}` na pozici
 * kurzoru a pod polem je náhled se vzorovými hodnotami. Proměnné a vzorové
 * hodnoty jdou vyměnit (karta Žádost o recenzi má vlastní sadu s odkazem).
 */
export function TemplateArea({
  value, onChange, rows = 4, counter, placeholder, variables = TEMPLATE_VARIABLES, samples = SAMPLE_VARS, preview: previewText, nazevServisu, doplnky, ucel = "servisni", diakritika = false,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  counter?: boolean;
  placeholder?: string;
  variables?: Array<{ key: string; label: string; sample: string }>;
  samples?: Record<string, string>;
  /** Vlastní náhled místo prostého dosazení vzorových hodnot. */
  preview?: string;
  /** Skutečný název servisu pro podpis SMS (jinak vzorový). */
  nazevServisu?: string | null;
  /** Podpis a dovětek STOP podle Nastavení → SMS (jinak výchozí). */
  doplnky?: DoplnkySms | null;
  /** Druh SMS – u marketingu a recenze se podpis i dovětek připojí vždy. */
  ucel?: UcelSms;
  /** SMS z vlastního čísla (iPhone) jde s háčky a čárkami. */
  diakritika?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const insert = (key: string) => {
    const el = ref.current;
    const token = `{{${key}}}`;
    if (!el) { onChange(value + token); return; }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };
  const preview = previewText ?? substituteTemplate(value, samples);
  // SMS se počítá z toho, co opravdu odejde (s dosazenými hodnotami), ne ze šablony.
  // Počítá se text, který skutečně odejde: s podpisem servisu (pokud v textu
  // není) a u první zprávy zákazníkovi i s odhlášením STOP.
  const podpis = nazevServisu || samples.service_name || "";
  const volby = { doplnky, ucel, diakritika };
  const dalsi = rozborSms(previewText ?? substituteTemplate(value, samples), podpis, false, volby);
  const prvni = rozborSms(previewText ?? substituteTemplate(value, samples), podpis, true, volby);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
      <textarea ref={ref} value={value} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="ui-input ui-textarea" style={textareaStyle} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {variables.map((v) => (
          <button
            key={v.key}
            type="button"
            title={tr("{label} – např. {sample}", { label: popisekPromenne(v), sample: v.sample })}
            className="ui-dotyk"
            onClick={() => insert(v.key)}
            style={{
              padding: "3px 8px",
              borderRadius: "var(--radius-pill)",
              border: "1px solid var(--border)",
              background: "var(--panel-2)",
              color: "var(--text)",
              fontSize: "var(--text-xs)",
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {popisekPromenne(v)}
          </button>
        ))}
      </div>
      {counter && value.trim() && (
        <div style={{ fontSize: "var(--text-sm)", color: prvni.prilisDlouha ? "var(--danger-text)" : dalsi.segmentu > 1 ? "var(--warning-text)" : "var(--muted)" }}>
          {tr("{znaku} znaků · {segmentu} SMS", { znaku: dalsi.znaku, segmentu: dalsi.segmentu })}
          {prvni.segmentu !== dalsi.segmentu && <> {tr("(první zpráva zákazníkovi {segmentu} SMS)", { segmentu: prvni.segmentu })}</>}
          {" · "}
          {dalsi.gsm7
            ? tr("Bez diakritiky: {SMS_SINGLE_LIMIT} znaků na SMS (znaky jako € [ ] { } ~ se počítají dvakrát).", { SMS_SINGLE_LIMIT })
            : tr("Obsahuje znaky mimo GSM (např. emoji): jen {SMS_UNICODE_LIMIT} znaků na SMS.", { SMS_UNICODE_LIMIT })}
          {dalsi.doplnenaIdentifikace && " " + tr("Na konec se doplní podpis „{radekPodpisu}“, protože text servis nepodepisuje.", { radekPodpisu: dalsi.radekPodpisu ?? "" })}
          {prvni.doplnenoOdhlaseni && " " + tr("První zpráva zákazníkovi končí „{dovetek}“.", { dovetek: prvni.dovetek ?? "" })}
          {" " + tr("Počty už to zahrnují (se vzorovými údaji).")}
          {prvni.prilisDlouha && <div style={{ fontWeight: 700 }}>{hlaskaPrilisDlouha(prvni)} {tr("Taková SMS se neodešle.")}</div>}
        </div>
      )}
      {value.trim() && (
        <div style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--radius-xs)", background: "var(--panel-2)", border: "1px dashed var(--border)", fontSize: "var(--text-base)", color: "var(--text)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 700, marginBottom: 2 }}>{tr("Náhled se vzorovými údaji")}</div>
          {/* U SMS přesně to, co odejde (podpis, bez diakritiky); u e-mailu text šablony. */}
          {counter ? dalsi.text : preview}
          {counter && prvni.text !== dalsi.text && (
            <>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)", fontWeight: 700, marginTop: "var(--space-2)", marginBottom: 2 }}>{tr("První zpráva zákazníkovi")}</div>
              {prvni.text}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function RuleEditor({
  initial,
  statuses,
  saving,
  onCancel,
  onSave,
  serviceId,
}: {
  serviceId?: string;
  initial: RuleDraft;
  statuses: StatusMeta[];
  saving: boolean;
  onCancel: () => void;
  onSave: (draft: RuleDraft) => void;
}) {
  const [draft, setDraft] = useState<RuleDraft>(initial);
  const [touched, setTouched] = useState(false);
  const smsNastaveni = useSmsNastaveni(serviceId);
  // Má-li servis telefon, odejde text z něj s diakritikou (delší zprávy = víc SMS).
  const iphone = useCisloSms(serviceId)?.iphone === true;
  const nazevServisu = smsNastaveni?.nazev ?? null;
  const [potvrditZavreni, setPotvrditZavreni] = useState(false);
  const narrow = useIsNarrow();
  const zpusobyPrevzeti = useZpusobyPrevzeti(serviceId);
  const statusLabel = (key: string) => statuses.find((s) => s.key === key)?.label ?? key;

  useEffect(() => setDraft(initial), [initial]);

  /**
   * Zavření editoru. Pravidlo obsahuje text SMS i celý e-mail, často několik
   * odstavců – kliknutí vedle okna nebo Escape je nesmí jen tak zahodit.
   */
  const rozepsano = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);
  const zavri = useCallback(() => {
    if (rozepsano) {
      setPotvrditZavreni(true);
      return;
    }
    onCancel();
  }, [onCancel, rozepsano]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); zavri(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [zavri]);

  const set = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const payload = useMemo(() => draftToRulePayload(draft), [draft]);
  /** Rychlá odpověď v SMS chatu: jen název a text, nic se nespouští samo. */
  const rucni = draft.triggerType === "manual";
  const autoName = useMemo(() => {
    if (rucni) { const nazev = draft.smsTemplate.trim() ? zkratit(draft.smsTemplate) : ""; return { ulozit: nazev, ukazat: nazev }; }
    if (!payload) return { ulozit: "", ukazat: "" };
    const fake: AutomationRule = { id: "", service_id: "", name: "", active: true, sort_order: 0, ...payload };
    // Uloží se česky (uvidí ho celý servis), na obrazovce je v jazyce rozhraní.
    return { ulozit: automatickyNazev(fake, statusLabel), ukazat: describeRule(fake, statusLabel) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, statuses, rucni, draft.smsTemplate]);
  const nadpis = rucni
    ? (draft.id ? tr("Upravit rychlou odpověď") : tr("Nová rychlá odpověď"))
    : (draft.id ? tr("Upravit pravidlo") : tr("Nové pravidlo"));
  const errors = validateDraft(draft);
  const repeating = draft.triggerType === "status_age" && draft.actionType !== "add_fee" && !!draft.repeatValue.trim();

  const submit = () => {
    setTouched(true);
    if (errors.length) return;
    onSave({ ...draft, name: draft.name.trim() || autoName.ulozit });
  };

  const twoCol: React.CSSProperties = narrow
    ? { display: "grid", gridTemplateColumns: "1fr", gap: "var(--space-3)" }
    : { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" };

  const overlay = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={nadpis}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: narrow ? "flex-end" : "center", justifyContent: "center", zIndex: 10000, padding: narrow ? 0 : "var(--space-4)" }}
      onClick={zavri}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--panel)",
          border: "1px solid var(--border)",
          borderRadius: narrow ? "var(--radius-lg) var(--radius-lg) 0 0" : "var(--radius-lg)",
          boxShadow: "var(--shadow)",
          width: narrow ? "100%" : "min(760px, 100%)",
          maxHeight: narrow ? "92vh" : "90vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-3)", padding: "var(--space-4) var(--space-5)", borderBottom: "1px solid var(--border)" }}>
          <div style={{ fontWeight: 900, fontSize: "var(--text-lg)", color: "var(--text)" }}>{nadpis}</div>
          <Button variant="ghost" size="sm" iconOnly aria-label={tr("Zavřít")} icon={<XIcon size={16} />} onClick={zavri} />
        </div>

        <div style={{ overflowY: "auto", padding: "var(--space-4) var(--space-5)", display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
          {rucni && (
            <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>
              <Tr t="Rychlá odpověď se nikdy nepošle sama. V SMS chatu ji vyberete tlačítkem <strong>Rychlé odpovědi</strong>, jobi doplní údaje zakázky a text vloží do pole zprávy. Odešlete ho až vy." strong={(o) => <strong>{o}</strong>} />
            </div>
          )}
          {rucni && (
            <Field label={tr("Text SMS")}>
              <TemplateArea value={draft.smsTemplate} onChange={(v) => set("smsTemplate", v)} counter nazevServisu={nazevServisu} doplnky={smsNastaveni?.doplnky} diakritika={iphone} placeholder={VZOR_ODPOVEDI} />
            </Field>
          )}
          {/* KDY */}
          {!rucni && (<>
          <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <div style={{ fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Kdy")}</div>
            <select className="ui-input" value={draft.triggerType} onChange={(e) => set("triggerType", e.target.value as TriggerType)} style={selectStyle}>
              {(Object.keys(TRIGGER_LABELS) as TriggerType[]).filter((k) => !SPECIAL_TRIGGERS.has(k) || k === draft.triggerType).map((k) => (
                <option key={k} value={k}>{trD(TRIGGER_LABELS[k])}</option>
              ))}
            </select>
            {draft.triggerType === "status_change" && (
              <Field label={tr("Stav zakázky")}>
                <StatusSelect value={draft.triggerStatusKey} onChange={(v) => set("triggerStatusKey", v)} statuses={statuses} />
              </Field>
            )}
            {draft.triggerType === "status_age" && (
              <div style={twoCol}>
                <Field label={tr("Stav zakázky")}>
                  <StatusSelect value={draft.triggerStatusKey} onChange={(v) => set("triggerStatusKey", v)} statuses={statuses} />
                </Field>
                <Field label={tr("Déle než")}>
                  <HoursInput value={draft.afterValue} unit={draft.afterUnit} onValue={(v) => set("afterValue", v)} onUnit={(u) => set("afterUnit", u)} placeholder="3" />
                </Field>
                {draft.actionType !== "add_fee" && <Field label={tr("Opakovat každých")} hint={tr("Prázdné = spustí se jen jednou.")}>
                  <HoursInput value={draft.repeatValue} unit={draft.repeatUnit} onValue={(v) => set("repeatValue", v)} onUnit={(u) => set("repeatUnit", u)} placeholder={tr("jednou")} />
                </Field>}
              </div>
            )}
            {draft.triggerType === "event" && (
              <Field label={tr("Událost")}>
                <select className="ui-input" value={draft.event} onChange={(e) => set("event", e.target.value as AutomationEvent)} style={selectStyle}>
                  {(Object.keys(EVENT_LABELS) as AutomationEvent[]).map((k) => (
                    <option key={k} value={k}>{trD(EVENT_LABELS[k])}</option>
                  ))}
                </select>
              </Field>
            )}
          </section>

          {/* CO */}
          <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <div style={{ fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Co")}</div>
            <select className="ui-input" value={draft.actionType} onChange={(e) => set("actionType", e.target.value as ActionType)} style={selectStyle}>
              {(Object.keys(ACTION_LABELS) as ActionType[]).map((k) => (
                <option key={k} value={k}>{trD(ACTION_LABELS[k])}</option>
              ))}
            </select>
            {draft.actionType === "sms" && (
              <>
                <Field label={tr("Druh SMS")}>
                  <select className="ui-input" value={draft.smsUcel} onChange={(e) => set("smsUcel", e.target.value as "servisni" | "marketing")} style={selectStyle}>
                    <option value="servisni">{tr("Servisní oznámení k zakázce (posílá se, dokud zákazník neodvolá)")}</option>
                    <option value="marketing">{tr("Marketing / nabídka (jen zákazníkům se souhlasem)")}</option>
                  </select>
                </Field>
                <Field label={tr("Text SMS")}>
                  <TemplateArea value={draft.smsTemplate} onChange={(v) => set("smsTemplate", v)} counter nazevServisu={nazevServisu} doplnky={smsNastaveni?.doplnky} diakritika={iphone} ucel={draft.smsUcel} placeholder={VZOR_SMS} />
                </Field>
              </>
            )}
            {draft.actionType === "email" && (
              <>
                <Field label={tr("Předmět")}>
                  <Input value={draft.emailSubject} onChange={(e) => set("emailSubject", e.target.value)} placeholder={VZOR_PREDMETU} />
                </Field>
                <Field label={tr("Text e-mailu")}>
                  <TemplateArea value={draft.emailBody} onChange={(v) => set("emailBody", v)} rows={7} placeholder={VZOR_EMAILU} />
                </Field>
              </>
            )}
            {draft.actionType === "set_status" && (
              <Field label={tr("Cílový stav")}>
                <StatusSelect value={draft.actionStatusKey} onChange={(v) => set("actionStatusKey", v)} statuses={statuses} />
              </Field>
            )}
            {draft.actionType === "add_fee" && (
              <div style={twoCol}>
                <Field label={tr("Název položky")}>
                  <Input value={draft.feeName} onChange={(e) => set("feeName", e.target.value)} placeholder={VZOR_POPLATKU} />
                </Field>
                <Field label={tr("Částka (Kč)")}>
                  <Input type="number" min={1} step={1} inputMode="decimal" value={draft.feeAmount} onChange={(e) => set("feeAmount", e.target.value)} placeholder="50" />
                </Field>
                <label style={checkboxLabelStyle}>
                  <input type="checkbox" checked={draft.feePerDay} onChange={(e) => set("feePerDay", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                  {tr("Za každý den ve stavu")}
                </label>
              </div>
            )}
            {draft.actionType === "notify" && (
              <Field label={tr("Poznámka technikovi")}>
                <TemplateArea value={draft.notifyMessage} onChange={(v) => set("notifyMessage", v)} rows={3} placeholder={tr("Zakázka {{code}} čeká už {{days}} dní.")} />
              </Field>
            )}
          </section>

          {/* PODMÍNKY */}
          <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
            <div style={{ fontWeight: 800, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Podmínky", undefined, "pravidla")}</div>
            <label style={checkboxLabelStyle}>
              <input type="checkbox" checked={draft.skipFinal} onChange={(e) => set("skipFinal", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
              {tr("Nespouštět u zakázek v koncovém stavu")}
            </label>
            {!repeating && (
              <label style={checkboxLabelStyle}>
                <input type="checkbox" checked={draft.oncePerTicket} onChange={(e) => set("oncePerTicket", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                {tr("Na každou zakázku jen jednou")}
              </label>
            )}
            <label style={checkboxLabelStyle}>
              <input type="checkbox" checked={draft.quotePending} onChange={(e) => set("quotePending", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
              {tr("Jen dokud zákazník nerozhodl o odeslané cenové nabídce")}
            </label>
            {draft.actionType === "sms" && (
              <label style={checkboxLabelStyle}>
                <input type="checkbox" checked={draft.requirePhone} onChange={(e) => set("requirePhone", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                {tr("Přeskočit, když zákazník nemá telefon")}
              </label>
            )}
            {draft.actionType === "sms" && draft.smsUcel === "servisni" && (iphone || draft.bezSouhlasu) && (
              <label style={{ ...checkboxLabelStyle, alignItems: "flex-start" }}>
                <input type="checkbox" checked={draft.bezSouhlasu} onChange={(e) => set("bezSouhlasu", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)", marginTop: 2 }} />
                <span>
                  {tr("Poslat i bez zapsaného souhlasu")}
                  <span style={{ display: "block", color: "var(--muted)", fontSize: "var(--text-sm)" }}>{tr("Jen z vlastního čísla přes Jobi SMS. Kdo SMS odvolal nebo poslal STOP, zprávu nedostane.")}</span>
                </span>
              </label>
            )}
            {draft.actionType === "email" && (
              <label style={checkboxLabelStyle}>
                <input type="checkbox" checked={draft.requireEmail} onChange={(e) => set("requireEmail", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                {tr("Přeskočit, když zákazník nemá e-mail")}
              </label>
            )}
            {predaniPlatiProAkci(draft.actionType) && (
              <>
                <label style={checkboxLabelStyle}>
                  <input type="checkbox" checked={draft.handoffFilter} onChange={(e) => set("handoffFilter", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
                  {tr("Jen podle způsobu předání")}
                </label>
                {draft.handoffFilter && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", paddingLeft: 26 }}>
                    {DRUHY_PREDANI.map((druh) => {
                      const zpusoby = zpusobyPrevzeti.filter((z) => druhPredani(z) === druh);
                      return (
                        <label key={druh} style={{ ...checkboxLabelStyle, alignItems: "flex-start" }}>
                          <input
                            type="checkbox"
                            checked={draft.handoffKinds.includes(druh)}
                            onChange={(e) => set("handoffKinds", e.target.checked ? [...draft.handoffKinds, druh] : draft.handoffKinds.filter((k) => k !== druh))}
                            style={{ width: 18, height: 18, accentColor: "var(--accent)", marginTop: 2 }}
                          />
                          <span>
                            {trD(DRUH_PREDANI_LABELS[druh])}
                            {zpusoby.length > 0 && (
                              <span style={{ color: "var(--muted)", fontSize: "var(--text-sm)" }}> – {zpusoby.map((z) => tr("„{nazev}“", { nazev: z })).join(", ")}</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                    <div style={{ fontSize: "var(--text-sm)", color: "var(--muted)" }}>
                      {tr("Rozhoduje, jak se zařízení vrací zákazníkovi. Když to na zakázce není, rozhoduje způsob převzetí. Zakázka bez vyplněného způsobu předání (nebo s vlastním textem, který jobi nepozná) se bere jako osobní, aby se na nikoho nezapomnělo.")}
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          </>)}

          {/* NÁZEV + ZAPNUTO */}
          <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <Field label={rucni ? tr("Název v nabídce") : tr("Název pravidla")} hint={!draft.name.trim() && autoName.ukazat ? tr("Doplní se automaticky: {nazev}", { nazev: autoName.ukazat }) : undefined}>
              <Input value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder={autoName.ukazat || (rucni ? tr("Např. Hotovo k vyzvednutí") : tr("Např. Připomínka vyzvednutí"))} />
            </Field>
            <label style={checkboxLabelStyle}>
              <input type="checkbox" checked={draft.active} onChange={(e) => set("active", e.target.checked)} style={{ width: 18, height: 18, accentColor: "var(--accent)" }} />
              {rucni ? tr("Nabízet v SMS chatu") : tr("Zapnuto")}
            </label>
          </section>

          {touched && errors.length > 0 && (
            <div role="alert" style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--radius-xs)", background: "var(--danger-soft)", color: "var(--danger-text)", fontSize: "var(--text-sm)", fontWeight: 600 }}>
              {errors.map((e) => <div key={e}>{e}</div>)}
            </div>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", padding: "var(--space-3) var(--space-5)", borderTop: "1px solid var(--border)", flexWrap: "wrap" }}>
          <ConfirmDialog
            open={potvrditZavreni}
            title={tr("Zahodit rozepsané pravidlo?")}
            message={tr("Změny v automatizaci nejsou uložené. Když editor zavřete, přijdete o ně.")}
            confirmLabel={tr("Zahodit")}
            cancelLabel={tr("Zpět k úpravám")}
            variant="danger"
            onConfirm={() => { setPotvrditZavreni(false); onCancel(); }}
            onCancel={() => setPotvrditZavreni(false)}
          />
          <Button variant="ghost" onClick={zavri} disabled={saving}>{tr("Zrušit")}</Button>
          <Button variant="primary" onClick={submit} disabled={saving}>{saving ? tr("Ukládám…") : tr("Uložit")}</Button>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
