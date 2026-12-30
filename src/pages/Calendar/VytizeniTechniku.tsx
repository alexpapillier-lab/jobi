import { useMemo } from "react";
import { addDays, isActive, startOfWeek, pluralTerminy, type CalendarItem } from "./model";
import { NEPRIDELENE, type FiltrTechnika, type TechnikVolba } from "./FiltrPanel";
import { tr } from "../../i18n/preklad";
import { barvaTextu } from "../../lib/zvyrazneniStavu";

/**
 * Vytížení techniků tento týden: kolik aktivních zakázek s termínem v tomto
 * týdnu (a po termínu) má kdo přidělených. Klik vyfiltruje agendu.
 * Ukazuje se, jen když servis přiděluje techniky.
 */

const BARVY = ["#7a5af8", "#0e9384", "#dd2590", "#2e90fa", "#f79009", "#669f2a", "#e04f16", "#6172f3"];

export function barvaTechnika(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return BARVY[h % BARVY.length];
}

export function inicialy(jmeno: string): string {
  const casti = jmeno.trim().split(/\s+/).filter(Boolean);
  if (casti.length === 0) return "?";
  return (casti.length > 1 ? casti[0][0] + casti[casti.length - 1][0] : casti[0].slice(0, 2)).toUpperCase();
}

export function TechnikAvatar({ userId, jmeno }: { userId: string; jmeno: string }) {
  return (
    <span className="kl-technik-avatar" style={{ background: barvaTechnika(userId), color: barvaTextu(barvaTechnika(userId)) }} title={jmeno} aria-label={tr("Technik {jmeno}", { jmeno })}>
      {inicialy(jmeno)}
    </span>
  );
}

export function VytizeniTechniku({ items, now, technici, technik, onTechnik }: {
  items: CalendarItem[];
  now: Date;
  technici: TechnikVolba[];
  technik: FiltrTechnika;
  onTechnik: (t: FiltrTechnika) => void;
}) {
  const radky = useMemo(() => {
    const konec = addDays(startOfWeek(now), 7).getTime();
    const pocty = new Map<string, number>();
    for (const i of items) {
      if (i.isBooking || !isActive(i) || !i.expectedAt || i.expectedAt.getTime() >= konec) continue;
      const k = i.assignedTo || NEPRIDELENE;
      pocty.set(k, (pocty.get(k) ?? 0) + 1);
    }
    const out = technici.map((t) => ({ id: t.userId, jmeno: t.jmeno, n: pocty.get(t.userId) ?? 0 }));
    const bez = pocty.get(NEPRIDELENE) ?? 0;
    if (bez > 0) out.push({ id: NEPRIDELENE, jmeno: tr("Bez technika"), n: bez });
    return out.sort((a, b) => b.n - a.n);
  }, [items, now, technici]);

  if (radky.length === 0) return null;
  const max = Math.max(5, ...radky.map((r) => r.n));

  return (
    <section className="kl-box" aria-label={tr("Vytížení techniků")}>
      <div className="kl-box__hlava">
        {tr("Vytížení techniků")} <span className="kl-vpravo" style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>{tr("do konce týdne")}</span>
      </div>
      <div className="kl-box__telo" style={{ gap: 2 }}>
        {radky.map((r) => {
          const barva = r.id === NEPRIDELENE ? "#98a2b3" : barvaTechnika(r.id);
          return (
            <button
              key={r.id}
              type="button"
              className="kl-technik"
              aria-pressed={technik === r.id}
              onClick={() => onTechnik(technik === r.id ? null : r.id)}
              title={technik === r.id ? tr("Zrušit filtr technika") : tr("Jen zakázky: {jmeno}", { jmeno: r.jmeno })}
            >
              <span className="kl-technik-avatar" style={{ background: barva, color: barvaTextu(barva) }}>{r.id === NEPRIDELENE ? "?" : inicialy(r.jmeno)}</span>
              <span style={{ display: "grid", gap: 3, minWidth: 0 }}>
                <span className="kl-technik__jmeno">{r.jmeno}</span>
                <span className="kl-technik__pruh"><i style={{ width: `${Math.round((r.n / max) * 100)}%`, background: barva }} /></span>
              </span>
              <span style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>{pluralTerminy(r.n)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
