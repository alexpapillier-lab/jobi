/**
 * Uložení nového záznamu, které jde bezpečně zopakovat.
 *
 * Zakázka se může uložit, ale odpověď serveru cestou zmizí (výpadek sítě).
 * Aplikace hlásí chybu, člověk klikne znovu – a vznikla by druhá. Id záznamu
 * proto přiděluje aplikace a při opakování stejného obsahu použije totéž:
 * databáze druhé vložení odmítne a my si uložený záznam jen přečteme.
 */
import { novyId } from "./chat";
import { uzVlozeno } from "./importVlozeni";

/** Déle si nepovedený pokus nepamatujeme: stejný text za hodinu už je nový záměr. */
const PLATNOST_MS = 15 * 60_000;

export type PametPokusu = Map<string, { id: string; kdy: number }>;

type Chyba = { code?: string; message?: string };
type Odpoved<T> = { data: T | null; error: Chyba | null };
type Klient = {
  from: (tabulka: string) => {
    insert: (radek: unknown) => { select: (sloupce: string) => { single: () => PromiseLike<Odpoved<unknown>> } };
    select: (sloupce: string) => { eq: (sloupec: string, hodnota: string) => { maybeSingle: () => PromiseLike<Odpoved<unknown>> } };
  };
};

function platny(pamet: PametPokusu, podpis: string, ted: number) {
  for (const [k, v] of pamet) if (ted - v.kdy > PLATNOST_MS) pamet.delete(k);
  return pamet.get(podpis);
}

/**
 * `podpis` = obsah záznamu bez údajů, které se mezi pokusy mění (číslo
 * zakázky). Po úspěchu se pokus zapomene, takže další stejný záznam je nový.
 */
export async function vlozJednou<T>(
  klient: unknown,
  tabulka: string,
  radek: Record<string, unknown>,
  { pamet, podpis, sloupce = "*", ted = Date.now() }: { pamet: PametPokusu; podpis: string; sloupce?: string; ted?: number },
): Promise<Odpoved<T>> {
  const id = platny(pamet, podpis, ted)?.id ?? novyId();
  pamet.set(podpis, { id, kdy: ted });
  const k = klient as Klient;
  let r = await k.from(tabulka).insert({ ...radek, id }).select(sloupce).single();
  if (uzVlozeno(r.error)) {
    const ulozeny = await k.from(tabulka).select(sloupce).eq("id", id).maybeSingle();
    // Nenašel se = mezitím smazaný, nebo na něj člověk nevidí; platí původní chyba.
    if (ulozeny.data) r = ulozeny;
  }
  if (!r.error && r.data) pamet.delete(podpis);
  return r as Odpoved<T>;
}
