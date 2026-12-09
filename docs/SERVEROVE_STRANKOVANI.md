# Serverové stránkování seznamu zakázek – implementace a měření

Návrh (schválený majitelem): `docs/NAVRH_SERVEROVE_STRANKOVANI.md` ve větvi
`vykon/etapa-2` (PR #66). Tady je stav implementace a naměřený přínos.

## Co je hotové

| Část | Kde | Stav |
|---|---|---|
| Pravidla seznamu bez Reactu | `src/pages/Orders/pravidlaSeznamu.ts` | hotovo, aplikace je používá |
| SQL funkce `zakazky_seznam`, `zakazky_pocty` | `supabase/migrations/20261228090000_zakazky_seznam.sql` | hotovo, klient je volá jen se zapnutým přepínačem |
| Test parity prohlížeč × server | `pravidlaSeznamu.parita.test.ts` → `supabase/tests/zakazky_seznam_parita.sql` | 1 650 kombinací + stránkování + počty + RLS |
| Klient za přepínačem | `serverovySeznam.ts`, `useServerovySeznam.ts`, `useFiltrSeznamu.ts`, `Orders.tsx` | hotovo, výchozí stav vypnuto |

Migrace vytváří funkce a jednu novou tabulku přepínače (bez cizího klíče):
na existující tabulky ani indexy nesahá a nezamyká je. Funkce jsou `SECURITY INVOKER` – čtou pod RLS přihlášeného,
stejně jako dnešní `select` z klienta. Anon je volat nesmí (hlídá test).

### Parita

Generátor ve vitestu vytvoří deterministická data (diakritika, prázdná jména
a čísla, neznámé stavy, zásilky mezi pobočkami, shodné časy přijetí, smazané
zakázky, reklamace) a pro každou kombinaci záložky (7), filtru stavu,
hledání, pobočky, filtru přesunů, míchání reklamací a podskupiny reklamací
spočítá výsledek **stejnými funkcemi, jaké používá aplikace**. Do SQL
souboru zapíše otisk (md5) očekávaného pořadí, výřez stránky a počty;
`scripts/test-migrace-na-cisto.sh` (CI) ho ověří proti databázi.

Po změně pravidel v aplikaci test ve vitestu selže, dokud se soubor znovu
nevygeneruje (`PARITA_ZAPIS=1 npx vitest run src/pages/Orders/pravidlaSeznamu.parita.test.ts`)
a SQL funkce neupraví tak, aby CI prošlo.

CI databáze se zakládá s `lc_ctype=C.UTF-8`, aby `lower('Š')` vracelo `š`
jako v produkci (en_US.UTF-8); s `C` by hledání s diakritikou v testu
nesedělo.

## Měření (7. 12. 2026)

Lokální Postgres (MacBook), přihlášený vlastník servisu pod RLS, medián
z 5 běhů. Čas = databáze včetně serializace řádků do JSON; KB = velikost
JSON, kterou by PostgREST poslal. Zátěžová data jen lokálně, v produkci se
nic nevytvářelo.

| Zakázek | Dnes: celý seznam | | Nově: stránka 50 (Vše) | Hledání „novák“ | Termíny | Počty záložek | Nově KB |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 000 | 4 ms | 640 KB | 4 ms | 6 ms | 4 ms | 3 ms | 41 |
| 10 000 | 54 ms | 6,4 MB | 21 ms | 39 ms | 18 ms | 23 ms | 41 |
| 50 000 | 145 ms | 32 MB | 94 ms | 179 ms | 76 ms | 104 ms | 41 |
| 100 000 | 286 ms | 64 MB | 197 ms | 351 ms | 149 ms | 199 ms | 41 |

Dnešní cesta k času databáze přidává přenos celého seznamu, jeho parsování
a mapování v prohlížeči a pak filtrování při každém úhozu nad všemi
řádky. Nová cesta posílá vždy ~41 KB a stránka i počty jdou paralelně.

**První verze funkce byla 4× pomalejší** (100 000: stránka 790 ms). Dvě
příčiny, obě opravené:

1. Pomocné funkce měly `set search_path` – funkce se SET se nedá rozbalit
   do volajícího dotazu, takže se nejdřív sestavil celý mezivýsledek.
   Pomocné funkce jsou proto bez SET (jsou SECURITY INVOKER a vše je
   kvalifikované, search_path na nich nic nemění).
2. JSON řádku se stavěl pro všechny odpovídající zakázky (≈ 400 ms
   u 100 000). Teď jen pro řádky stránky.

### Velikost servisů v produkci (čtecí SELECT, 7. 12. 2026)

6 servisů se zakázkami, největší **4 302**, 90. percentil 2 309. Při
dnešních velikostech je přínos malý (celý seznam největšího servisu
≈ 2,7 MB a dnešní dvoukolové načítání ukáže první stránku rychle).
Přínos roste se servisem: od ~10 000 zakázek dnešní cesta stahuje
megabajty a filtruje v paměti tisíce řádků při každém úhozu.

Další index (trigramy pro hledání) se zatím nepřidává: hledání „novák“
u 100 000 zakázek trvá 351 ms bez něj, přidal by se až podle provozu.

## Přepínač a chování klienta

Přepínač je **jen v Owner panelu** (Nastavení → Owner → vybraný servis →
„Serverové stránkování seznamu zakázek“), zvlášť pro každý servis. Servis
ani jeho admin ho nevidí ani nezmění – a nejen v UI: režim je v tabulce
`serverove_strankovani`, kam nemá nikdo zápisovou politiku, a jediná cesta
zápisu je RPC `nastav_serverove_strankovani`, které ověřuje `je_root_owner()`
(test `supabase/tests/serverove_strankovani_prepinac.sql`). Členové servisu
režim jen čtou, aby aplikace věděla, kterou cestu použít.

| Režim | Seznam | Co se děje navíc |
|---|---|---|
| žádný řádek / `vypnuto` (**výchozí**) | jako dřív: celý seznam v prohlížeči | nic – kód serverového stránkování se nevolá |
| `stin` | jako dřív | server se ptá na stejnou stránku a počty; rozdíl → `error_logs` (`orders.strankovani_rozdil`), nejvýš 20 záznamů za běh aplikace |
| `zapnuto` | stránka a počty ze serveru | celý seznam se nestahuje |

Změna se projeví hned (realtime na `serverove_strankovani`), bez obnovení
stránky. Vypnutí načte celý seznam znovu jako dřív. Klient nic nezapisuje,
takže zapnutí ani vypnutí nemůže ztratit data. Když tabulku nejde přečíst
(chyba, starší databáze), platí `vypnuto`.

Doporučený postup: E2E servis `stin` → bez rozdílů → `zapnuto` v E2E servisu
→ další servisy podle velikosti.

**Stínový log neobsahuje osobní údaje:** jen počty, index první neshody,
záložku, klíč stavu, délku hledaného textu (ne text), číslo stránky.

### Zapnuto – jak se chovají jednotlivé části

- **7 režimů zobrazení**: stránkované režimy berou jednu stránku. „Vše na
  jedné stránce“ a seskupení podle stavů načtou celý odpovídající seznam
  po dávkách 500 (stejný objem jako dřív, ale filtruje server).
- **Hledání**: úhozy se slévají (200 ms) do jednoho dotazu.
- **Počty v záložkách a v nabídce stavů**: `zakazky_pocty`, paralelně se stránkou.
- **Filtr „Dlouho ve stavu (N)“** (zapomenuté zakázky): parametr `p_dlouho`
  (`{stav: dni}`) u `zakazky_seznam` (jen zakázky po limitu, bez reklamací)
  a `zakazky_pocty` (klíč `dlouho`), migrace
  `20261231160000_zakazky_dlouho_ve_stavu.sql`. Klient ho posílá, jen když
  je hlídání zapnuté; bez něj se funkce chovají jako dřív.
- **Realtime**: změna zakázky (i dotažení po výpadku spojení) a změna
  reklamací načtou stránku a počty znovu (slité po 300 ms). Řádky na
  stránce se do té doby ukazují v aktuální podobě z paměti; zakázka, která
  z paměti zmizela (smazání), zmizí hned.
- **Detail, tisky, akce**: řádky stránky se doplňují do paměti, plný řádek
  se dotahuje jako dřív (`zajistiPlnouZakazku`) – nově i pro zakázku, která
  v paměti není (původní zakázka reklamace, převedená reklamace).
- **Odkaz na zakázku z jiné obrazovky** (Zákazníci, Faktury, Kalendář, Dnes,
  SMS, chat, statistiky…): zakázka, která není na stránce, se nejdřív dotáhne
  (`zajistiPlnouZakazku`) a pak se otevře detail se stejnými parametry
  (návrat na stránku, SMS panel). „Zakázka nebyla nalezena“ jen když ji server
  nevrátí (smazaná, cizí servis, RLS) nebo patří jiné pobočce – jako dřív.
  Dotažení zruší nový odkaz nebo změna servisu, ne spotřebovaný intent
  (skrytá stránka Zákazníci spotřebuje intent hned v témže vykreslení).
- **Hledání mimo stránku** („toto zařízení u vás už bylo“, výběr původní
  zakázky v nové reklamaci, návrh z objednávky): odpovídající zakázky se
  dotáhnou ze serveru (`dotahniZakazky`, nejvýš 100) a dosavadní funkce je
  najdou v paměti.
- **Záložní číslování zakázek** (když selže `dalsi_cislo_zakazky`): ptá se
  databáze, ne neúplné paměti.
- **Reklamace** se načítají celé jako dřív (jsou jich řádově méně).
- **Oprávnění**: funkce jsou SECURITY INVOKER – vidí přesně to, co RLS.

### Testy

- `src/pages/Orders/serverovySeznam.test.ts` – přepínač, hranice Termínů, obsah stínového logu, sloupce řádku.
- `supabase/tests/serverove_strankovani_prepinac.sql` – přepnout smí jen majitel aplikace (RPC i přímý zápis), člen čte, cizí ne.
- `e2e-vykon/mock-rezimy.spec.ts` – 7 režimů × (prohlížeč, server).
- `e2e-vykon/mock-strankovani.spec.ts` – realtime založení a změna stavu, okamžité vypnutí;
  odkaz z jiné obrazovky na zakázku mimo stránku (vypnuto i zapnuto) a na neexistující zakázku.
- Mock RPC (`e2e-vykon/mock/seznamServeru.ts`) je přepis SQL jen pro napojení klienta;
  shodu pravidel hlídá test parity proti databázi.

### Známá omezení zapnutého režimu

- „Toto zařízení už bylo“ dotahuje podle zadaného textu sériového čísla;
  stejné číslo uložené v jiném tvaru (mezery, pomlčky) server substringem nenajde.
- Karta Prvních kroků počítá ze zakázek v paměti (stránka a dotažené).
