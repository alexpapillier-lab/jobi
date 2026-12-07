# Serverové stránkování seznamu zakázek – implementace a měření

Návrh (schválený majitelem): `docs/NAVRH_SERVEROVE_STRANKOVANI.md` ve větvi
`vykon/etapa-2` (PR #66). Tady je stav implementace a naměřený přínos.

## Co je hotové

| Část | Kde | Stav |
|---|---|---|
| Pravidla seznamu bez Reactu | `src/pages/Orders/pravidlaSeznamu.ts` | hotovo, aplikace je používá |
| SQL funkce `zakazky_seznam`, `zakazky_pocty` | `supabase/migrations/20261218090000_zakazky_seznam.sql` | hotovo, klient je zatím nevolá |
| Test parity prohlížeč × server | `pravidlaSeznamu.parita.test.ts` → `supabase/tests/zakazky_seznam_parita.sql` | 1 650 kombinací + stránkování + počty + RLS |
| Klient za přepínačem | – | další krok |

Migrace jen vytváří funkce: nesahá na tabulky ani indexy, nebere zámky
tabulek. Funkce jsou `SECURITY INVOKER` – čtou pod RLS přihlášeného,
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
