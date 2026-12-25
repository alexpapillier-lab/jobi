/**
 * Zákazníci – výpočty pro seznam a kartu bez Reactu (hledání, filtry,
 * řazení, duplicity, souhrn zakázek). Odděleně, ať jdou otestovat a ať se
 * u 3 000+ zákazníků nic nepočítá zbytečně při každém písmenu.
 */
import { bezDiakritiky } from "../../lib/bezDiakritiky";
import { tr, trN, trText } from "../../i18n/preklad";
import { cisloText } from "../../i18n/format";
export { bezDiakritiky };
import type { CustomerRecord } from "./CustomerList";


/** Zakázka v rozsahu, který seznam potřebuje (jedna úzká dávka pro celý servis). */
export type ZakazkaZakaznika = {
  id: string;
  customerId: string;
  title: string | null;
  serial: string | null;
  status: string | null;
  createdAt: string | null;
};

export type Zarizeni = { nazev: string; serial: string | null; pocet: number };

export type SouhrnZakazek = {
  pocet: number;
  otevrene: number;
  /** Datum nejnovější zakázky (ISO), null = žádná. */
  posledni: string | null;
  zarizeni: Zarizeni[];
};

const PRAZDNY_SOUHRN: SouhrnZakazek = { pocet: 0, otevrene: 0, posledni: null, zarizeni: [] };
export const prazdnySouhrn = (): SouhrnZakazek => PRAZDNY_SOUHRN;

/**
 * Zařízení zákazníka seskupená ze zakázek: stejné sériové číslo (nebo bez
 * něj stejný název) = jedno zařízení, počet = kolikrát bylo v servisu.
 */
export function seskupZarizeni(zakazky: readonly Pick<ZakazkaZakaznika, "title" | "serial">[]): Zarizeni[] {
  const m = new Map<string, Zarizeni>();
  for (const z of zakazky) {
    const nazev = (z.title ?? "").trim();
    const serial = (z.serial ?? "").trim() || null;
    if (!nazev && !serial) continue;
    const klic = serial ? `s:${bezDiakritiky(serial)}` : `n:${bezDiakritiky(nazev)}`;
    const byl = m.get(klic);
    if (byl) {
      byl.pocet += 1;
      if (!byl.nazev && nazev) byl.nazev = nazev;
    } else {
      m.set(klic, { nazev: nazev || tr("Zařízení", undefined, "jedno"), serial, pocet: 1 });
    }
  }
  return [...m.values()].sort((a, b) => b.pocet - a.pocet || a.nazev.localeCompare(b.nazev, "cs"));
}

/** Souhrn zakázek pro každého zákazníka. `jeKonecny` = stav je konečný (vydáno, storno…). */
export function souhrnyZakazek(
  zakazky: readonly ZakazkaZakaznika[],
  jeKonecny: (status: string) => boolean,
): Map<string, SouhrnZakazek> {
  const podle = new Map<string, ZakazkaZakaznika[]>();
  for (const z of zakazky) {
    const pole = podle.get(z.customerId);
    if (pole) pole.push(z);
    else podle.set(z.customerId, [z]);
  }
  const vysledek = new Map<string, SouhrnZakazek>();
  for (const [id, pole] of podle) {
    let otevrene = 0;
    let posledni: string | null = null;
    for (const z of pole) {
      if (z.status && !jeKonecny(z.status)) otevrene += 1;
      if (z.createdAt && (!posledni || z.createdAt > posledni)) posledni = z.createdAt;
    }
    vysledek.set(id, { pocet: pole.length, otevrene, posledni, zarizeni: seskupZarizeni(pole) });
  }
  return vysledek;
}

/** Kolik zákazník zaplatil: uzavřené zakázky bez stornovaných (stejně jako tržby ve Statistikách). */
export function utracenoZakaznika(
  zakazky: ReadonlyArray<{ status: string; cena: number }>,
  jeKonecny: (status: string) => boolean,
  jeStorno: (status: string) => boolean,
): number {
  return zakazky.reduce((s, z) => (jeKonecny(z.status) && !jeStorno(z.status) ? s + (z.cena || 0) : s), 0);
}

/** Text, ve kterém se hledá – počítá se jednou na zákazníka, ne při každém písmenu. */
export type IndexHledani = { text: string; cislice: string; zarizeni: string[] };

export function indexHledani(c: CustomerRecord, souhrn: SouhrnZakazek): IndexHledani {
  return {
    text: bezDiakritiky([c.name, c.phone, c.email, c.company, c.ico, c.dic, c.addressCity, c.addressStreet].filter(Boolean).join(" ")),
    cislice: (c.phone ?? "").replace(/\D/g, ""),
    zarizeni: souhrn.zarizeni.map((z) => bezDiakritiky([z.nazev, z.serial].filter(Boolean).join(" "))),
  };
}

