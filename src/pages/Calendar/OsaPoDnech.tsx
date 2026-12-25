import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import { TechnikAvatar } from "./VytizeniTechniku";
import {
  addDays, casPolozky, computeTimelineRange, dniVServisu, formatTime, isoDen, isOverdue, isSameDay, kdyNaOse, mrizkaMesice,
  rozdelOsu, startOfDay, startOfWeek, terminNaDen, type CalendarItem, type TimelineView,
} from "./model";
import { tr, trN } from "../../i18n/preklad";
import { datumText, denMesic, denZkratka } from "../../i18n/format";

/**
 * Časová osa nového vzhledu: sloupec je den termínu, ne řádek na zakázku.
 * Týden = sedm sloupců s kartami (a zvlášť „Po termínu“ a „Bez termínu“),
 * den = hodiny otevřeného dne, měsíc = kalendář. Kartu lze přetáhnout na jiný
 * den – hodina termínu zůstává. Se seskupením má každý technik svůj řádek.
 */

const NIKDO = "__nikdo__";
const MIME = "application/x-jobi-osa";

type Technik = { userId: string; jmeno: string };

export type OsaPoDnechProps = {
  items: CalendarItem[];
  view: TimelineView;
  baseDate: Date;
  now: Date;
  uzky: boolean;
  /** Řádky podle techniků (jen týden na počítači). */
  seskupit: boolean;
  technici: Technik[];
  otevreno: (d: Date) => boolean;
  konecDne: string;
  zvyraznena: string | null;
  onOpen: (item: CalendarItem) => void;
  onReschedule: (item: CalendarItem, iso: string) => void;
  /** Klik na den v měsíci nebo v pásu na telefonu. */
  onDen: (den: Date) => void;
};

const klic = (i: CalendarItem) => `${i.type}-${i.id}`;
/** Přetáhnout jde jen otevřená zakázka nebo reklamace – rezervace má termín u zákazníka. */
const lzeTahnout = (i: CalendarItem) => !i.isBooking && !i.isFinal;

