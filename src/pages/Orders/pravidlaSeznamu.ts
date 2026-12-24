/**
 * Pravidla seznamu zakázek bez Reactu: hledání, záložky, počty.
 *
 * Vytaženo z useFiltrSeznamu beze změny chování, aby stejná pravidla šla
 * ověřit testem parity proti serverové verzi (zakazky_seznam / zakazky_pocty,
 * docs/NAVRH_SERVEROVE_STRANKOVANI.md). Kdo tu mění pravidlo, mění ho i v SQL –
 * test parity rozdíl ohlásí.
 */
import { jeMimoPobocku, umisteniZakazky } from "../../lib/zasilky";
import { bezDiakritiky } from "../../lib/bezDiakritiky";
import { podleTerminu, type StavTerminu } from "../../lib/terminZakazky";
import type { ClaimsSubGroup, GroupKey, TicketEx } from "./typy";
import type { WarrantyClaimRow } from "./hooks/useWarrantyClaims";

/** Hledaný text tak, jak ho porovnává seznam (ořezaný, malými písmeny, bez háčků a čárek). */
export function normalizujHledani(text: string): string {
  return bezDiakritiky(text.trim());
}

/**
 * Slova hledání, která stačí najít každé zvlášť („novak iphone“, „Novák Jan“).
 * Prázdné = porovnává se jen celý text: jedno slovo, nebo samá čísla (telefon
 * „777 123 456“ se nesmí rozpadnout na trojice, které sedí na kdeco).
 */
export function slovaHledani(q: string): string[] {
  if (!/[a-z]/.test(q)) return [];
  const slova = q.split(/\s+/).filter(Boolean);
  return slova.length > 1 ? slova : [];
}

/**
 * Odpovídá zakázka hledání? Celý text najednou, nebo každé slovo v kterémkoli poli.
 */
export function odpovidaHledaniZakazky(t: TicketEx, q: string): boolean {
  if (obsahujeZakazka(t, q)) return true;
  const slova = slovaHledani(q);
  return slova.length > 0 && slova.every((s) => obsahujeZakazka(t, s));
}

/**
 * Obsahuje některé pole zakázky text? `q` už normalizované (normalizujHledani).
 * Telefon se porovnává i po číslicích, aby „777123“ našlo „+420 777 123 456“.
 * Všechna pole přes `?? ""`: zakázka bez čísla (import, veřejné API) dřív
 * shodila celou stránku na `toLowerCase` of null.
 */
function obsahujeZakazka(t: TicketEx, q: string): boolean {
  if (!q) return true;
  const qDigits = q.replace(/\D/g, "");
  const phoneDigits = (t.customerPhone ?? "").replace(/\D/g, "");
  return (
    bezDiakritiky(t.code ?? "").includes(q) ||
    // Stejný text dosazuje za prázdné jméno hledání na serveru (zakazky_seznam); na obrazovku nejde.
    // Zrušit jen společně s tou funkcí, jinak se výsledky rozejdou.
    bezDiakritiky(t.customerName || "Cloud Customer").includes(q) ||
    bezDiakritiky(t.customerPhone ?? "").includes(q) ||
    (qDigits.length >= 3 && phoneDigits.includes(qDigits)) ||
    bezDiakritiky(t.deviceLabel ?? "").includes(q) ||
    bezDiakritiky(t.serialOrImei ?? "").includes(q) ||
    bezDiakritiky(t.issueShort ?? "").includes(q) ||
    bezDiakritiky(t.externalId ?? "").includes(q) ||
    // Vlastní pole zařízení (číslo rámu, SN baterie…) – bez citlivých, ty databáze do textu nedává.
    bezDiakritiky(t.deviceFieldsHledani ?? "").includes(q)
  );
}

/** Odpovídá reklamace hledání? Stejně jako zakázka: celý text, nebo každé slovo. */
export function odpovidaHledaniReklamace(c: WarrantyClaimRow, q: string): boolean {
  if (obsahujeReklamace(c, q)) return true;
  const slova = slovaHledani(q);
  return slova.length > 0 && slova.every((s) => obsahujeReklamace(c, s));
}

