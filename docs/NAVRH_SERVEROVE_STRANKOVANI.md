# Návrh: serverové stránkování, hledání a filtry seznamu zakázek

Stav: **návrh ke schválení** (7. 12. 2026). Nic z toho není implementované.
Navazuje na etapu 1 (`docs/ZATEZ.md`, oddíl 8, PR #62).

## Proč

Seznam zakázek se dnes načítá **celý** do prohlížeče (stránky po 1 000,
offset) a hledání, filtry, počty v záložkách i stránkování běží v paměti.
Etapa 1 odstranila to, co bylo drahé na vykreslení, ale zůstává:

| zakázek | data seznamu | paměť (halda) | celý seznam (runner) |
|---|---|---|---|
| 10 000 | 8,7 MB | 18 MB | 0,96 s |
| 50 000 | 43 MB | 55 MB | 4,0 s |

Plus znovunačtení celého seznamu po výpadku spojení / návratu na kartu
(nejspíš příčina pádu E2E `obnova-dat` u 11 800 zakázek). Růst je lineární
– servis se 100 000 zakázkami by měl ~90 MB přenosu na každé otevření.

## Co se musí zachovat (kritéria přijetí)

1. **Sedm režimů zobrazení** (list, grid, compact, compact-extra, timeline,
   stripe, status-grouped) včetně ručního pořadí ve skupinách a míchání
   reklamací do seznamu (`showClaimsInOrdersList`).
2. **Přesně stejné výsledky hledání** jako dnes: podřetězec bez ohledu na
   velikost písmen v `code`, `customer_name`, `customer_phone`, `title`
   (zařízení), `device_serial`, `notes`, `external_id`; telefon i po
   číslicích (≥ 3 číslice). Bez odstraňování diakritiky (dnes se neodstraňuje).
3. Všechny záložky a jejich počty (Vše, Aktivní, Moje, Dokončené, Termíny,
   Přesuny, Reklamace), filtr podle stavu, pobočkový filtr (vč. zakázek
   fyzicky na pobočce), řazení (od nejnovější; Termíny podle termínu).
4. **Realtime** mezi zaměstnanci (nová, změněná, smazaná zakázka se objeví
   bez obnovení), přítomnost v detailu, SMS odznaky.
5. **Exporty** a tisky nad výběrem.
6. **Oprávnění**: vše přes RLS přihlášeného (žádná SECURITY DEFINER funkce
   pro čtení zakázek), tarifní brány beze změny.
7. Desktop (Tauri) i web; chování při výpadku spojení.

## Architektura

### 1. Čtení – jedna RPC funkce, SECURITY INVOKER

```
zakazky_stranka(
  p_service uuid, p_skupina text, p_stav text, p_pobocka uuid,
  p_hledani text, p_po jsonb /* kurzor */, p_limit int
) returns setof <SLOUPCE_SEZNAMU + typ ('ticket'|'claim')>
```

- `SECURITY INVOKER` → platí RLS (po migraci 20261213090000 levné).
- **Stránkování kurzorem** (keyset) podle `(created_at desc, id desc)`,
  ne offsetem: stránka 200 stojí stejně jako stránka 1. Index
  `tickets (service_id, created_at desc, id desc) where deleted_at is null`.
- Termíny: kurzor podle `(expected_completion_at, id)`.
- Reklamace v seznamu: `union all` obou tabulek seřazený podle stejného
  klíče – stránka je pak skutečně promíchaná jako dnes.
- Klient si drží jen načtené stránky (typicky 1–3 × 50 řádků).

### 2. Hledání – stejná sémantika na serveru

- Generovaný sloupec `hledani_text = lower(concat_ws(' ', code,
  customer_name, customer_phone, title, device_serial, notes, external_id))`
  a `telefon_cislice = regexp_replace(customer_phone, '\D', '', 'g')`.
- Index `gin (hledani_text gin_trgm_ops)` → `ilike '%…%'` v milisekundách
  i u 100 000 řádků (pg_trgm je na Supabase k dispozici).
- **Parita**: jedna sada případů (JSON) se pouští ve vitest proti dnešní
  funkci v prohlížeči i v SQL testu proti `zakazky_stranka` – výsledky
  musí být totožné. Bez toho se nepřepíná.
- Pozor na `lower()` v Postgres vs `toLowerCase()` v JS u češtiny – oba
  pracují po znacích Unicode, parita test to ohlídá.

### 3. Počty v záložkách

`zakazky_pocty(p_service, p_pobocka, p_hledani)` – jeden agregační dotaz
(`count(*) filter (where …)` pro každou záložku + po stavech pro
status-grouped). Pravidla „aktivní / dokončené / moje / termín / přesun“
se přesunou z `patriDoSkupiny` do SQL; parita testem stejně jako hledání.

### 4. Režimy zobrazení

| režim | jak se stránkuje |
|---|---|
| list, grid, compact, compact-extra, stripe | stránka 50 kurzorem; čísla stránek → „Předchozí / Další“ + počet z `zakazky_pocty` |
| timeline | stejné jako list (seskupení podle dne nad načtenou stránkou) |
| status-grouped | skupiny a počty z `zakazky_pocty`; v každé skupině první stránka (`p_stav`), „Zobrazit další“ načte další (dnes už takhle vypadá UI z etapy 1) |
| ruční pořadí | pořadí ve skupině je v `rucniPoradi` (malé pole id) – server řadí `array_position` nad tím polem, zbytek podle data |

Skákání na libovolné číslo stránky (dnes 1…N) kurzor neumí levně – nahradí
se „Předchozí / Další“ + „Na začátek“. **To je jediná viditelná změna UI.**

### 5. Realtime

- Odběr `postgres_changes` zůstává (už dnes filtrovaný na servis).
- INSERT/UPDATE: řádek se vyhodnotí lokálně proti aktivní záložce, stavu
  a hledání (stejná funkce jako parita) → v načtené stránce se vloží /
  nahradí / odebere; mimo ni se jen přepočítají počty
  (`zakazky_pocty`, debounce 1 s).
- DELETE: odebrat + počty.
- Po výpadku / návratu na kartu: znovu se načte **jen aktuální stránka
  a počty** (dnes celý seznam) – to je hlavní výhra pro E2E `obnova-dat`.

### 6. Ostatní, kdo dnes čte celý seznam z paměti

Tohle je největší riziko – seznam v paměti dnes využívají i jiné části:

| kde | dnes | po změně |
|---|---|---|
| Zákazníci (zakázky zákazníka) | z paměti | vlastní dotaz `customer_id = …` (už existuje v `Customers.tsx`) |
| Detail – navigace, duplicity, přítomnost | z paměti | dotaz po jednom / malé dotazy |
| Dnes, Kalendář | vlastní dotazy | beze změny (etapa 2 je zúží) |
| SMS odznaky | podle viditelných zakázek | jen načtená stránka |
| Export seznamu | z paměti | edge funkce / RPC se stejnými filtry, stránkuje sama |
| Hromadné akce, tisk výběru | z paměti | nad načtenou stránkou + „vše podle filtru“ přes RPC |

Před implementací se projdou všechna použití `cloudTickets`
(11 souborů) a ke každému se rozhodne podle tabulky.

## Zavedení

1. RPC + indexy + parita testy (hledání, záložky, pobočky, RLS) – bez
   změny UI. Migrace ke schválení.
2. Klient za přepínačem na úrovni servisu (`service_settings`), výchozí
   vypnuto. **Stínový režim** v E2E servisu: počítá se oběma cestami a
   rozdíly se logují do `error_logs`.
3. Zapnout pro E2E servis → staging → velké servisy → všechny.
4. Starou cestu odstranit až po týdnu bez rozdílů.

Odhad: 1. krok 2–3 dny, 2. krok 4–6 dní (nejvíc práce je tabulka v bodě 6),
3.–4. krok provozní.

## Rizika

| riziko | opatření |
|---|---|
| Hledání najde něco jiného než dnes | parita testy, stínový režim |
| Počty v záložkách se rozejdou se seznamem | stejná SQL pravidla pro obojí, test |
| Realtime změna „vypadne“ ze stránky | lokální vyhodnocení + přepočet počtů; po návratu se stránka načte znovu |
| Zapomenuté místo, které čte celý seznam | inventura `cloudTickets` před začátkem; za přepínačem |
| Offline / výpadek (desktop) | dnes se data drží v paměti; po změně se drží načtené stránky – psaní funguje přes frontu zápisů jako dnes, procházení starších stránek offline ne |
| Skok na číslo stránky zmizí | „Předchozí / Další / Na začátek“; hledání nahrazuje skákání |
| Index trigramů zvětší tabulku | odhad +30–50 % velikosti indexů `tickets`; změřit na kopii |
