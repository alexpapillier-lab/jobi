/**
 * Rozpočty výkonnostních testů (milisekundy, medián ze tří čistých běhů).
 *
 * Rozpočet je hranice, za kterou je to pro člověka u pultu znatelně pomalé –
 * ne „co jsme naměřili + rezerva“. Když se překročí, test spadne a v příloze
 * běhu jsou všechna čísla; rozpočet se nezvedá, dokud se nezjistí proč.
 *
 * Výchozí hodnoty z měření 7. 12. 2026 (E2E servis, 11 800 zakázek) a 6. 9.
 * 2026 (zátěžový servis, 4 800 zakázek) jsou v docs/ZATEZ.md, oddíl 7.
 */
export const ROZPOCET = {
  /** Po přihlášení je vidět první řádek seznamu – dál se dá pracovat. */
  prvniRadekMs: 4_000,
  /** Dojel celý seznam (hledání a počty pracují nad všemi zakázkami). */
  celySeznamMs: 30_000,
  /** Jeden úhoz do hledání – přefiltrování a překreslení seznamu. */
  uhozHledaniMs: 300,
  /** Otevření detailu zakázky ze seznamu. */
  detailMs: 3_000,
};

/**
 * Od kolika zakázek je servis „velký“. Menší servis se změří taky (rozpočty
 * platí pro každý), jen se do výsledku zapíše, že o velkém servisu nic neříká.
 * Velký servis patří na staging (jobi-interni:docs/STAGING_NAVRH.md), ne do ostrého
 * E2E servisu, který se denně uklízí.
 */
export const VELKY_SERVIS = 10_000;
