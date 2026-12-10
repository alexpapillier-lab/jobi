import { useRef, useState } from "react";
import { Button, Input } from "../../components/ui";
import { stavZasilkyText, type Zasilka } from "../../lib/zasilky";

export function datumZasilky(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function StitekStavu({ z }: { z: Pick<Zasilka, "status"> }) {
  const trida = z.status === "draft" ? "koncept" : z.status === "sent" ? "cesta" : z.status === "received" ? "prevzato" : "storno";
  return <span className={`zs-stitek zs-stitek--${trida}`}>{stavZasilkyText(z.status)}</span>;
}

export function pocetZakazek(n: number): string {
  return `${n} ${n === 1 ? "zakázka" : n >= 2 && n <= 4 ? "zakázky" : "zakázek"}`;
}

/** 4. pád: „Převzít 1 zakázku / 3 zakázky / 5 zakázek“. */
export function pocetZakazek4(n: number): string {
  return `${n} ${n === 1 ? "zakázku" : n >= 2 && n <= 4 ? "zakázky" : "zakázek"}`;
}

const svg = (d: string, size = 20) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const IkonaPrijem = () => svg("M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2");
export const IkonaKrabice = () => svg("M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8");
export const IkonaPozor = () => svg("M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z");
export const IkonaAuto = (p: { size?: number }) => svg("M1 3h15v13H1zM16 8h4l3 3v5h-7V8zM8 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM21 18.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", p.size ?? 20);
export const IkonaSken = () => svg("M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M11 8v8M15 8v8M18 8v8");

/**
 * Pole „naskenujte nebo napište číslo zakázky“. Čtečka čárových kódů
 * píše jako klávesnice a končí Enterem, takže stačí obyčejné pole.
 * `onKod` vrací text hlášky (co se stalo) – zobrazí se pod polem.
 */
export function PoleCisla({ popis, akce, onKod, dataTour, disabled }: {
  popis: string;
  akce: string;
  onKod: (kod: string) => Promise<{ ok: boolean; text: string }>;
  dataTour?: string;
  disabled?: boolean;
}) {
  const [hodnota, setHodnota] = useState("");
  const [hlaska, setHlaska] = useState<{ ok: boolean; text: string } | null>(null);
  const [pracuje, setPracuje] = useState(false);
  const pole = useRef<HTMLInputElement>(null);
  const odeslat = async () => {
    const kod = hodnota.trim();
    if (!kod || pracuje || disabled) return;
    setPracuje(true);
    try {
      const r = await onKod(kod);
      setHlaska(r);
      if (r.ok) setHodnota("");
    } finally {
      setPracuje(false);
      // Po chybě text označit – další sken ho přepíše, místo aby se připsal za něj.
      requestAnimationFrame(() => { pole.current?.focus(); pole.current?.select(); });
    }
  };
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <form className="zs-sken" data-tour={dataTour} onSubmit={(e) => { e.preventDefault(); void odeslat(); }}>
        <span className="zs-sken__ikona"><IkonaSken /></span>
        <Input
          ref={pole}
          value={hodnota}
          onChange={(e) => { setHodnota(e.target.value); if (hlaska) setHlaska(null); }}
          placeholder={popis}
          aria-label={popis}
          autoComplete="off"
          enterKeyHint="go"
        />
        <Button type="submit" size="sm" variant="soft" disabled={disabled || pracuje || !hodnota.trim()}>{akce}</Button>
      </form>
      {hlaska && (
        <div role="status" style={{ fontSize: 12, fontWeight: 600, color: hlaska.ok ? "var(--success-text)" : "var(--danger-text)" }}>{hlaska.text}</div>
      )}
    </div>
  );
}
