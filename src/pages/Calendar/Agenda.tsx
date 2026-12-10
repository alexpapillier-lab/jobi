import { useMemo, useState, type KeyboardEvent } from "react";
import { Button } from "../../components/ui";
import { ClockIcon, ChevronDownIcon, PlusIcon } from "../../components/icons";
import { StatusBadge } from "../../components/tickets/StatusBadge";
import { ReschedulePopover } from "./ReschedulePopover";
import { TechnikAvatar } from "./VytizeniTechniku";
import {
  addDays,
  formatDayMonth,
  formatTime,
  formatWeekdayDay,
  isSameDay,
  overdueLabel,
  skupinyAgendy,
  type CalendarItem,
  type SkupinaAgendy,
} from "./model";

/**
 * Agenda – aktivní zakázky, reklamace a rezervace z webu podle termínu:
 * Po termínu, Dnes, Zítra, další dny týdne, Příští týden, Později a
 * (sbalené) Bez termínu.
 *
 * Na telefonu je řádek karta: vlevo čas (nad ním den, pod ním „o 2 dny“),
 * uprostřed kód se stavem, zařízení a zákazník, vpravo tlačítko termínu
 * na palec. Na počítači tabulka s rychlými akcemi +1 den a Termín.
 */

export type AkceAgendy = "presunout" | "zalozit";

type Props = {
  /** Položky už profiltrované. */
  items: CalendarItem[];
  now: Date;
  isNarrow: boolean;
  onOpen: (item: CalendarItem) => void;
  onReschedule: (item: CalendarItem, iso: string | null) => void;
  onAkceRezervace?: (item: CalendarItem, akce: AkceAgendy) => void;
  /** Jméno přiděleného technika; null = nepřidělovat / nepřiděleno. */
  jmenoTechnika?: (userId: string | null | undefined) => string | null;
  rozbalenoBez: boolean;
  onRozbalenoBez: (v: boolean) => void;
  poDnech: Map<string, number>;
  otevreno: (d: Date) => boolean;
  /** Filtr nebo hledání něco skrývá – jiný text prázdného stavu. */
  zuzeno: boolean;
  onZrusitZuzeni?: () => void;
  onNovaZakazka?: () => void;
  /** Krátké zvýraznění řádku po změně termínu (id). */
  zvyraznena?: string | null;
};

/** Levý sloupec řádku – podle skupiny. */
function casBunka(group: string, item: CalendarItem, now: Date): { den?: string; hod: string; po?: string } {
  const at = item.expectedAt;
  if (!at) return { hod: "—", den: `přijato ${formatDayMonth(item.createdAt)}` };
  const hod = item.isBooking && item.konec ? `${formatTime(at)}` : formatTime(at);
  if (group === "overdue") {
    const den = isSameDay(at, now) ? "dnes" : isSameDay(at, addDays(now, -1)) ? "včera" : formatWeekdayDay(at);
    return { den, hod, po: overdueLabel(at, now) };
  }
  if (group === "today") {
    const za = at.getTime() - now.getTime();
    return { hod, den: za < 3 * 3_600_000 ? `za ${za < 3_600_000 ? `${Math.max(1, Math.round(za / 60_000))} min` : `${Math.floor(za / 3_600_000)} h`}` : undefined };
  }
  if (group === "nextweek" || group === "later") return { den: formatWeekdayDay(at), hod };
  return { hod };
}

/** +1 den; u zakázky po termínu zítra ve stejný čas (od starého termínu by zůstala po termínu). */
export function plusDen(termin: Date, poTerminu: boolean, now: Date): Date {
  if (!poTerminu) return addDays(termin, 1);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, termin.getHours(), termin.getMinutes());
}

