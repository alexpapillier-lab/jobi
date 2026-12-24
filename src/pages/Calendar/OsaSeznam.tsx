import { Fragment, useMemo } from "react";
import { barvyPruhu } from "../../lib/barvyStavu";
import { addDays, computeTimelineRange, formatTime, isOverdue, isoDen, isSameDay, nazevDne, type CalendarItem, type TimelineView } from "./model";
import { tr } from "../../i18n/preklad";

/**
 * Časová osa na telefonu: místo tabulky o osmi sloupcích dny pod sebou,
 * v každém položky seřazené podle času a v dnešku čára „teď“.
 * Zakázka patří ke dni svého termínu (dokončená ke dni dokončení),
 * rezervace ke dni návštěvy. Bez termínu tu nic není – to ukazuje agenda.
 */
export function OsaSeznam({ items, view, baseDate, now, onOpen }: {
  items: CalendarItem[];
  view: TimelineView;
  baseDate: Date;
  now: Date;
  onOpen: (item: CalendarItem) => void;
}) {
  const { rangeStart, rangeEnd } = useMemo(() => computeTimelineRange(view, baseDate), [view, baseDate]);

  const dny = useMemo(() => {
    const podleDne = new Map<string, { item: CalendarItem; kdy: Date }[]>();
    for (const item of items) {
      const kdy = item.isFinal && item.completedAt ? item.completedAt : item.expectedAt;
      if (!kdy || kdy < rangeStart || kdy >= rangeEnd) continue;
      const k = isoDen(kdy);
      if (!podleDne.has(k)) podleDne.set(k, []);
      podleDne.get(k)!.push({ item, kdy });
    }
    const out: { den: Date; polozky: { item: CalendarItem; kdy: Date }[] }[] = [];
    for (let d = new Date(rangeStart); d < rangeEnd; d = addDays(d, 1)) {
      const polozky = (podleDne.get(isoDen(d)) ?? []).sort((a, b) => a.kdy.getTime() - b.kdy.getTime());
      // Měsíc: jen dny, kde něco je – 31 prázdných řádků by nikdo neprocházel.
      if (view === "month" && polozky.length === 0 && !isSameDay(d, now)) continue;
      out.push({ den: new Date(d), polozky });
    }
    return out;
  }, [items, rangeStart, rangeEnd, view, now]);

  if (dny.length === 0) {
    return (
      <div className="kl-prazdne">
        <h2>{tr("V tomto měsíci nic")}</h2>
        <p>{tr("Žádné zakázky ani rezervace s termínem.")}</p>
      </div>
    );
  }

  return (
    <div>
      {dny.map(({ den, polozky }) => {
        const dnes = isSameDay(den, now);
        let tedVlozeno = !dnes;
        return (
          <section key={isoDen(den)} aria-label={nazevDne(den)}>
            <div className={`kl-skupina${dnes ? " kl-skupina--dnes" : ""}`}>
              {nazevDne(den)}{dnes ? tr(" · dnes") : ""}
              <span className="kl-skupina__pocet">{polozky.length}</span>
            </div>
            <div className="kl-osa-den">
              {polozky.length === 0 && <div className="kl-osa-prazdno">{tr("Nic naplánováno.")}</div>}
              {polozky.map(({ item, kdy }) => {
                const pred = !tedVlozeno && kdy.getTime() > now.getTime();
                if (pred) tedVlozeno = true;
                const barvy = item.isBooking
                  ? { background: "var(--info-soft)", color: "var(--info-text)" }
                  : barvyPruhu(item.statusBg || "var(--accent)", item.statusFg);
                const cas = item.isBooking && item.konec ? `${formatTime(kdy)}–${formatTime(item.konec)}` : formatTime(kdy);
                return (
                  <Fragment key={`${item.type}-${item.id}`}>
                    {pred && <div className="kl-osa-ted">{tr("teď {cas}", { cas: formatTime(now) })}</div>}
                    <button
                      type="button"
                      className={`kl-osa-radek${isOverdue(item, now) ? " kl-osa-radek--po" : ""}`}
                      style={barvy}
                      onClick={() => onOpen(item)}
                      aria-label={`${item.isBooking ? tr("Rezervace {jmeno}", { jmeno: item.customerName }) : item.code} – ${item.deviceLabel}, ${cas}${isOverdue(item, now) ? tr(" (po termínu)") : ""}`}
                    >
                      <span className="kl-osa-radek__l">
                        {item.isBooking ? tr("Rezervace") : <span className="kl-kod">{item.code}</span>} · {item.deviceLabel}
                      </span>
                      <span className="kl-osa-radek__cas">{cas}</span>
                    </button>
                  </Fragment>
                );
              })}
              {!tedVlozeno && <div className="kl-osa-ted">{tr("teď {cas}", { cas: formatTime(now) })}</div>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
