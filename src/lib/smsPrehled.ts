/**
 * Přehled SMS konverzací servisu – data i pomocné funkce pro zobrazení.
 *
 * Používá ho stránka SMS chatů a může ho použít i jiný přehled SMS
 * (např. sekce v panelu Chatu týmu). Data jdou z RPC `sms_prehled`
 * (migrace 20270108100000) jedním dotazem: poslední zpráva, nepřečtené,
 * zakázka a karta zákazníka. RPC je SECURITY INVOKER, takže platí stejná
 * oprávnění (pobočky) jako u přímého čtení tabulek.
 *
 * Kdyby web běžel dřív, než je migrace v databázi, načte se seznam starým
 * způsobem (bez poslední zprávy) po dávkách – nikdy ne jedním obřím `.in()`.
 */
import { popisStavuSms, type PopisStavu } from "../../supabase/functions/_shared/smsDorucenky";
import { tr, trD } from "../i18n/preklad";
import { casText, denMesic, denZkratka } from "../i18n/format";

export type SmsPrehledRadek = {
  id: string;
  customer_phone: string;
  customer_name: string | null;
  ticket_id: string | null;
  updated_at: string;
  archived: boolean;
  /** Jméno pro zobrazení: konverzace → karta zákazníka → zakázka. */
  zobrazene_jmeno: string | null;
  customer_id: string | null;
  ticket_code: string | null;
  ticket_status: string | null;
  ticket_zarizeni: string | null;
  posledni_text: string | null;
  posledni_smer: "inbound" | "outbound" | null;
  posledni_at: string | null;
  posledni_stav: string | null;
  posledni_chyba: string | null;
  /** „hovor“ = zmeškaný hovor. Chybí u databáze bez migrace 20270306100000. */
  posledni_druh?: string | null;
  neprectene: number;
};

type Chyba = { code?: string; message?: string } | null;

/** Minimum klienta Supabase, které modul potřebuje (v testu se dá nahradit). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC nejsou v generovaných typech, dotazy se skládají řetězově
export type KlientPrehledu = { rpc: (fn: string, args: Record<string, unknown>) => any; from: (tabulka: string) => any };

/** RPC v databázi ještě není (PostgREST PGRST202 / Postgres 42883). */
export function chybiFunkce(chyba: Chyba): boolean {
  if (!chyba) return false;
  return chyba.code === "PGRST202" || chyba.code === "42883" || /could not find the function/i.test(chyba.message ?? "");
}

const DAVKA = 100;
function poDavkach<T>(pole: T[], n = DAVKA): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < pole.length; i += n) out.push(pole.slice(i, i + n));
  return out;
}

/** Načte přehled konverzací (aktivní nebo archiv). Při chybě vyhodí výjimku. */
export async function nactiSmsPrehled(client: KlientPrehledu, serviceId: string, archiv: boolean): Promise<SmsPrehledRadek[]> {
  const { data, error } = await client.rpc("sms_prehled", { p_service_id: serviceId, p_archiv: archiv });
  if (!error) return ((data ?? []) as SmsPrehledRadek[]).map((r) => ({ ...r, neprectene: Number(r.neprectene) || 0 }));
  if (!chybiFunkce(error)) throw error;
  return nactiPostaru(client, serviceId, archiv);
}