export function Agenda({
  items, now, isNarrow, onOpen, onReschedule, onAkceRezervace, jmenoTechnika, rozbalenoBez, onRozbalenoBez,
  poDnech, otevreno, zuzeno, onZrusitZuzeni, onNovaZakazka, zvyraznena,
}: Props) {
  const groups = useMemo(() => skupinyAgendy(items, now), [items, now]);
  const rezervace = useMemo(() => items.filter((i) => i.isBooking && i.expectedAt), [items]);
  const [reschedule, setReschedule] = useState<{ item: CalendarItem; anchor: HTMLElement } | null>(null);

  if (groups.length === 0) {
    return zuzeno ? (
      <div className="kl-prazdne">
        <h2>Nic neodpovídá</h2>
        <p>Filtr nebo hledání skrývá všechny termíny.</p>
        {onZrusitZuzeni && <Button onClick={onZrusitZuzeni}>Zrušit filtr</Button>}
      </div>
    ) : (
      <div className="kl-prazdne">
        <div className="kl-prazdne__ikona"><ClockIcon size={24} /></div>
        <h2>Zatím žádné termíny</h2>
        <p>Termín nastavíte v detailu zakázky v poli Předpokládaný termín dokončení. U rezervací z webu ho vyplní zákazník.</p>
        {onNovaZakazka && <Button variant="primary" icon={<PlusIcon size={14} />} onClick={onNovaZakazka}>Nová zakázka</Button>}
      </div>
    );
  }

  // Když má každá zakázka termín prázdný, zbyde jen sbalená skupina „Bez termínu“.
  const hasDated = groups.some((g) => !g.collapsible);
  // První viditelná zakázka – na její „Změnit termín“ ukazuje průvodce Kalendáře.
  const prvniViditelna = groups.find((g) => !(g.collapsible && !rozbalenoBez))?.items.find((i) => !i.isBooking) ?? null;

  const radek = (group: SkupinaAgendy, item: CalendarItem) => {
    const tc = casBunka(group.key, item, now);
    const otevri = () => onOpen(item);
    const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        otevri();
      }
    };
    const zarizeni = item.issue && item.issue !== "—" ? `${item.deviceLabel} · ${item.issue}` : item.deviceLabel;
    const technik = !item.isBooking && item.assignedTo && jmenoTechnika ? jmenoTechnika(item.assignedTo) : null;
    const otevrenoTlacitko = reschedule?.item.id === item.id && reschedule.item.type === item.type;

    const stitek = item.isBooking ? (
      <>
        <span className={`kl-stitek ${item.statusLabel.startsWith("Nová") ? "kl-stitek--nova" : "kl-stitek--ok"}`}>{item.statusLabel.replace(" rezervace", "")}</span>
        {(item.kolize ?? 0) > 0 && <span className="kl-stitek kl-stitek--warn">Kolize</span>}
      </>
    ) : item.statusBg ? (
      <StatusBadge label={item.statusLabel} bg={item.statusBg} fg={item.statusFg} isFinal={item.isFinal} />
    ) : (
      <span className="kl-stitek kl-stitek--sede">{item.statusLabel}</span>
    );
    const reklamace = item.isClaim ? <span className="kl-stitek kl-stitek--rez" title="Reklamace">Reklamace</span> : null;

    const terminTlacitko = (
      <Button
        data-tour={item === prvniViditelna ? "calendar-zmenit-termin" : undefined}
        size="sm"
        variant={otevrenoTlacitko ? "primary" : "soft"}
        iconOnly={isNarrow || item.isBooking}
        className={isNarrow ? "kl-termin-btn" : undefined}
        aria-label={item.isBooking ? `Přesunout rezervaci ${item.customerName}` : `Změnit termín ${item.code}`}
        title={item.isBooking ? "Přesunout rezervaci" : item.expectedAt ? "Změnit termín" : "Dát termín"}
        icon={<ClockIcon size={isNarrow ? 18 : 14} />}
        onClick={(e) => {
          e.stopPropagation();
          if (item.isBooking) onAkceRezervace?.(item, "presunout");
          else setReschedule({ item, anchor: e.currentTarget });
        }}
      >
        {isNarrow || item.isBooking ? undefined : item.expectedAt ? "Termín" : "Dát termín"}
      </Button>
    );

    const cls = ["kl-radek", group.key === "overdue" && "kl-radek--po", item.isBooking && "kl-radek--rez", zvyraznena === item.id && "kl-radek--zvyraznena"].filter(Boolean).join(" ");

    return (
      <div
        key={`${item.type}-${item.id}`}
        data-agenda-row
        data-rezervace-polozka={item.isBooking ? item.id : undefined}
        role="button"
        tabIndex={0}
        onClick={otevri}
        onKeyDown={onKey}
        className={cls}
      >
        <div className="kl-cas">
          {isNarrow && tc.den && <div className="kl-cas__den">{tc.den}</div>}
          <div className="kl-cas__hod">{!isNarrow && tc.den && group.key !== "today" ? `${tc.den} ${tc.hod}` : tc.hod}</div>
          {!isNarrow && group.key === "today" && tc.den && <div className="kl-cas__den">{tc.den}</div>}
          {item.isBooking && item.konec && <div className="kl-cas__den">do {formatTime(item.konec)}</div>}
          {tc.po && <span className="kl-cas__po">{tc.po}</span>}
        </div>

        {isNarrow ? (
          <>
            <div className="kl-radek__stred">
              <div className="kl-radek__r1">
                {item.isBooking ? <span className="kl-stitek kl-stitek--rez">Rezervace</span> : <span className="kl-kod">{item.code}</span>}
                {reklamace}
                {stitek}
              </div>
              <div className="kl-text kl-zarizeni">{zarizeni}</div>
              <div className="kl-radek__r3">
                {technik && item.assignedTo && <TechnikAvatar userId={item.assignedTo} jmeno={technik} />}
                <span className="kl-text">{item.customerName}</span>
              </div>
            </div>
            {terminTlacitko}
          </>
        ) : (
          <>
            <div style={{ display: "flex", gap: 4, alignItems: "center", minWidth: 0 }}>
              {item.isBooking ? <span className="kl-stitek kl-stitek--rez">Rezervace</span> : <span className="kl-kod">{item.code}</span>}
            </div>
            <div className="kl-text kl-zarizeni" title={zarizeni}>{zarizeni}</div>
            <div className="kl-text kl-zakaznik" title={item.customerName}>{item.customerName}</div>
            <div style={{ display: "flex", gap: 4, alignItems: "center", minWidth: 0, flexWrap: "wrap" }}>{reklamace}{stitek}</div>
            <div>{technik && item.assignedTo && <TechnikAvatar userId={item.assignedTo} jmeno={technik} />}</div>
            <div className="kl-akce">
              {item.isBooking ? (
                <Button size="sm" variant="primary" onClick={(e) => { e.stopPropagation(); onAkceRezervace?.(item, "zalozit"); }}>
                  Založit zakázku
                </Button>
              ) : item.expectedAt ? (
                <Button
                  size="sm"
                  variant="ghost"
                  title={group.key === "overdue" ? "Zítra ve stejný čas" : "Posunout termín o den"}
                  aria-label={`Posunout ${item.code} o den`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onReschedule(item, plusDen(item.expectedAt!, group.key === "overdue", now).toISOString());
                  }}
                >
                  +1 den
                </Button>
              ) : null}
              {terminTlacitko}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div>
      {!hasDated && (
        <div className="kl-prazdne" style={{ paddingBottom: 20 }}>
          <h2>Žádné zakázky s termínem</h2>
          <p>Termín nastavíte tlačítkem u zakázky níže (rozbalte Bez termínu) nebo v detailu zakázky.</p>
        </div>
      )}

      {groups.map((group) => {
        const collapsed = group.collapsible && !rozbalenoBez;
        const cls = ["kl-skupina", group.danger && "kl-skupina--danger", group.key === "today" && "kl-skupina--dnes"].filter(Boolean).join(" ");
        const obsah = (
          <>
            {group.title}
            <span className="kl-skupina__pocet">{group.items.length}</span>
            {group.collapsible && (
              <span aria-hidden="true" style={{ display: "inline-flex", transform: collapsed ? "rotate(-90deg)" : "none", transition: "transform 0.15s ease" }}>
                <ChevronDownIcon size={14} />
              </span>
            )}
          </>
        );
        return (
          <section key={group.key} aria-label={group.title} data-skupina={group.key} data-den={group.den}>
            {group.collapsible ? (
              <button type="button" data-agenda-group-toggle aria-expanded={!collapsed} onClick={() => onRozbalenoBez(!rozbalenoBez)} className={cls}>
                {obsah}
              </button>
            ) : (
              <h2 className={cls}>{obsah}</h2>
            )}
            {!collapsed && group.items.map((item) => radek(group, item))}
          </section>
        );
      })}

      {reschedule && (
        <ReschedulePopover
          key={`${reschedule.item.type}-${reschedule.item.id}`}
          item={reschedule.item}
          anchor={reschedule.anchor}
          dole={isNarrow}
          now={now}
          poDnech={poDnech}
          rezervace={rezervace}
          otevreno={otevreno}
          onCommit={(iso) => onReschedule(reschedule.item, iso)}
          onClose={() => setReschedule(null)}
        />
      )}
    </div>
  );
}