export function OsaPoDnech(p: OsaPoDnechProps) {
  const { items, view, baseDate, now, uzky } = p;
  const rozdeleni = useMemo(() => rozdelOsu(items, now), [items, now]);
  const [tazena, setTazena] = useState<string | null>(null);
  const [cil, setCil] = useState<string | null>(null);
  const jmena = useMemo(() => new Map(p.technici.map((t) => [t.userId, t.jmeno])), [p.technici]);
  const podleKlice = useMemo(() => new Map(items.map((i) => [klic(i), i])), [items]);

  const pust = (den: Date) => (e: DragEvent) => {
    e.preventDefault();
    const item = podleKlice.get(e.dataTransfer.getData(MIME));
    setCil(null);
    setTazena(null);
    if (!item || !lzeTahnout(item)) return;
    if (item.expectedAt && isSameDay(item.expectedAt, den) && !isOverdue(item, now)) return;
    p.onReschedule(item, terminNaDen(item, den, p.konecDne));
  };
  /** Vlastnosti sloupce nebo buňky dne, do které lze kartu pustit. Do minulosti termín přetáhnout nejde. */
  const dnesek = startOfDay(now).getTime();
  const cilDne = (den: Date, id = isoDen(den)) => den.getTime() < dnesek ? {} : ({
    "data-cil": cil === id ? "" : undefined,
    onDragOver: (e: DragEvent) => { if (tazena) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (cil !== id) setCil(id); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setCil((c) => (c === id ? null : c)); },
    onDrop: pust(den),
  });

  const karta = (item: CalendarItem, maly = false): ReactNode => {
    const po = !item.isBooking && isOverdue(item, now);
    const kdy = kdyNaOse(item);
    const cas = kdy ? casPolozky(item, kdy) : "";
    const datum = po && kdy && !isSameDay(kdy, now) ? `${denMesic(kdy)} ` : "";
    const tah = lzeTahnout(item) && !uzky;
    const jmeno = item.assignedTo ? jmena.get(item.assignedTo) : undefined;
    const tridy = ["osa-karta", maly && "osa-karta--mala", po && "osa-karta--po", item.isBooking && "osa-karta--rez", item.isFinal && "osa-karta--hotovo", tazena === klic(item) && "osa-karta--tazena", p.zvyraznena === item.id && "osa-karta--nova"].filter(Boolean).join(" ");
    const popis = `${item.isBooking ? tr("Rezervace {jmeno}", { jmeno: item.customerName }) : item.code} – ${item.deviceLabel}${cas ? `, ${datum}${cas}` : tr(", bez termínu")}${po ? tr(" (po termínu)") : ""}`;
    return (
      <button
        key={klic(item)}
        type="button"
        className={tridy}
        style={{ ["--osa-barva" as string]: item.isBooking ? "var(--info, #2563eb)" : item.statusBg || "var(--accent)" }}
        draggable={tah}
        onDragStart={tah ? (e) => { e.dataTransfer.setData(MIME, klic(item)); e.dataTransfer.effectAllowed = "move"; setTazena(klic(item)); } : undefined}
        onDragEnd={tah ? () => { setTazena(null); setCil(null); } : undefined}
        onClick={() => p.onOpen(item)}
        aria-label={popis}
        title={maly ? popis : tah ? tr("Klik otevře, přetažením na jiný den změníte termín") : undefined}
      >
        {maly ? (
          <>{cas && <b className="osa-karta__cas">{cas.split("–")[0]}</b>}<span className="osa-karta__nazev">{item.deviceLabel || item.code}</span></>
        ) : (
          <>
            <span className="osa-karta__nazev">{item.deviceLabel || item.code}</span>
            <span className="osa-karta__radek">
              {cas && <b className="osa-karta__cas">{datum}{cas}</b>}
              <span className="osa-karta__kdo">{item.customerName}</span>
              {jmeno && item.assignedTo && <TechnikAvatar userId={item.assignedTo} jmeno={jmeno} />}
            </span>
            <span className="osa-karta__radek osa-karta__stav">
              {item.isBooking ? tr("Rezervace z webu") : (<><i aria-hidden="true" />{item.statusLabel} · {item.isFinal ? tr("hotovo") : tr("v servisu {n} d", { n: dniVServisu(item, now) })}</>)}
            </span>
          </>
        )}
      </button>
    );
  };

  const prazdno = (
    <div className="kl-prazdne">
      <h2>{tr("Nic naplánováno")}</h2>
      <p>{tr("V tomto období nemá termín žádná zakázka ani rezervace.")}</p>
    </div>
  );

  /* ---------- Telefon: pás týdne a karty vybraného dne ---------- */
  if (uzky) {
    const tyden = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(baseDate), i));
    const dnesni = rozdeleni.podleDne.get(isoDen(baseDate)) ?? [];
    return (
      <div className="osa osa--telefon">
        <div className="osa-pas" role="group" aria-label={tr("Dny týdne")}>
          {tyden.map((d, i) => {
            const n = (rozdeleni.podleDne.get(isoDen(d)) ?? []).length;
            return (
              <button key={isoDen(d)} type="button" aria-pressed={isSameDay(d, baseDate)} className={`osa-pas__den${p.otevreno(d) ? "" : " osa-pas__den--zavreno"}${isSameDay(d, now) ? " osa-pas__den--dnes" : ""}`} onClick={() => p.onDen(d)} aria-label={trN(n, "{den}, {n} termínů", "{den}, {n} termínů", "{den}, {n} termínů", { den: `${denZkratka(i)} ${denMesic(d)}` })}>
                <span>{denZkratka(i)}</span><b>{d.getDate()}</b>
                <span className="osa-pas__tecky" aria-hidden="true">{"•".repeat(Math.min(n, 3))}</span>
              </button>
            );
          })}
        </div>
        {rozdeleni.poTerminu.length > 0 && (
          <section aria-label={tr("Po termínu")}>
            <h2 className="osa-nadpis osa-nadpis--po">{tr("Po termínu")} <span>{rozdeleni.poTerminu.length}</span></h2>
            <div className="osa-seznam">{rozdeleni.poTerminu.map((i) => karta(i))}</div>
          </section>
        )}
        <section aria-label={tr("Vybraný den")}>
          <h2 className="osa-nadpis">{datumText(baseDate, { weekday: "long", day: "numeric", month: "numeric" })}{isSameDay(baseDate, now) ? tr(" · dnes") : ""} <span>{dnesni.length}</span></h2>
          <div className="osa-seznam">
            {dnesni.length === 0 && <div className="osa-nic">{p.otevreno(baseDate) ? tr("Nic naplánováno.") : tr("Zavřeno.")}</div>}
            {dnesni.map((i) => karta(i))}
          </div>
        </section>
        {rozdeleni.bezTerminu.length > 0 && (
          <section aria-label={tr("Bez termínu")}>
            <h2 className="osa-nadpis">{tr("Bez termínu")} <span>{rozdeleni.bezTerminu.length}</span></h2>
            <div className="osa-seznam">{rozdeleni.bezTerminu.map((i) => karta(i))}</div>
          </section>
        )}
      </div>
    );
  }

  /* ---------- Měsíc: kalendář ---------- */
  if (view === "month") {
    const dny = mrizkaMesice(baseDate);
    /* V měsíci zůstává zakázka po termínu ve svém dni (červeně) – sloupec „Po termínu“ tu není. */
    const vMesici = new Map([...rozdeleni.podleDne].map(([k, v]) => [k, [...v]]));
    for (const i of rozdeleni.poTerminu) {
      const k = isoDen(i.expectedAt!);
      vMesici.set(k, [...(vMesici.get(k) ?? []), i].sort((a, b) => kdyNaOse(a)!.getTime() - kdyNaOse(b)!.getTime()));
    }
    return (
      <div className="osa osa--mesic" role="grid" aria-label={tr("Měsíc")}>
        {Array.from({ length: 7 }, (_, i) => <div key={i} className="osa-hl" role="columnheader">{denZkratka(i)}</div>)}
        {dny.map((d) => {
          const polozky = vMesici.get(isoDen(d)) ?? [];
          const mimo = d.getMonth() !== baseDate.getMonth();
          const zavreno = !p.otevreno(d);
          return (
            <div key={isoDen(d)} role="gridcell" className={`osa-bunka${mimo ? " osa-bunka--mimo" : ""}${zavreno ? " osa-bunka--zavreno" : ""}${isSameDay(d, now) ? " osa-bunka--dnes" : ""}`} {...cilDne(d)}>
              <button type="button" className="osa-bunka__den" onClick={() => p.onDen(d)} aria-label={tr("Otevřít den {den}", { den: denMesic(d) })}>
                <b>{d.getDate()}</b>
                <span>{zavreno && !mimo ? tr("zavřeno") : polozky.length > 0 ? polozky.length : ""}</span>
              </button>
              {polozky.slice(0, 3).map((i) => karta(i, true))}
              {polozky.length > 3 && <button type="button" className="osa-dalsi" onClick={() => p.onDen(d)}>{tr("+ {n} další", { n: polozky.length - 3 })}</button>}
            </div>
          );
        })}
      </div>
    );
  }

  /* ---------- Den: hodiny vlevo, co hoří vpravo ---------- */
  if (view === "day") {
    const polozky = rozdeleni.podleDne.get(isoDen(baseDate)) ?? [];
    const kdykoliv = polozky.filter((i) => i.celyDen);
    const sHodinou = polozky.filter((i) => !i.celyDen);
    const hodiny = sHodinou.map((i) => kdyNaOse(i)!.getHours());
    const konec = Number(p.konecDne.split(":")[0]) || 17;
    const od = Math.min(8, ...hodiny);
    const do_ = Math.max(konec, 17, ...hodiny);
    const dnes = isSameDay(baseDate, now);
    const strana = rozdeleni.poTerminu.length > 0 || rozdeleni.bezTerminu.length > 0;
    return (
      <div className={`osa osa--den${strana ? " osa--den-strana" : ""}`}>
        <div className="osa-hodiny" {...cilDne(baseDate)}>
          <div className={`osa-hl${dnes ? " osa-hl--dnes" : ""}`}>
            {datumText(baseDate, { weekday: "long", day: "numeric", month: "numeric" })}{dnes ? tr(" · dnes") : ""}
            <span>{p.otevreno(baseDate) ? polozky.length || "" : tr("zavřeno")}</span>
          </div>
          {kdykoliv.length > 0 && (
            <div className="osa-hodina" data-osa-kdykoliv>
              <span className="osa-hodina__cas">{tr("kdykoliv")}</span>
              <div className="osa-hodina__telo">{kdykoliv.map((i) => karta(i))}</div>
            </div>
          )}
          {Array.from({ length: do_ - od + 1 }, (_, k) => od + k).map((h) => (
            <div key={h} className={`osa-hodina${dnes && now.getHours() === h ? " osa-hodina--ted" : ""}`}>
              <span className="osa-hodina__cas">{h}:00</span>
              <div className="osa-hodina__telo">
                {dnes && now.getHours() === h && <div className="osa-ted" style={{ top: `${(now.getMinutes() / 60) * 100}%` }}><span>{tr("teď {cas}", { cas: formatTime(now) })}</span></div>}
                {sHodinou.filter((i) => kdyNaOse(i)!.getHours() === h).map((i) => karta(i))}
              </div>
            </div>
          ))}
        </div>
        {strana && (
          <aside className="osa-strana" aria-label={tr("Po termínu a bez termínu")}>
            {rozdeleni.poTerminu.length > 0 && (<><div className="osa-hl osa-hl--po">{tr("Po termínu")} <span>{rozdeleni.poTerminu.length}</span></div><div className="osa-seznam">{rozdeleni.poTerminu.map((i) => karta(i))}</div></>)}
            {rozdeleni.bezTerminu.length > 0 && (<><div className="osa-hl">{tr("Bez termínu")} <span>{rozdeleni.bezTerminu.length}</span></div><div className="osa-seznam">{rozdeleni.bezTerminu.map((i) => karta(i))}</div></>)}
          </aside>
        )}
      </div>
    );
  }

  /* ---------- Týden: sloupec = den termínu ---------- */
  const { rangeStart } = computeTimelineRange("week", baseDate);
  const tyden = Array.from({ length: 7 }, (_, i) => addDays(rangeStart, i));
  const ukazPo = rozdeleni.poTerminu.length > 0;
  const ukazBez = rozdeleni.bezTerminu.length > 0;
  const vTydnu = tyden.reduce((n, d) => n + (rozdeleni.podleDne.get(isoDen(d)) ?? []).length, 0);
  if (vTydnu === 0 && !ukazPo && !ukazBez) return prazdno;

  const sloupce = [
    ukazPo ? "minmax(150px, 1.1fr)" : null,
    ...tyden.map((d) => (p.otevreno(d) || (rozdeleni.podleDne.get(isoDen(d)) ?? []).length > 0 ? "minmax(124px, 1fr)" : "64px")),
    ukazBez ? "minmax(150px, 1.1fr)" : null,
  ].filter(Boolean).join(" ");

  const hlavicka = (
    <>
      {ukazPo && <div className="osa-hl osa-hl--po" role="columnheader">{tr("Po termínu")} <span>{rozdeleni.poTerminu.length}</span></div>}
      {tyden.map((d, i) => {
        const n = (rozdeleni.podleDne.get(isoDen(d)) ?? []).length;
        return <div key={isoDen(d)} role="columnheader" className={`osa-hl${isSameDay(d, now) ? " osa-hl--dnes" : ""}`}>{tr("{den} {cislo}.", { den: denZkratka(i), cislo: d.getDate() })}{isSameDay(d, now) ? tr(" · dnes") : ""} <span>{n || ""}</span></div>;
      })}
      {ukazBez && <div className="osa-hl" role="columnheader">{tr("Bez termínu")} <span>{rozdeleni.bezTerminu.length}</span></div>}
    </>
  );

  /** Jeden řádek sloupců – buď celý týden, nebo jen zakázky jednoho technika. */
  const radek = (filtr: (i: CalendarItem) => boolean, id: string) => (
    <>
      {ukazPo && <div className="osa-sl osa-sl--po">{rozdeleni.poTerminu.filter(filtr).map((i) => karta(i))}</div>}
      {tyden.map((d) => {
        const polozky = (rozdeleni.podleDne.get(isoDen(d)) ?? []).filter(filtr);
        const zavreno = !p.otevreno(d);
        return (
          <div key={isoDen(d)} className={`osa-sl${isSameDay(d, now) ? " osa-sl--dnes" : ""}${zavreno ? " osa-sl--zavreno" : ""}`} {...cilDne(d, `${id}:${isoDen(d)}`)}>
            {zavreno && polozky.length === 0 && <span className="osa-zavreno">{tr("zavřeno")}</span>}
            {polozky.map((i) => karta(i))}
          </div>
        );
      })}
      {ukazBez && <div className="osa-sl">{rozdeleni.bezTerminu.filter(filtr).map((i) => karta(i))}</div>}
    </>
  );

  if (p.seskupit && p.technici.length > 0) {
    const vse = [...rozdeleni.poTerminu, ...rozdeleni.bezTerminu, ...tyden.flatMap((d) => rozdeleni.podleDne.get(isoDen(d)) ?? [])];
    const znami = new Set(p.technici.map((t) => t.userId));
    const komu = (i: CalendarItem) => (i.assignedTo && znami.has(i.assignedTo) ? i.assignedTo : NIKDO);
    const skupiny = [...p.technici.map((t) => ({ id: t.userId, jmeno: t.jmeno })), { id: NIKDO, jmeno: tr("Nepřiděleno") }]
      .map((s) => ({ ...s, n: vse.filter((i) => komu(i) === s.id).length }))
      .filter((s) => s.n > 0 || s.id !== NIKDO);
    return (
      <div className="osa osa--tyden osa--skupiny" role="grid" aria-label={tr("Týden podle techniků")} style={{ gridTemplateColumns: `140px ${sloupce}` }}>
        <div className="osa-hl" role="columnheader">{tr("Technik")}</div>
        {hlavicka}
        {skupiny.map((s) => (
          <div key={s.id} className="osa-radek" role="row">
            <div className="osa-kdo" role="rowheader">
              {s.id === NIKDO ? <span className="osa-kdo__nikdo" aria-hidden="true">?</span> : <TechnikAvatar userId={s.id} jmeno={s.jmeno} />}
              <span><b>{s.jmeno}</b><small>{s.n === 0 ? tr("nic") : trN(s.n, "{n} položka", "{n} položky", "{n} položek")}</small></span>
            </div>
            {radek((i) => komu(i) === s.id, s.id)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="osa osa--tyden" role="grid" aria-label={tr("Týden po dnech")} style={{ gridTemplateColumns: sloupce }}>
      {hlavicka}
      {radek(() => true, "vse")}
    </div>
  );
}