/** Záloha pro databázi bez `sms_prehled`: jako dřív, ale po dávkách a bez zápisů. */
async function nactiPostaru(client: KlientPrehledu, serviceId: string, archiv: boolean): Promise<SmsPrehledRadek[]> {
  const { data: konv, error } = await client
    .from("sms_conversations")
    .select("id, customer_phone, customer_name, ticket_id, updated_at, archived")
    .eq("service_id", serviceId)
    .eq("archived", archiv)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  const radky = (konv ?? []) as Array<Pick<SmsPrehledRadek, "id" | "customer_phone" | "customer_name" | "ticket_id" | "updated_at" | "archived">>;
  if (!radky.length) return [];

  const zakaznici = new Map<string, { id: string; name: string | null }>();
  for (const d of poDavkach([...new Set(radky.map((r) => r.customer_phone))])) {
    const { data: c } = await client.from("customers").select("id, name, phone_norm").eq("service_id", serviceId).in("phone_norm", d);
    for (const x of (c ?? []) as Array<{ id: string; name: string | null; phone_norm: string | null }>) {
      if (x.phone_norm && !zakaznici.has(x.phone_norm)) zakaznici.set(x.phone_norm, { id: x.id, name: x.name });
    }
  }
  const zakazky = new Map<string, { code: string | null; status: string | null; customer_name: string | null }>();
  for (const d of poDavkach([...new Set(radky.map((r) => r.ticket_id).filter(Boolean) as string[])])) {
    const { data: t } = await client.from("tickets").select("id, code, status, customer_name").in("id", d);
    for (const x of (t ?? []) as Array<{ id: string; code: string | null; status: string | null; customer_name: string | null }>) zakazky.set(x.id, x);
  }
  const neprectene = new Map<string, number>();
  for (const d of poDavkach(radky.map((r) => r.id))) {
    const { data: m } = await client.from("sms_messages").select("conversation_id").in("conversation_id", d).eq("direction", "inbound").is("read_at", null);
    for (const x of (m ?? []) as Array<{ conversation_id: string }>) neprectene.set(x.conversation_id, (neprectene.get(x.conversation_id) ?? 0) + 1);
  }
  return radky.map((r) => {
    const z = zakaznici.get(r.customer_phone);
    const t = r.ticket_id ? zakazky.get(r.ticket_id) : undefined;
    return {
      ...r,
      zobrazene_jmeno: r.customer_name?.trim() || z?.name?.trim() || t?.customer_name?.trim() || null,
      customer_id: z?.id ?? null,
      ticket_code: t?.code ?? null,
      ticket_status: t?.status ?? null,
      ticket_zarizeni: null,
      posledni_text: null,
      posledni_smer: null,
      posledni_at: null,
      posledni_stav: null,
      posledni_chyba: null,
      neprectene: neprectene.get(r.id) ?? 0,
    };
  });
}

/** Součet nepřečtených příchozích SMS servisu (odznak v menu). */
export async function nactiNeprecteneCelkem(client: KlientPrehledu, serviceId: string): Promise<number> {
  const { data, error } = await client.rpc("sms_neprectene_celkem", { p_service_id: serviceId });
  if (!error) return Number(data) || 0;
  if (!chybiFunkce(error)) throw error;
  const { data: konv } = await client.from("sms_conversations").select("id").eq("service_id", serviceId);
  let celkem = 0;
  for (const d of poDavkach(((konv ?? []) as Array<{ id: string }>).map((c) => c.id))) {
    const { count } = await client
      .from("sms_messages")
      .select("id", { count: "exact", head: true })
      .in("conversation_id", d)
      .eq("direction", "inbound")
      .is("read_at", null);
    celkem += count ?? 0;
  }
  return celkem;
}

// ── Zobrazení ────────────────────────────────────────────────────────────

/** „777 000 101“ z „+420777000101“. */
export function telefonKratce(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length >= 9) return digits.slice(-9).replace(/(\d{3})(\d{3})(\d{3})/, "$1 $2 $3");
  return phone;
}