export type Shoda = { duvod: string | null };

/**
 * Najde dotaz u zákazníka. Vrací null (nenalezeno) nebo krátký důvod, když
 * shoda není vidět v řádku seznamu (zařízení, IMEI, IČO, e-mail).
 */
export function shodaHledani(c: CustomerRecord, idx: IndexHledani, souhrn: SouhrnZakazek, dotaz: string): Shoda | null {
  const q = bezDiakritiky(dotaz.trim());
  if (!q) return { duvod: null };
  const slova = q.split(/\s+/).filter(Boolean);
  if (slova.every((s) => idx.text.includes(s))) {
    if (c.ico && c.ico.includes(q.replace(/\s/g, "")) && q.replace(/\D/g, "").length >= 3) return { duvod: tr("IČO {ico}", { ico: c.ico }) };
    if (c.email && bezDiakritiky(c.email).includes(q) && !bezDiakritiky(c.name).includes(q)) return { duvod: c.email };
    return { duvod: null };
  }
  // Telefon opsaný z papíru: „777 123 456“ najde „+420777123456“.
  const qCislice = q.replace(/\D/g, "");
  if (qCislice.length >= 3 && qCislice.length === q.replace(/[\s+()-]/g, "").length && idx.cislice.includes(qCislice)) {
    return { duvod: null };
  }
  for (let i = 0; i < idx.zarizeni.length; i++) {
    if (slova.every((s) => idx.zarizeni[i].includes(s))) {
      const z = souhrn.zarizeni[i];
      return { duvod: tr("zařízení: {nazev}{cislo}", { nazev: z.nazev, cislo: z.serial ? ` · ${z.serial}` : "" }) };
    }
  }
  return null;
}

/** Klíč pro hledání duplicit podle jména: bez háčků, velikosti písmen a vícenásobných mezer. */
function klicJmena(jmeno: string): string | null {
  const k = bezDiakritiky(jmeno).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (k.length < 5 || !k.includes(" ")) return null; // jen celé jméno, „Jan“ samo nic neříká
  if (k.startsWith("anonymizovany zakaznik")) return null;
  return k;
}

/**
 * Možné duplicity. Telefon duplicitní být nemůže (unikátní v DB), takže:
 *  - stejný e-mail na dvou kartách,
 *  - stejné celé jméno, když aspoň jedna z karet nemá telefon (typicky karta
 *    založená bez čísla a později druhá s číslem). Stejné jméno se dvěma
 *    různými telefony jsou skoro vždy dva různí lidé – Jan Novák není jeden.
 * Vrací id → id ostatních karet.
 */
export function najdiDuplicity(zakaznici: readonly CustomerRecord[]): Map<string, string[]> {
  const skupiny = new Map<string, CustomerRecord[]>();
  const pridej = (klic: string, c: CustomerRecord) => {
    const s = skupiny.get(klic);
    if (s) s.push(c);
    else skupiny.set(klic, [c]);
  };
  for (const c of zakaznici) {
    const j = klicJmena(c.name ?? "");
    if (j) pridej(`j:${j}`, c);
    const e = (c.email ?? "").trim().toLowerCase();
    if (e.includes("@")) pridej(`e:${e}`, c);
  }
  const vysledek = new Map<string, string[]>();
  const spoj = (a: string, b: string) => {
    const s = vysledek.get(a) ?? [];
    if (!s.includes(b)) s.push(b);
    vysledek.set(a, s);
  };
  for (const [klic, karty] of skupiny) {
    if (karty.length < 2 || karty.length > 20) continue; // 20+ stejných = obecné jméno, ne duplicita
    const podleJmena = klic.startsWith("j:");
    for (const a of karty) {
      for (const b of karty) {
        if (a.id === b.id) continue;
        if (podleJmena && a.phone?.trim() && b.phone?.trim()) continue;
        spoj(a.id, b.id);
      }
    }
  }
  return vysledek;
}

export type FiltrZakazniku = "vse" | "otevrena" | "firmy" | "bez_telefonu" | "duplicity";
export const FILTRY: { id: FiltrZakazniku; nazev: string; kratce: string }[] = [
  { id: "vse", nazev: trText("Všichni"), kratce: trText("Všichni") },
  { id: "otevrena", nazev: trText("Otevřená zakázka"), kratce: trText("Otevřená") },
  { id: "firmy", nazev: trText("Firmy"), kratce: trText("Firmy") },
  { id: "bez_telefonu", nazev: trText("Bez telefonu"), kratce: trText("Bez tel.") },
  { id: "duplicity", nazev: trText("Možné duplicity"), kratce: trText("Duplicity") },
];

