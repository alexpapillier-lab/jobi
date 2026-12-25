/**
 * Společný datový model stránky Kalendář.
 *
 * Agenda i časová osa pracují nad stejnou položkou – zakázkou nebo
 * reklamací – jen ji jinak kreslí. Položka drží surová data (vytvořeno,
 * předpokládaný termín, dokončeno); co z nich která část vyvodí
 * (konec pruhu, skupina v agendě), si spočítá sama.
 */
import { jazyk } from "../../i18n/jazyk";
import { tr, trN } from "../../i18n/preklad";
import { casText, datumText } from "../../i18n/format";

export type CalendarItemType = "ticket" | "claim" | "booking";

export type CalendarItem = {
  type: CalendarItemType;
  id: string;
  code: string;
  deviceLabel: string;
  /** Požadovaná oprava / poznámka, zkráceno na 80 znaků. */
  issue: string;
  customerName: string;
  /** Vytvoření zakázky – začátek pruhu na časové ose. */
  createdAt: Date;
  /** Předpokládaný termín dokončení; null = bez termínu. */
  expectedAt: Date | null;
  completedAt: Date | null;
  statusKey: string | null;
  statusLabel: string;
  statusBg?: string;
  /** Barva textu stavu z nastavení (čitelný štítek u světlých barev). */
  statusFg?: string;
  isFinal: boolean;
  isClaim: boolean;
  /** Rezervace z webu: termín návštěvy, ne termín dokončení. */
  isBooking?: boolean;
  /** Rezervace čeká na potvrzení (jinak je potvrzená). */
  novaRezervace?: boolean;
  /** Kolik jiných otevřených rezervací se s touhle časově překrývá. */
  kolize?: number;
  /** Rezervace: konec návštěvy (termín + délka opravy) – konec pruhu na časové ose. */
  konec?: Date;
  /** Rezervace na den bez hodiny („kdykoliv“): expectedAt i konec jsou konec dne a čas se nikde neukazuje. */
  celyDen?: boolean;
  /** Přidělený technik (user id) – jen zakázky. */
  assignedTo?: string | null;
};

export type MainView = "agenda" | "timeline";
export type TimelineView = "day" | "week" | "month";

export const VIEW_STORAGE_KEY = "jobsheet_calendar_view";

export function readStoredMainView(): MainView {
  try {
    const v = localStorage.getItem(VIEW_STORAGE_KEY);
    return v === "timeline" ? "timeline" : "agenda";
  } catch {
    return "agenda";
  }
}

export function storeMainView(v: MainView): void {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, v);
  } catch {
    /* localStorage nemusí být dostupné – volba se jen nezapamatuje */
  }
}

/* ---------- Datum a čas ---------- */