function obsahujeReklamace(c: WarrantyClaimRow, q: string): boolean {
  if (!q) return true;
  return !!(
    bezDiakritiky(c.code ?? "").includes(q) ||
    bezDiakritiky(c.customer_name ?? "").includes(q) ||
    c.customer_phone?.replace(/\s/g, "").includes(q.replace(/\s/g, "")) ||
    bezDiakritiky(c.device_serial ?? "").includes(q) ||
    bezDiakritiky(c.device_label ?? "").includes(q) ||
    bezDiakritiky(c.notes ?? "").includes(q)
  );
}

export type KontextSkupiny = {
  skupina: GroupKey;
  isFinal: (st: string) => boolean;
  mojeId: string | null;
  /** Hlásí zakázka termín (po termínu, dnes, blíží se)? */
  hlasiTermin: (t: TicketEx) => boolean;
  /** Je hledání neprázdné? Při hledání se neskrývá nic mimo pobočku. */
  hledam: boolean;
  /** Zakázka v zásilce / na jiné pobočce, když je zapnutý filtr přesunů. */
  skrytaMimoPobocku: (t: TicketEx) => boolean;
};

/** Patří zakázka do zvolené záložky (Vše / Aktivní / Moje / Přesuny / Dokončené / Termíny)? */
export function patriDoSkupiny(t: TicketEx, st: string | null, k: KontextSkupiny): boolean {
  // Stavy ještě nejsou načtené – ukázat vše.
  if (st === null) return true;
  if (k.skupina !== "presun" && k.skupina !== "all" && !k.hledam && k.skrytaMimoPobocku(t)) return false;
  if (k.skupina === "all") return true;
  if (k.skupina === "final") return k.isFinal(st);
  // „Moje“ = co mám dodělat: přidělené mně a ještě nedokončené.
  if (k.skupina === "moje") return !!k.mojeId && t.assignedTo === k.mojeId && !k.isFinal(st);
  // „Přesuny“ = na cestě nebo mimo svou pobočku (zásilky mezi pobočkami).
  if (k.skupina === "presun") return umisteniZakazky(t).druh !== "doma";
  // „Termíny“ = po termínu, termín dnes nebo se blíží (viz lib/terminZakazky).
  if (k.skupina === "termin") return k.hlasiTermin(t);
  return !k.isFinal(st);
}

/** Skrytí mimo pobočku (zásilky): jen se zapnutým filtrem přesunů a vybranou pobočkou. */
export function skrytaMimoPobocku(t: TicketEx, filtrPresunu: boolean, pobockaId: string | null): boolean {
  return filtrPresunu && !!pobockaId && jeMimoPobocku(t, pobockaId);
}

export type PoctySkupin = { all: number; active: number; final: number; moje: number; presun: number; termin: number; reklamace: number };

/** Počty do přepínače skupin – stejná pravidla jako seznam, jen bez textového hledání. */
export function spoctiSkupiny(o: {
  tickets: TicketEx[];
  stavZakazky: (t: TicketEx) => string | null;
  claimsInBranch: WarrantyClaimRow[];
  stavReklamace: (c: WarrantyClaimRow) => string | null;
  activeStatusKey: string | null;
  isFinal: (st: string) => boolean;
  mojeId: string | null;
  hlasiTermin: (t: TicketEx) => boolean;
  skrytaMimoPobocku: (t: TicketEx) => boolean;
  ordersShowClaimsInList: boolean;
}): PoctySkupin {
  let active = 0;
  let final = 0;
  let all = 0;
  let moje = 0;
  let presun = 0;
  let termin = 0;
  for (const t of o.tickets) {
    const st = o.stavZakazky(t);
    if (o.activeStatusKey && st !== null && st !== o.activeStatusKey) continue;
    if (umisteniZakazky(t).druh !== "doma") presun += 1;
    // Zakázky mimo pobočku se do ostatních počtů nepočítají (viz skrytaMimoPobocku).
    if (o.skrytaMimoPobocku(t)) continue;
    all += 1;
    if (o.hlasiTermin(t)) termin += 1;
    if (st === null || !o.isFinal(st)) {
      active += 1;
      if (o.mojeId && t.assignedTo === o.mojeId) moje += 1;
    } else final += 1;
  }
  // Aktivní reklamace jsou v záložce Aktivní vždy; do Vše a Dokončené jen
  // když se tam míchají (nastavení).
  for (const c of o.claimsInBranch) {
    const st = o.stavReklamace(c);
    if (o.activeStatusKey && st !== o.activeStatusKey) continue;
    const aktivni = st === null || !o.isFinal(st);
    if (aktivni) active += 1;
    if (o.ordersShowClaimsInList) {
      all += 1;
      if (!aktivni) final += 1;
    }
  }
  return { all, active, final, moje, presun, termin, reklamace: o.claimsInBranch.length };
}

