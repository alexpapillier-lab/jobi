import { bezDiakritiky } from "./bezDiakritiky";

/**
 * Plný název zařízení = značka + model. Když model už značkou začíná
 * (značka „Dyson“, model „Dyson V15“), značku podruhé nepřidáváme –
 * jinak by vzniklo „Dyson Dyson V15“. U Applu to nevadí, tam se model jmenuje „iPhone 16“.
 */
export function nazevSeZnackou(znacka: string | null | undefined, model: string): string {
  const m = (model ?? "").trim();
  const z = (znacka ?? "").trim();
  if (!z) return m;
  if (!m) return z;
  const mm = m.toLowerCase();
  const zz = z.toLowerCase();
  if (mm === zz || mm.startsWith(`${zz} `) || mm.startsWith(`${zz}-`)) return m;
  return `${z} ${m}`;
}

type ModelCeniku = { id: string; name: string; fullName?: string };

const proPorovnani = (s: string | null | undefined) => bezDiakritiky(s ?? "").replace(/\s+/g, " ").trim();

/** Je `cast` v textu jako celá slova? „iphone 1“ v „iphone 13“ ani „s21“ v „s21+“ není. */
function jakoCelaSlova(text: string, cast: string): boolean {
  for (let i = text.indexOf(cast); i >= 0; i = text.indexOf(cast, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(text[i - 1] ?? "") && !/[\p{L}\p{N}+]/u.test(text[i + cast.length] ?? "")) return true;
  }
  return false;
}

/**
 * Modely z ceníku, na které sedí název zařízení ze zakázky, rozdělené podle
 * přesnosti: první skupina je nejpřesnější.
 *
 * Název je volný text („Apple iPhone 13 Pro 128 GB“). Dřív stačilo, že jeden
 * obsahuje druhý, takže iPhone 13 Pro nabízel i ceny pro iPhone 13 a naopak.
 *  - přesná shoda (s výrobcem i bez) → jen modely toho jména a obecnější,
 *  - jinak nejdelší model obsažený v názvu, za ním kratší (obecnější),
 *  - jinak rozepsaný název → všechny modely, které ho obsahují.
 */
export function modelyProZarizeni<T extends ModelCeniku>(nazev: string | null | undefined, modely: readonly T[]): T[][] {
  const n = proPorovnani(nazev);
  if (!n) return [];
  const s = modely.filter((m) => m?.name?.trim()).map((m) => ({ m, jmeno: proPorovnani(m.name), plne: proPorovnani(m.fullName) }));
  const presne = s.filter((x) => x.jmeno === n || x.plne === n);
  const vNazvu = (x: (typeof s)[number]) => jakoCelaSlova(n, x.jmeno);
  let obsazene = s.filter((x) => !presne.includes(x) && vNazvu(x));
  if (!presne.length && !obsazene.length) obsazene = s.filter((x) => n.includes(x.jmeno));
  const podleDelky = new Map<number, T[]>();
  for (const x of obsazene) podleDelky.set(x.jmeno.length, [...(podleDelky.get(x.jmeno.length) ?? []), x.m]);
  const skupiny = [...podleDelky].sort((a, b) => b[0] - a[0]).map(([, v]) => v);
  if (presne.length) skupiny.unshift(presne.map((x) => x.m));
  if (skupiny.length) return skupiny;
  const rozepsane = s.filter((x) => x.jmeno.includes(n) || x.plne.includes(n)).map((x) => x.m);
  return rozepsane.length ? [rozepsane] : [];
}

/**
 * Opravy z ceníku pro zařízení. Opravu obecnějšího modelu přidá jen tehdy,
 * když ji přesnější model nemá – jinak by se táž oprava nabízela dvakrát
 * s různou cenou a nebylo by poznat, která platí.
 */
export function opravyProZarizeni<T extends { id: string; name: string; modelIds?: string[] }>(
  nazev: string | null | undefined,
  modely: readonly ModelCeniku[],
  opravy: readonly T[],
  serad: (opravy: T[], modelIds: string[]) => T[] = (o) => o,
): T[] {
  const out: T[] = [];
  const mame = new Set<string>();
  for (const skupina of modelyProZarizeni(nazev, modely)) {
    const ids = skupina.map((m) => m.id);
    const nove = opravy.filter((r) => r?.modelIds?.some((id) => ids.includes(id)) && !mame.has(proPorovnani(r.name)) && !out.includes(r));
    out.push(...serad(nove, ids));
    for (const r of nove) mame.add(proPorovnani(r.name));
  }
  return out;
}
