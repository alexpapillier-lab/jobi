import { addDays, isoDen, startOfDay, startOfWeek } from "./model";
import { tr, trN } from "../../i18n/preklad";
import { datumText } from "../../i18n/format";

/**
 * Pás týdne: sedm dní s počtem termínů a pruhem vytížení. Klepnutí na den
 * skočí na jeho skupinu v agendě. Minulé dny a dny bez termínů jsou jen pro
 * informaci, zavřené dny (podle otevírací doby rezervací) jsou ztlumené.
 */
export function TydenniPas({ now, poDnech, otevreno, kompaktni, onDen }: {
  now: Date;
  poDnech: Map<string, number>;
  otevreno: (d: Date) => boolean;
  /** Na počítači bez čísla dne (název „po 7“ stačí). */
  kompaktni?: boolean;
  onDen: (den: string) => void;
}) {
  const pondeli = startOfWeek(now);
  const dnes = startOfDay(now).getTime();
  const dny = Array.from({ length: 7 }, (_, i) => addDays(pondeli, i));
  const max = Math.max(5, ...dny.map((d) => poDnech.get(isoDen(d)) ?? 0));

  return (
    <div className="kl-tyden" role="group" aria-label={tr("Termíny tento týden")}>
      {dny.map((d) => {
        const k = isoDen(d);
        const n = poDnech.get(k) ?? 0;
        const minuly = d.getTime() < dnes;
        const jeDnes = d.getTime() === dnes;
        const zavreno = !otevreno(d);
        const nazev = datumText(d, { weekday: "short" });
        const cls = ["kl-den", jeDnes && "kl-den--dnes", minuly && "kl-den--minuly", !minuly && !jeDnes && zavreno && n === 0 && "kl-den--zavreno"].filter(Boolean).join(" ");
        return (
          <button
            key={k}
            type="button"
            className={cls}
            disabled={minuly || n === 0}
            aria-current={jeDnes ? "date" : undefined}
            aria-label={trN(n, "{den}: {n} termínů", "{den}: {n} termínů", "{den}: {n} termínů", { den: datumText(d, { weekday: "long", day: "numeric", month: "numeric" }) })}
            onClick={() => onDen(k)}
          >
            <div className="kl-den__nazev">{kompaktni ? `${nazev} ${d.getDate()}` : nazev}</div>
            {!kompaktni && <div className="kl-den__cislo">{d.getDate()}</div>}
            <div className="kl-den__pruh">{n > 0 && <i className={n >= 6 && n === max ? "kl-plno" : undefined} style={{ width: `${Math.max(12, Math.round((n / max) * 100))}%` }} />}</div>
            {!kompaktni && <div className="kl-den__pocet">{n > 0 ? n : "–"}</div>}
          </button>
        );
      })}
    </div>
  );
}
