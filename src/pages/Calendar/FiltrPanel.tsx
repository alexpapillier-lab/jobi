import { Button } from "../../components/ui";
import { Spodek } from "./Spodek";
import { StatusBadge } from "../../components/tickets/StatusBadge";
import { barvaTechnika, inicialy } from "./VytizeniTechniku";
import { barvaTextu } from "../../lib/zvyrazneniStavu";
import { tr, trN } from "../../i18n/preklad";

/**
 * Filtr kalendáře: předvolby (rozpracované / všechny), technik a stavy.
 * Na telefonu panel zespodu, na počítači bublina u tlačítka Filtr.
 */

export type StavVolby = { key: string; label: string; bg?: string; fg?: string; isFinal: boolean };
export type TechnikVolba = { userId: string; jmeno: string };
/** null = všichni, "nepridelene" = bez technika, jinak user id */
export type FiltrTechnika = string | null;
export const NEPRIDELENE = "nepridelene";

type Props = {
  anchor: HTMLElement | null;
  dole: boolean;
  statuses: StavVolby[];
  /** Prázdná množina = všechny stavy. */
  vybrane: Set<string>;
  onVybrane: (s: Set<string>) => void;
  pocty: Map<string, number>;
  technici: TechnikVolba[];
  mojeId: string | null;
  technik: FiltrTechnika;
  onTechnik: (t: FiltrTechnika) => void;
  /** Kolik položek filtr pustí – na tlačítku „Zobrazit…“. */
  vysledek: number;
  onClose: () => void;
};

export function FiltrPanel({ anchor, dole, statuses, vybrane, onVybrane, pocty, technici, mojeId, technik, onTechnik, vysledek, onClose }: Props) {
  const rozpracovane = statuses.filter((s) => !s.isFinal).map((s) => s.key);
  const jeRozpracovane = vybrane.size === rozpracovane.length && rozpracovane.every((k) => vybrane.has(k));
  const jeVse = vybrane.size === 0;

  const prepni = (key: string) => {
    if (vybrane.size === 0) {
      onVybrane(new Set(statuses.filter((x) => x.key !== key).map((x) => x.key)));
      return;
    }
    const next = new Set(vybrane);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    // Všechny zaškrtnuté = bez filtru.
    onVybrane(next.size === statuses.length ? new Set() : next);
  };

  return (
    <Spodek ariaLabel={tr("Filtr statusů")} dataTour="calendar-filtr-okno" anchor={anchor} dole={dole} sirka={320} onClose={onClose}>
      <div className="kl-spodek__titul">{tr("Filtr")}</div>

      <div className="kl-seg" role="group" aria-label={tr("Předvolby filtru")} style={{ display: "flex" }}>
        <button type="button" aria-pressed={jeRozpracovane} onClick={() => onVybrane(new Set(rozpracovane))}>{tr("Rozpracované")}</button>
        <button type="button" aria-pressed={jeVse} onClick={() => onVybrane(new Set())}>{tr("Všechny")}</button>
      </div>

      {technici.length > 0 && (
        <div style={{ display: "grid", gap: 6 }}>
          <div className="kl-spodek__popisek">{tr("Technik")}</div>
          <div className="kl-cipy-vyber" role="group" aria-label={tr("Technik")}>
            <button type="button" aria-pressed={technik === null} onClick={() => onTechnik(null)}>{tr("Všichni")}</button>
            {mojeId && technici.some((t) => t.userId === mojeId) && (
              <button type="button" aria-pressed={technik === mojeId} onClick={() => onTechnik(mojeId)}>{tr("Jen moje")}</button>
            )}
            {technici
              .filter((t) => t.userId !== mojeId)
              .map((t) => (
                <button key={t.userId} type="button" aria-pressed={technik === t.userId} onClick={() => onTechnik(t.userId)}>
                  <span className="kl-technik-avatar" style={{ background: barvaTechnika(t.userId), color: barvaTextu(barvaTechnika(t.userId)), width: 18, height: 18, fontSize: 9 }}>{inicialy(t.jmeno)}</span>
                  {t.jmeno}
                </button>
              ))}
            <button type="button" aria-pressed={technik === NEPRIDELENE} onClick={() => onTechnik(NEPRIDELENE)}>{tr("Nepřidělené")}</button>
          </div>
        </div>
      )}

      <div style={{ display: "grid" }}>
        <div className="kl-spodek__popisek" style={{ marginBottom: 2 }}>{tr("Stavy")}</div>
        <div style={{ maxHeight: dole ? "38vh" : 280, overflowY: "auto" }}>
          {statuses.map((s) => {
            const checked = vybrane.size === 0 || vybrane.has(s.key);
            const n = pocty.get(s.key) ?? 0;
            return (
              <label key={s.key} className="kl-zaskrt">
                <input type="checkbox" checked={checked} onChange={() => prepni(s.key)} />
                {s.bg ? <StatusBadge label={s.label} bg={s.bg} fg={s.fg} isFinal={s.isFinal} size="md" /> : <span>{s.label}</span>}
                <span className="kl-zaskrt__pocet">{s.isFinal && n === 0 ? tr("jen na časové ose") : n}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="kl-spodek__paticka">
        <Button variant="primary" onClick={onClose} style={dole ? undefined : { width: "100%", justifyContent: "center" }}>
          {trN(vysledek, "Zobrazit {n} položku", "Zobrazit {n} položky", "Zobrazit {n} položek")}
        </Button>
      </div>
    </Spodek>
  );
}
