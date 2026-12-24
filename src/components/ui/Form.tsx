import { useId, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Input } from "./Input";
import { tr } from "../../i18n/preklad";

/**
 * Formulářové prvky – jeden vzhled pro celé Nastavení (a kdekoli jinde).
 *
 * Dřív si každá stránka nastavení stylovala <select>, <textarea> a čísla
 * vlastním objektem stylů (`pole`, `input`, `stylPole`…) – výběry měly
 * pokaždé jinou výšku a šipku, jednotky („Kč/h“, „měsíců“) visely vedle
 * pole a nápověda byla jednou nad polem, jednou pod ním. Vzhled je v ui.css
 * (.ui-field, .ui-select, .ui-textarea, .ui-input-unit, .ui-switch).
 */

/**
 * Pole s popiskem, nápovědou pod ním a chybou.
 *
 * Popisek je skutečný <label for>, takže klik na něj dá fokus do pole
 * a odečítač obrazovky pole pojmenuje. `children` dostane id přes render
 * funkci, nebo se id předá ručně (`htmlFor`).
 */
export function Field({
  label,
  hint,
  error,
  required = false,
  optional = false,
  htmlFor,
  children,
  className = "",
  dataTour,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  /** Ukáže „(nepovinné)“ – kde je většina polí povinná. */
  optional?: boolean;
  htmlFor?: string;
  children: ReactNode | ((ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode);
  className?: string;
  dataTour?: string;
}) {
  const auto = useId();
  const id = htmlFor ?? `pole-${auto}`;
  const hintId = hint ? `${id}-napoveda` : undefined;
  const errorId = error ? `${id}-chyba` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={["ui-field", className].filter(Boolean).join(" ")} data-tour={dataTour}>
      <label className="ui-field__label" htmlFor={id}>
        {label}
        {required && <span className="ui-field__required" aria-hidden="true">*</span>}
        {optional && <span className="ui-field__optional">{tr("(nepovinné)")}</span>}
      </label>
      {typeof children === "function" ? children({ id, describedBy, invalid: !!error }) : children}
      {error ? <div className="ui-field__error" id={errorId} role="alert">{error}</div> : null}
      {hint ? <div className="ui-field__hint" id={hintId}>{hint}</div> : null}
    </div>
  );
}

/** Výběr se stejnou výškou a šipkou všude (i v tmavém režimu). */
export function Select({
  className = "",
  invalid = false,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean; ref?: Ref<HTMLSelectElement> }) {
  return (
    <select
      className={["ui-input", "ui-select", invalid ? "ui-input--invalid" : "", className].filter(Boolean).join(" ")}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
}

/** Víceřádkové pole – roste jen svisle, řádkování pro delší text. */
export function Textarea({
  className = "",
  invalid = false,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean; ref?: Ref<HTMLTextAreaElement> }) {
  return (
    <textarea
      className={["ui-input", "ui-textarea", invalid ? "ui-input--invalid" : "", className].filter(Boolean).join(" ")}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
}

/**
 * Číslo (nebo krátký text) s jednotkou uvnitř pole: „800 Kč/h“, „24 měsíců“.
 * `width` je šířka celého pole včetně jednotky.
 */
export function InputWithUnit({
  unit,
  width = 140,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { unit: string; width?: number | string; invalid?: boolean; ref?: Ref<HTMLInputElement> }) {
  return (
    <span className="ui-input-unit" style={{ width }}>
      {/* Místo pro jednotku podle její délky – „Kč/h“ i „měsíců“ se vejdou a číslo pod ně nezajede. */}
      <Input inputMode={rest.type === "number" ? "decimal" : undefined} {...rest} style={{ paddingRight: `calc(${unit.length}ch + 22px)`, ...rest.style }} />
      <span className="ui-input-unit__unit" aria-hidden="true">{unit}</span>
    </span>
  );
}

/** Přepínač zapnuto/vypnuto. Je to pořád checkbox (role, klávesnice, štítek). */
export function Switch({
  className = "",
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { ref?: Ref<HTMLInputElement> }) {
  return <input type="checkbox" role="switch" className={["ui-switch", className].filter(Boolean).join(" ")} {...rest} />;
}

/** Barva: kolečko výběru + hex v textovém poli vedle. */
export function ColorField({
  value,
  onChange,
  fallback = "#2563eb",
  ariaLabel,
}: {
  value: string;
  onChange: (hex: string) => void;
  /** Co ukázat v kolečku, když hodnota není platný #rrggbb. */
  fallback?: string;
  ariaLabel: string;
}) {
  const platna = /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return (
    <span className="ui-color">
      <input type="color" value={platna} onChange={(e) => onChange(e.target.value)} aria-label={ariaLabel} />
      {/* bez-prekladu: hex je název zápisu barvy */}
      <Input value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${ariaLabel} (hex)`} style={{ width: 110, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }} maxLength={7} />
    </span>
  );
}

/**
 * Pokročilé volby schované pod rozbalením – zřídka používané věci,
 * aby nepřekážely těm běžným.
 */
export function Advanced({ label = tr("Pokročilé"), children, defaultOpen = false }: { label?: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="ui-advanced" open={defaultOpen || undefined}>
      <summary>
        <svg className="ui-advanced__sipka" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        {label}
      </summary>
      {children}
    </details>
  );
}