/** „+420 777 000 101“ – čitelný telefon do hlavičky. */
export function telefonCitelne(phone: string): string {
  const m = phone.replace(/\s/g, "").match(/^\+(\d{3})(\d{3})(\d{3})(\d{3})$/);
  return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

export function jmenoRadku(r: Pick<SmsPrehledRadek, "zobrazene_jmeno" | "customer_name" | "customer_phone">): string {
  return r.zobrazene_jmeno?.trim() || r.customer_name?.trim() || telefonKratce(r.customer_phone);
}

/** Čas v seznamu: dnes „10:42“, včera „včera“, do týdne „Po“, letos „5. 12.“, jinak „5. 12. 2025“. */
export function casVSeznamu(iso: string | null, ted: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const dnes = new Date(ted.getFullYear(), ted.getMonth(), ted.getDate());
  const vcera = new Date(dnes);
  vcera.setDate(vcera.getDate() - 1);
  const tyden = new Date(dnes);
  tyden.setDate(tyden.getDate() - 6);
  if (d >= dnes) return casText(d);
  if (d >= vcera) return tr("včera");
  if (d >= tyden) return denZkratka((d.getDay() + 6) % 7);
  if (d.getFullYear() === ted.getFullYear()) return denMesic(d);
  return `${denMesic(d)} ${d.getFullYear()}`;
}

/** Řádek konverzace je zmeškaný hovor, ne SMS. */
export function jeHovor(z: { druh?: string | null }): boolean {
  return z.druh === "hovor";
}

/** Náhled poslední zprávy na jeden řádek; odchozí s „Vy: “. */
export function nahledZpravy(r: Pick<SmsPrehledRadek, "posledni_text" | "posledni_smer" | "posledni_druh">, max = 120): string {
  if (jeHovor({ druh: r.posledni_druh })) return tr("Zmeškaný hovor");
  const text = (r.posledni_text ?? "").replace(/\s+/g, " ").trim();
  if (!text) return r.posledni_smer ? tr("(prázdná zpráva)") : "";
  const kratce = text.length > max ? `${text.slice(0, max - 1)}…` : text;
  return r.posledni_smer === "outbound" ? tr("Vy: {text}", { text: kratce }) : kratce;
}

/** Stav odchozí SMS (`_shared/smsDorucenky`, sdílí ho server) v jazyce rozhraní. */
export function stavSmsText(status: string | null | undefined, chybaKod?: string | null): PopisStavu {
  const s = popisStavuSms(status, chybaKod);
  const kod = (chybaKod ?? "").trim();
  // Neznámý kód je uvnitř věty, ve slovníku je na jeho místě {k}.
  return { ...s, text: trD(s.text), vysvetleni: kod ? trD(s.vysvetleni.replace(kod, "{k}"), { k: kod }) : trD(s.vysvetleni) };
}

/** Poslední odeslaná zpráva se nedoručila (nebo byla zrušena). */
export function posledniNedorucena(r: Pick<SmsPrehledRadek, "posledni_smer" | "posledni_stav" | "posledni_chyba">): boolean {
  if (r.posledni_smer !== "outbound") return false;
  const druh = popisStavuSms(r.posledni_stav, r.posledni_chyba).druh;
  return druh === "nedoruceno" || druh === "zruseno";
}

/** Pro hledání: malá písmena bez diakritiky. */
export function proHledani(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Hledá ve jménu, telefonu (i bez předvolby a mezer), kódu zakázky,
 * zařízení a poslední zprávě. Více slov = všechna musí sedět.
 */
export function filtrujPrehled<T extends SmsPrehledRadek>(radky: T[], dotaz: string): T[] {
  const slova = proHledani(dotaz).split(/\s+/).filter(Boolean);
  if (!slova.length) return radky;
  return radky.filter((r) => {
    const text = proHledani([r.zobrazene_jmeno, r.customer_name, r.ticket_code, r.ticket_zarizeni, r.posledni_text].join(" "));
    const cislice = r.customer_phone.replace(/\D/g, "");
    return slova.every((s) => {
      if (text.includes(s)) return true;
      const sCislice = s.replace(/\D/g, "");
      return sCislice.length >= 3 && sCislice.length === s.replace(/[\s+()-]/g, "").length && cislice.includes(sCislice);
    });
  });
}

/** Iniciály do kolečka („Jana Králová“ → „JK“, telefon → „#“). */
export function inicialy(jmeno: string | null | undefined): string {
  const slova = (jmeno ?? "").trim().split(/\s+/).filter((s) => /\p{L}/u.test(s[0] ?? ""));
  if (!slova.length) return "#";
  const a = slova[0][0];
  const b = slova.length > 1 ? slova[slova.length - 1][0] : "";
  return (a + b).toUpperCase();
}

/** Bílé iniciály na nich mají kontrast aspoň 4,5 : 1. */
const BARVY = ["#7452ff", "#cf4225", "#158174", "#926e10", "#3b70d5", "#c1457e", "#507f24"];
/** Stálá barva kolečka podle id konverzace. */
export function barvaKolecka(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return BARVY[h % BARVY.length];
}

/** Klíč dne (místní čas) pro oddělovače ve vlákně. */
export function klicDne(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Oddělovač dne ve vlákně: „Dnes“, „Včera“, „Po 7. 12.“, „7. 12. 2025“. */
export function nazevDne(iso: string, ted: Date = new Date()): string {
  const d = new Date(iso);
  const dnes = new Date(ted.getFullYear(), ted.getMonth(), ted.getDate());
  const den = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const rozdil = Math.round((dnes.getTime() - den.getTime()) / 86_400_000);
  if (rozdil === 0) return tr("Dnes");
  if (rozdil === 1) return tr("Včera");
  const datum = denMesic(d);
  if (rozdil > 1 && rozdil < 7) return `${denZkratka((d.getDay() + 6) % 7)} ${datum}`;
  return d.getFullYear() === ted.getFullYear() ? datum : `${datum} ${d.getFullYear()}`;
}
