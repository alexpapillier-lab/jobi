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

/**
 * Plynulost (`mock-plynulost.spec.ts`): od stisku do snímku, na kterém je cíl
 * vidět (ms). Falešný backend, 5 000 zakázek, procesor zpomalený 4×, medián
 * ze tří průchodů. Stropy jsou zhruba trojnásobek toho, co se 22. 12. 2026
 * naměřilo (v závorce) – hlídají skokové zhoršení, ne šum stroje.
 */
export const ROZPOCET_PLYNULOSTI: Record<string, number> = {
  "customers poprvé": 400, // 99
  "calendar poprvé": 600, // 176
  "invoices poprvé": 500, // 160
  "statistics poprvé": 500, // 154
  "settings poprvé": 400, // 101
  "calendar podruhé": 150, // 39
  "settings podruhé": 200, // 55
  "zakázky ← settings": 300, // 90
  "detail zakázky – otevření": 300, // 75
  "detail – obsah po najetí": 350, // 113 při odezvě serveru 150 ms (bez přednačtení 280)
  "nová zakázka – otevření": 250, // 60
  "hledání – nejhorší úhoz": 150, // 32
  "kalendář → časová osa": 1_500, // 619
};
