/**
 * Hledání bez ohledu na háčky a čárky: „dvorak“ najde „Dvořák“ a naopak.
 *
 * Protějšek v databázi je public.bez_diakritiky (seznam zakázek na serveru);
 * shodu hlídá pravidlaSeznamu.parita.test.ts.
 */

/** Malá písmena bez háčků a čárek. */
export function bezDiakritiky(s: string): string {
  // Většina hodnot (čísla zakázek, IMEI, telefony) je čisté ASCII – bez rozkladu.
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(s)) return s.toLowerCase();
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Hledání ve výběrech přímo v aplikaci (zařízení, díly, modely): stačí část
 * slova, bez háčků a v libovolném pořadí – „displej 13“ najde „iPhone 13
 * displej“. Prázdný dotaz odpovídá všemu. Dotaz se připraví jednou, seznamy
 * mají tisíce položek.
 */
export function hledac(dotaz: string): (...texty: (string | null | undefined)[]) => boolean {
  const slova = bezDiakritiky(dotaz).split(/\s+/).filter(Boolean);
  return (...texty) => {
    if (!slova.length) return true;
    const kde = bezDiakritiky(texty.filter(Boolean).join(" "));
    return slova.every((s) => kde.includes(s));
  };
}

/** Písmena, která se v češtině, slovenštině, polštině a němčině píšou i se znaménkem. */
const VARIANTY: Record<string, string> = {
  a: "aáäąâà",
  c: "cčć",
  d: "dď",
  e: "eéěęëè",
  i: "iíî",
  l: "lĺľ",
  n: "nňń",
  o: "oóôöő",
  r: "rřŕ",
  s: "sšś",
  t: "tť",
  u: "uúůüű",
  y: "yý",
  z: "zžźż",
};

/**
 * Podmínka pro dotaz do databáze (operátor `imatch`, tj. `~*`): text kdekoli
 * v hodnotě, bez ohledu na velikost písmen a diakritiku.
 *
 * Výsledek je bezpečný do výrazu `or(…)`: zůstanou jen písmena, číslice,
 * mezery a `@ - _ /`; cokoli jiného (tečka, závorka, čárka, uvozovka, zpětné
 * lomítko) nahradí `.` = libovolný znak, takže nic nerozbije výraz ani regex.
 */
export function vzorHledani(dotaz: string): string {
  return [...bezDiakritiky(dotaz.trim())]
    .map((z) => {
      if (VARIANTY[z]) return `[${VARIANTY[z]}]`;
      return /[\p{L}\p{N}@\-_/ ]/u.test(z) ? z : ".";
    })
    .join("");
}

/**
 * Podmínky pro víc sloupců, připravené do `.or(…)`. Víc slov nemusí být za
 * sebou: „novak jan“ najde „Jan Novák“ (všechna slova v témže sloupci).
 */
export function podminkyHledani(sloupce: readonly string[], dotaz: string): string[] {
  const slova = dotaz.trim().split(/\s+/);
  // Bez písmen je to telefon nebo číslo zakázky – ty drží pohromadě.
  const vzory = slova.length > 1 && slova.length <= 6 && /[a-z]/.test(bezDiakritiky(dotaz)) ? slova.map(vzorHledani) : [vzorHledani(dotaz)];
  return sloupce.map((s) => {
    const casti = vzory.map((v) => `${s}.imatch."${v}"`);
    return casti.length > 1 ? `and(${casti.join(",")})` : casti[0];
  });
}