const DAY_MS = 86_400_000;

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Pondělí 00:00 týdne, do kterého `d` patří. */
export function startOfWeek(d: Date): Date {
  const x = startOfDay(d);
  const day = x.getDay();
  const back = day === 0 ? 6 : day - 1;
  x.setDate(x.getDate() - back);
  return x;
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function formatTime(d: Date): string {
  return casText(d);
}

/** Čas položky v kalendáři: „14:30“, rezervace „14:30–15:00“, rezervace jen na den „kdykoliv“. */
export function casPolozky(item: CalendarItem, kdy: Date): string {
  if (item.celyDen) return tr("kdykoliv");
  return item.isBooking && item.konec ? `${formatTime(kdy)}–${formatTime(item.konec)}` : formatTime(kdy);
}

/** „6. 9.“ */
export function formatDayMonth(d: Date): string {
  return datumText(d, { day: "numeric", month: "numeric" });
}

/** „st 6. 9.“ */
export function formatWeekdayDay(d: Date): string {
  return datumText(d, { weekday: "short", day: "numeric", month: "numeric" });
}

/** „6. 9. 2026 14:30“ */
export function formatFull(d: Date): string {
  return datumText(d, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * „o 5 min“ / „o 3 h“ / „o 2 dny“ – o kolik je termín překročený.
 * České skloňování: 1 den, 2–4 dny, 5+ dní.
 */
export function overdueLabel(expectedAt: Date, now: Date): string {
  const diff = Math.max(0, now.getTime() - expectedAt.getTime());
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return tr("o {n} min", { n: Math.max(1, minutes) });
  const hours = Math.floor(diff / 3_600_000);
  if (hours < 24) return tr("o {n} h", { n: hours });
  const days = Math.floor(diff / DAY_MS);
  return trN(days, "o {n} den", "o {n} dny", "o {n} dní");
}

/** 0 termínů, 1 termín, 2–4 termíny, 5+ termínů */
export function pluralTerminy(n: number): string {
  return trN(n, "{n} termín", "{n} termíny", "{n} termínů");
}

/* ---------- Rozsah časové osy ---------- */

export function computeTimelineRange(view: TimelineView, baseDate: Date): { rangeStart: Date; rangeEnd: Date } {
  const d = startOfDay(baseDate);
  if (view === "day") return { rangeStart: d, rangeEnd: addDays(d, 1) };
  if (view === "week") {
    const start = startOfWeek(d);
    return { rangeStart: start, rangeEnd: addDays(start, 7) };
  }
  return {
    rangeStart: new Date(d.getFullYear(), d.getMonth(), 1),
    rangeEnd: new Date(d.getFullYear(), d.getMonth() + 1, 1),
  };
}

export function formatTimelineRangeLabel(view: TimelineView, rangeStart: Date, rangeEnd: Date): string {
  if (view === "day") {
    // „Wednesday, 9 December 2026“ se na telefon nevejde, anglicky stačí zkratka dne.
    return datumText(rangeStart, { weekday: jazyk() === "cs" ? "long" : "short", day: "numeric", month: "long", year: "numeric" });
  }
  if (view === "week") {
    const last = new Date(rangeEnd.getTime() - 1);
    return `${datumText(rangeStart, { day: "numeric", month: "short" })} – ${datumText(last, { day: "numeric", month: "short", year: "numeric" })}`;
  }
  return datumText(rangeStart, { month: "long", year: "numeric" });
}

/** Aktivní = nemá finální status. Jen takové mají v agendě smysl. */
export function isActive(item: CalendarItem): boolean {
  return !item.isFinal;
}

export function isOverdue(item: CalendarItem, now: Date): boolean {
  return isActive(item) && item.expectedAt !== null && item.expectedAt.getTime() < now.getTime();
}

/* ---------- Agenda: skupiny po dnech ---------- */

/** „2026-12-10“ v místním čase – klíč dne. */
export function isoDen(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export type SkupinaAgendy = {
  /** overdue | today | tomorrow | d-YYYY-MM-DD | nextweek | later | none */
  key: string;
  title: string;
  /** Den skupiny (dnes, zítra, další dny týdne) – na něj míří pás týdne. */
  den?: string;
  items: CalendarItem[];
  danger: boolean;
  collapsible: boolean;
};

/** „Středa 16. 12.“ */
export function nazevDne(d: Date): string {
  const t = datumText(d, { weekday: "long", day: "numeric", month: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * Aktivní položky do skupin: Po termínu, Dnes, Zítra, každý další den tohoto
 * týdne zvlášť, Příští týden, Později a Bez termínu. Prázdné skupiny vypadnou.
 */
export function skupinyAgendy(items: CalendarItem[], now: Date): SkupinaAgendy[] {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const dayAfter = addDays(today, 2);
  const nextMonday = addDays(startOfWeek(now), 7);
  const mondayAfter = addDays(nextMonday, 7);

  const overdue: CalendarItem[] = [];
  const dnes: CalendarItem[] = [];
  const zitra: CalendarItem[] = [];
  const dny = new Map<string, CalendarItem[]>();
  const pristi: CalendarItem[] = [];
  const pozdeji: CalendarItem[] = [];
  const bez: CalendarItem[] = [];

  for (const item of items) {
    if (!isActive(item)) continue;
    const at = item.expectedAt;
    if (!at) {
      bez.push(item);
      continue;
    }
    const t = at.getTime();
    if (t < now.getTime()) overdue.push(item);
    else if (t < tomorrow.getTime()) dnes.push(item);
    else if (t < dayAfter.getTime()) zitra.push(item);
    else if (t < nextMonday.getTime()) {
      const k = isoDen(at);
      if (!dny.has(k)) dny.set(k, []);
      dny.get(k)!.push(item);
    } else if (t < mondayAfter.getTime()) pristi.push(item);
    else pozdeji.push(item);
  }

  const podleTerminu = (a: CalendarItem, b: CalendarItem) => (a.expectedAt?.getTime() ?? 0) - (b.expectedAt?.getTime() ?? 0);
  const out: SkupinaAgendy[] = [
    { key: "overdue", title: tr("Po termínu"), items: overdue.sort(podleTerminu), danger: true, collapsible: false },
    { key: "today", title: tr("Dnes"), den: isoDen(today), items: dnes.sort(podleTerminu), danger: false, collapsible: false },
    { key: "tomorrow", title: tr("Zítra · {den}", { den: datumText(tomorrow, { weekday: "short", day: "numeric", month: "numeric" }) }), den: isoDen(tomorrow), items: zitra.sort(podleTerminu), danger: false, collapsible: false },
  ];
  for (let d = dayAfter; d < nextMonday; d = addDays(d, 1)) {
    const k = isoDen(d);
    out.push({ key: `d-${k}`, title: nazevDne(d), den: k, items: (dny.get(k) ?? []).sort(podleTerminu), danger: false, collapsible: false });
  }
  out.push(
    { key: "nextweek", title: tr("Příští týden"), items: pristi.sort(podleTerminu), danger: false, collapsible: false },
    { key: "later", title: tr("Později"), items: pozdeji.sort(podleTerminu), danger: false, collapsible: false },
    { key: "none", title: tr("Bez termínu"), items: bez.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()), danger: false, collapsible: true },
  );
  return out.filter((g) => g.items.length > 0);
}

/** Počet aktivních termínů (a otevřených rezervací) na každý den – pro pás týdne a rychlé volby. */
export function terminyPoDnech(items: CalendarItem[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of items) {
    if (!isActive(i) || !i.expectedAt) continue;
    const k = isoDen(i.expectedAt);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** 1 = pondělí … 7 = neděle */
export function denTydne(d: Date): number {
  return ((d.getDay() + 6) % 7) + 1;
}

export type RychlaVolba = { klic: string; popisek: string; iso: string; den: string };

/**
 * Rychlé volby nového termínu: za 2 hodiny (na čtvrthodiny), dnes 17:00
 * (jen do 16:30), zítra 10:00, další otevřený den po zítřku 10:00 a +1 den
 * od současného termínu. `otevreno` říká, jestli má servis ten den otevřeno.
 */
export function rychleVolby(now: Date, soucasny: Date | null, otevreno: (d: Date) => boolean): RychlaVolba[] {
  const out: RychlaVolba[] = [];
  const za2 = new Date(now.getTime() + 2 * 3_600_000);
  za2.setMinutes(Math.ceil(za2.getMinutes() / 15) * 15, 0, 0);
  out.push({ klic: "za2h", popisek: tr("Za 2 h"), iso: za2.toISOString(), den: isoDen(za2) });
  if (now.getHours() * 60 + now.getMinutes() <= 16 * 60 + 30) {
    const d = new Date(now);
    d.setHours(17, 0, 0, 0);
    out.push({ klic: "dnes", popisek: tr("Dnes 17:00"), iso: d.toISOString(), den: isoDen(d) });
  }
  const zitra = addDays(startOfDay(now), 1);
  zitra.setHours(10, 0, 0, 0);
  out.push({ klic: "zitra", popisek: tr("Zítra 10:00"), iso: zitra.toISOString(), den: isoDen(zitra) });
  let dalsi = addDays(zitra, 1);
  for (let i = 0; i < 14 && !otevreno(dalsi); i++) dalsi = addDays(dalsi, 1);
  const kratce = datumText(dalsi, { weekday: "short", day: "numeric", month: "numeric" });
  out.push({ klic: "dalsi", popisek: `${kratce.charAt(0).toUpperCase()}${kratce.slice(1)} 10:00`, iso: dalsi.toISOString(), den: isoDen(dalsi) });
  if (soucasny) {
    const plus = addDays(soucasny, 1);
    out.push({ klic: "plus1", popisek: tr("+1 den"), iso: plus.toISOString(), den: isoDen(plus) });
  }
  return out;
}

/** Hledání v kalendáři: kód, zákazník, zařízení, závada – bez diakritiky. */
export function odpovidaHledani(item: CalendarItem, dotaz: string): boolean {
  const q = bezDiakritiky(dotaz);
  if (!q) return true;
  return bezDiakritiky(`${item.code} ${item.customerName} ${item.deviceLabel} ${item.issue}`).includes(q);
}

function bezDiakritiky(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/* ---------- Časová osa po dnech (nový vzhled) ---------- */

export type RozdeleniOsy = {
  /** Aktivní zakázky a reklamace, kterým termín už uplynul – nejstarší první. */
  poTerminu: CalendarItem[];
  /** Aktivní zakázky a reklamace bez termínu. */
  bezTerminu: CalendarItem[];
  /** Klíč dne (isoDen) → položky toho dne seřazené podle času. */
  podleDne: Map<string, CalendarItem[]>;
};

/** Kdy položka na ose leží: dokončená v den dokončení, jinak v den termínu. */
export function kdyNaOse(item: CalendarItem): Date | null {
  return item.isFinal && item.completedAt ? item.completedAt : item.expectedAt;
}

/**
 * Rozdělí položky pro časovou osu po dnech. Rezervace zůstávají ve svém dni
 * i po uplynutí – návštěva není slib, který by šel „nestihnout“.
 */
export function rozdelOsu(items: CalendarItem[], now: Date): RozdeleniOsy {
  const poTerminu: CalendarItem[] = [];
  const bezTerminu: CalendarItem[] = [];
  const podleDne = new Map<string, CalendarItem[]>();
  for (const item of items) {
    if (!item.isBooking && isOverdue(item, now)) { poTerminu.push(item); continue; }
    const kdy = kdyNaOse(item);
    if (!kdy) { if (isActive(item)) bezTerminu.push(item); continue; }
    const k = isoDen(kdy);
    const den = podleDne.get(k);
    if (den) den.push(item); else podleDne.set(k, [item]);
  }
  const cas = (i: CalendarItem) => kdyNaOse(i)?.getTime() ?? 0;
  poTerminu.sort((a, b) => cas(a) - cas(b));
  bezTerminu.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const den of podleDne.values()) den.sort((a, b) => cas(a) - cas(b));
  return { poTerminu, bezTerminu, podleDne };
}

/**
 * Nový termín po přetažení na jiný den: hodina zůstává, mění se jen den.
 * Zakázka bez termínu dostane konec pracovního dne servisu.
 */
export function terminNaDen(item: CalendarItem, den: Date, konecDne: string): string {
  const d = startOfDay(den);
  if (item.expectedAt) {
    d.setHours(item.expectedAt.getHours(), item.expectedAt.getMinutes(), 0, 0);
  } else {
    const shoda = /^(\d{1,2}):(\d{2})$/.exec(konecDne.trim());
    d.setHours(shoda ? Number(shoda[1]) : 17, shoda ? Number(shoda[2]) : 0, 0, 0);
  }
  return d.toISOString();
}

/** Měsíc předchozí / následující, vždy od 1. dne: 31. ledna + měsíc by přetekl do března a únor se přeskočil. */
export function posunMesic(d: Date, smer: -1 | 1): Date {
  return new Date(d.getFullYear(), d.getMonth() + smer, 1);
}

/** Kolik celých dní je zakázka v servisu (od přijetí do teď, dokončená do dokončení). */
export function dniVServisu(item: CalendarItem, now: Date): number {
  const do_ = item.isFinal && item.completedAt ? item.completedAt : now;
  return Math.max(0, Math.round((startOfDay(do_).getTime() - startOfDay(item.createdAt).getTime()) / 86400000)); // round: den se změnou času má 23 h
}

/** Mřížka měsíce: celé týdny od pondělí, které měsíc pokrývají. */
export function mrizkaMesice(baseDate: Date): Date[] {
  const prvni = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
  const posledni = new Date(baseDate.getFullYear(), baseDate.getMonth() + 1, 0);
  const out: Date[] = [];
  for (let d = startOfWeek(prvni); d <= posledni || out.length % 7 !== 0; d = addDays(d, 1)) out.push(d);
  return out;
}