/** Zakázky záložky: skupina, filtr stavu, hledání; v Termínech řazené podle termínu. Vstup od nejnovějších. */
export function filtrujZakazky(o: {
  ticketsOdNejnovejsich: TicketEx[];
  stavZakazky: (t: TicketEx) => string | null;
  kontext: KontextSkupiny;
  activeStatusKey: string | null;
  q: string;
  terminZakazky: (t: TicketEx) => StavTerminu | null;
}): TicketEx[] {
  const base = o.ticketsOdNejnovejsich
    .filter((t) => patriDoSkupiny(t, o.stavZakazky(t), o.kontext))
    .filter((t) => {
      if (!o.activeStatusKey) return true;
      const st = o.stavZakazky(t);
      // Stavy ještě nejsou načtené – nefiltrovat podle stavu.
      if (st === null) return true;
      return st === o.activeStatusKey;
    })
    .filter((t) => odpovidaHledaniZakazky(t, o.q));
  // V Termínech nejdřívější termín nahoře – to, co hoří nejvíc, je první.
  if (o.kontext.skupina === "termin") {
    return base
      .map((t) => ({ t, termin: o.terminZakazky(t), createdAt: t.createdAt }))
      .sort(podleTerminu)
      .map((x) => x.t);
  }
  return base;
}

/** Reklamace odpovídající hledání, od nejnovějších. */
export function filtrujReklamace(claimsInBranch: WarrantyClaimRow[], q: string): WarrantyClaimRow[] {
  const base = !q ? claimsInBranch : claimsInBranch.filter((c) => odpovidaHledaniReklamace(c, q));
  return [...base].sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime());
}

/** Záložka Reklamace: podskupina Vše / Aktivní / Dokončené. */
export function reklamaceProZalozku(
  filteredClaims: WarrantyClaimRow[],
  claimsSubGroup: ClaimsSubGroup,
  stavReklamace: (c: WarrantyClaimRow) => string | null,
  isFinal: (st: string) => boolean,
): WarrantyClaimRow[] {
  if (claimsSubGroup === "all") return filteredClaims;
  return filteredClaims.filter((c) => {
    const st = stavReklamace(c);
    if (st === null) return claimsSubGroup === "active";
    if (claimsSubGroup === "final") return isFinal(st);
    return !isFinal(st);
  });
}

export type PolozkaSeznamu =
  | { type: "ticket"; data: TicketEx; created_at: string }
  | { type: "claim"; data: WarrantyClaimRow; created_at: string };

/** Vše / Dokončené s promíchanými reklamacemi podle data přijetí. */
export function smichejSReklamacemi(o: {
  filtered: TicketEx[];
  filteredClaims: WarrantyClaimRow[];
  skupina: GroupKey;
  activeStatusKey: string | null;
  stavReklamace: (c: WarrantyClaimRow) => string | null;
  isFinal: (st: string) => boolean;
}): PolozkaSeznamu[] {
  const ticketItems = o.filtered.map((t) => ({ type: "ticket" as const, data: t, created_at: t.createdAt ?? "" }));
  const claimsForGroup = o.filteredClaims.filter((c) => {
    const st = o.stavReklamace(c);
    // Filtr podle stavu platí i pro reklamace.
    if (o.activeStatusKey && st !== o.activeStatusKey) return false;
    if (st === null) return o.skupina !== "final";
    if (o.skupina === "all") return true;
    if (o.skupina === "final") return o.isFinal(st);
    return !o.isFinal(st);
  });
  const claimItems = claimsForGroup.map((c) => ({ type: "claim" as const, data: c, created_at: c.created_at ?? "" }));
  return [...ticketItems, ...claimItems].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}