export function odpovidaFiltru(
  c: CustomerRecord,
  filtr: FiltrZakazniku,
  souhrn: SouhrnZakazek,
  duplicity: ReadonlyMap<string, string[]>,
): boolean {
  switch (filtr) {
    case "otevrena":
      return souhrn.otevrene > 0;
    case "firmy":
      return !!(c.ico?.trim() || c.company?.trim());
    case "bez_telefonu":
      return !c.phone?.trim();
    case "duplicity":
      return duplicity.has(c.id);
    default:
      return true;
  }
}

export type RazeniZakazniku = "jmeno" | "naposledy" | "zakazky" | "nove";
export const RAZENI: { id: RazeniZakazniku; nazev: string }[] = [
  { id: "jmeno", nazev: trText("Jméno") },
  { id: "naposledy", nazev: trText("Naposledy v servisu") },
  { id: "zakazky", nazev: trText("Počet zakázek") },
  { id: "nove", nazev: trText("Nově přidaní") },
];

const porovnatJmena = (a: CustomerRecord, b: CustomerRecord) => (a.name || "").localeCompare(b.name || "", "cs");

export function seradZakazniky(
  seznam: CustomerRecord[],
  razeni: RazeniZakazniku,
  souhrn: (id: string) => SouhrnZakazek,
): CustomerRecord[] {
  const kopie = [...seznam];
  switch (razeni) {
    case "naposledy":
      // Bez zakázky se počítá datum založení karty – jinak by noví zákazníci z importu spadli úplně dolů.
      return kopie.sort((a, b) => {
        const da = souhrn(a.id).posledni ?? a.createdAt ?? "";
        const db = souhrn(b.id).posledni ?? b.createdAt ?? "";
        return db.localeCompare(da) || porovnatJmena(a, b);
      });
    case "zakazky":
      return kopie.sort((a, b) => souhrn(b.id).pocet - souhrn(a.id).pocet || porovnatJmena(a, b));
    case "nove":
      return kopie.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || porovnatJmena(a, b));
    default:
      return kopie.sort(porovnatJmena);
  }
}

/** Iniciály do kolečka: „Martina Dvořáková“ → „MD“, „Firma s.r.o.“ → „FS“. */
export function inicialy(jmeno: string): string {
  const casti = jmeno.trim().split(/\s+/).filter((c) => /\p{L}/u.test(c));
  if (casti.length === 0) return "?";
  const prvni = casti[0][0] ?? "";
  const druhe = casti.length > 1 ? casti[casti.length - 1][0] ?? "" : casti[0][1] ?? "";
  return (prvni + druhe).toUpperCase();
}

/** Barva kolečka podle id – stejný zákazník má vždy stejnou (1–6). */
export function barvaAvataru(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (Math.abs(h) % 6) + 1;
}

/** „dnes“, „včera“, „před 3 dny“, „před 2 týdny“, „před 5 měs.“, „před rokem“, „před 3 roky“. */
export function relativneDatum(iso: string | null | undefined, ted: Date = new Date()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const zacatek = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dni = Math.round((zacatek(ted) - zacatek(d)) / 86_400_000);
  if (dni <= 0) return tr("dnes");
  if (dni === 1) return tr("včera");
  if (dni < 7) return tr("před {dni} dny", { dni });
  if (dni < 14) return tr("před týdnem");
  if (dni < 31) return tr("před {tydnu} týdny", { tydnu: Math.floor(dni / 7) });
  const mesice = Math.floor(dni / 30.44);
  if (mesice < 12) return mesice <= 1 ? tr("před měsícem") : tr("před {mesice} měs.", { mesice });
  const roky = Math.floor(dni / 365.25);
  if (roky <= 1) return tr("před rokem");
  return roky < 5 ? tr("před {roky} roky", { roky }) : tr("před {roky} lety", { roky });
}

/** 1 zakázka, 2–4 zakázky, 0 a 5+ zakázek. */
export function pocetZakazek(n: number): string {
  return trN(n, "{n} zakázka", "{n} zakázky", "{n} zakázek");
}

/** 1 zákazník, 2–4 zákazníci, 0 a 5+ zákazníků. */
export function pocetZakazniku(n: number): string {
  return trN(n, "{pocet} zákazník", "{pocet} zákazníci", "{pocet} zákazníků", { pocet: cisloText(n) });
}

/**
 * Smazal se řádek opravdu? Bez práva „Správa zákazníků“ RLS mazání tiše
 * odmítne – PostgREST vrátí 200 a prázdné pole, ne chybu. Dřív aplikace
 * v tu chvíli hlásila „Zákazník smazán“ a kartu schovala, i když v databázi
 * zůstala.
 */
export function smazanoOpravdu(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0;
}

/** Telefon pro odkaz tel: – jen číslice a +. */
export function telOdkaz(telefon: string): string {
  return `tel:${telefon.replace(/[^\d+]/g, "")}`;
}
