import { useMemo, useState } from "react";
import { Button } from "../../components/ui";
import { DateTimePicker } from "../../components/DateTimePicker";
import { Spodek } from "./Spodek";
import { formatTime, formatWeekdayDay, isoDen, overdueLabel, pluralTerminy, rychleVolby, type CalendarItem } from "./model";
import { tr } from "../../i18n/preklad";

/**
 * „Změnit termín“ u zakázky v agendě.
 *
 * Rychlé volby (za 2 h, dnes 17:00, zítra 10:00, další otevřený den, +1 den)
 * se uloží jedním klepnutím a u každé je vidět, kolik termínů ten den už je.
 * Vlastní den a čas je dvoufázový (vybrat → Uložit), aby klikání po dnech
 * nesypalo zápisy do databáze. Když nový termín padne na rezervaci z webu,
 * okno na to upozorní.
 *
 * Na telefonu panel zespodu, na počítači bublina u tlačítka.
 */

type Props = {
  item: CalendarItem;
  anchor: HTMLElement | null;
  dole: boolean;
  now: Date;
  /** Termíny na den (isoDen → počet) – u rychlých voleb. */
  poDnech: Map<string, number>;
  /** Otevřené rezervace s termínem – kvůli upozornění na souběh. */
  rezervace: CalendarItem[];
  otevreno: (d: Date) => boolean;
  onCommit: (iso: string | null) => void;
  onClose: () => void;
};

export function ReschedulePopover({ item, anchor, dole, now, poDnech, rezervace, otevreno, onCommit, onClose }: Props) {
  const value = item.expectedAt ? item.expectedAt.toISOString() : null;
  const [draft, setDraft] = useState<string | null>(value);
  const volby = useMemo(() => rychleVolby(now, item.expectedAt, otevreno), [now, item.expectedAt, otevreno]);

  const commit = (iso: string | null) => {
    onCommit(iso);
    onClose();
  };

  /* Souběh s rezervací z webu: nový termín uvnitř návštěvy (nebo do hodiny před ní). */
  const soubeh = useMemo(() => {
    if (!draft || draft === value) return null;
    const t = new Date(draft).getTime();
    return rezervace.find((r) => r.expectedAt && !r.celyDen && t >= r.expectedAt.getTime() - 3_600_000 && t < (r.konec ?? r.expectedAt).getTime()) ?? null;
  }, [draft, value, rezervace]);

  const dirty = draft !== value;
  const po = item.expectedAt && item.expectedAt.getTime() < now.getTime();

  return (
    <Spodek ariaLabel={tr("Změnit termín")} dataTour="calendar-termin" anchor={anchor} dole={dole} sirka={380} onClose={onClose}>
      <div className="kl-spodek__titul">{tr("Změnit termín")}</div>
      <div className="kl-spodek__sub">
        <span className="kl-kod">{item.code}</span>
        {" · "}
        {item.expectedAt ? (
          <>
            {tr("nyní {kdy}", { kdy: `${formatWeekdayDay(item.expectedAt)} ${formatTime(item.expectedAt)}` })}
            {po && <b style={{ color: "var(--danger-text)" }}> {tr("({zpozdeni} po termínu)", { zpozdeni: overdueLabel(item.expectedAt, now) })}</b>}
          </>
        ) : (
          tr("zatím bez termínu")
        )}
      </div>

      <div className="kl-volby">
        {volby.map((v) => {
          const n = poDnech.get(v.den) ?? 0;
          const sub = !otevreno(new Date(v.iso)) ? tr("zavřeno") : v.klic === "plus1" ? tr("od původního") : v.klic === "za2h" ? formatTime(new Date(v.iso)) : n === 0 ? tr("volno") : pluralTerminy(n);
          return (
            <button key={v.klic} type="button" className="kl-volba" onClick={() => commit(v.iso)}>
              {v.popisek}
              <small>{sub}</small>
            </button>
          );
        })}
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <div className="kl-spodek__popisek">{tr("Jiný den a čas")}</div>
        <DateTimePicker value={draft} onChange={setDraft} inputStyle={{ fontSize: 16, padding: "10px 12px", minHeight: 44 }} />
        {draft && dirty && isoDen(new Date(draft)) !== isoDen(now) && (
          <div className="small" style={{ fontSize: 12, color: "var(--muted)" }}>
            {tr("Ten den: {terminy}", { terminy: pluralTerminy(poDnech.get(isoDen(new Date(draft))) ?? 0) })}
          </div>
        )}
      </div>

      {soubeh && (
        <div className="kl-upozorneni" role="status">
          {tr("V tu dobu je rezervace z webu ({jmeno}, {cas}).", { jmeno: soubeh.customerName, cas: formatTime(soubeh.expectedAt!) })}
        </div>
      )}

      <div className="kl-spodek__paticka">
        <Button variant="ghost" onClick={() => commit(null)} disabled={value === null}>
          {tr("Bez termínu")}
        </Button>
        {!dole && <Button variant="ghost" onClick={onClose}>{tr("Zrušit")}</Button>}
        <Button variant="primary" onClick={() => commit(draft)} disabled={!dirty}>
          {tr("Uložit termín")}
        </Button>
      </div>
    </Spodek>
  );
}
