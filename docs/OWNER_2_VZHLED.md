# Owner 2.0 – vzhled, mobil a efektivita (proud I, body 26–29 a 37)

Větev `admin/proud-I` (z `admin/kostra`). Jen `src/admin` – zákaznická aplikace, migrace
ani výpočty se neměnily. Datum: 8. 12. 2026.

## 1. Jak audit proběhl

- **Automatický průchod** (Playwright, skript v pracovní složce): 35 obrazovek a záložek
  (Přehled, Servisy, detail servisu se všemi 5 záložkami u dvou servisů, Obchod – Zájemci,
  Úkoly, Příležitosti, Audit; Analytika – Live, Využití funkcí, Onboarding, Zdraví, Porovnání,
  Feedback, Oznámení, Report; Peníze – Platby, Faktury, Provize, Ekonomika; Provoz – všech
  8 částí; Nastavení – 3 části) × šířky **1920, 1440, 1024, 768, 430, 390, 375, 320** ×
  **světlý i tmavý režim** = 560 měření. Na každém se měřilo: vodorovné přetečení stránky
  i prvků mimo posuvné kontejnery, vodorovně posuvné kontejnery, oříznutý text
  (`text-overflow: ellipsis`), kontrast textu (WCAG AA proti skutečnému složenému pozadí),
  dotykové plochy < 40 px na telefonu, chyby v konzoli, prázdné stavy.
- **Ruční průchod** snímků 1440 / 390 / 375 / 320 (světlý i tmavý) a druhý průchod jen na
  UX hlavních obrazovek (Přehled, detail servisu, Platby, Faktury, Ekonomika, Úkoly,
  Zájemci), dialogy (Zapsat platbu, Přidat náklad, Nový úkol), ⌘K, list „Další“.
- Ukázková data `?demo=60`. Zdraví, Porovnání, Feedback, Oznámení, Report, Provoz a
  Nastavení v ukázkovém režimu záměrně nic nezobrazují (čtou serverové agregace / ostrá
  data) – u nich se kontroloval jen prázdný stav a sdílené komponenty (tabulky, dialogy,
  tóny); proti produkci se nic nespouštělo.

### Souhrn měření

Součty přes všech 35 obrazovek na dané šířce (světlý režim, tmavý v závorce).

| Ukazatel | Před | Po |
|---|---|---|
| Texty pod WCAG AA, 1440 px | 2 360 (368) | 7 (6)¹ |
| Texty pod WCAG AA, 390 px | 1 760 (86) | 7 (6)¹ |
| Ovládací prvky < 40 px, 390 px | 2 327 (2 320) | 652 (652)² |
| Ovládací prvky < 40 px, 320 px | 2 291 (2 300) | 644 (644)² |
| Prvek přetékající mimo stránku (Ekonomika, 1440–320 px) | 5 šířek | 0 |
| Vodorovně posuvné kontejnery 1440 / 1024 / 768 | 3 / 10 / 10 | 1 / 3 / 2³ |
| Obrazovky s vodorovně posouvanou tabulkou na telefonu (≤ 430) | 4 (Servisy, Platby, Faktury, Adopce) | 1 (Adopce)⁴ |
| Bubliny „i“ mimo obrazovku, 320 px | 16 | 0 |
| Oříznutý text (ellipsis) 1440 / 768 / 375 / 320 | 7 / 50 / 213 / 402 | 0 / 14 / 38 / 136⁵ |
| Položek spodní navigace na telefonu | 8 | 5 |
| Chyby v konzoli (kromě hlášky o chybějící konfiguraci Supabase v ukázkovém režimu) | 0 | 0 |

¹ popisky os grafu Ekonomiky (SVG `fill` – měření čte `color`, skutečný kontrast je
v pořádku) a záměrně utlumený řádek „Provize – interní servisy · mimo výsledek“.
² textové odkazy uvnitř řádků tabulek, jejichž celý řádek je klikací (≥ 44 px),
„i“ u metodiky a zaškrtávací pole úkolů (mají neviditelně rozšířenou plochu na 40 px),
tlačítka rozbalení v CRM.
³ kanban zájemců (záměr – fáze vedle sebe), záložky Servisů na tabletu (se zeslabeným
okrajem), tabulka vyúčtování provizí v Ekonomice při 1024 px.
⁴ matice Adopce (funkce × stav) při 320 px. Roční historie plateb je samostatná záložka mimo
automatický průchod, posouvá se záměrně. Zbylé posuvné prvky na telefonu jsou řady záložek
a čipů se zeslabeným okrajem.
⁵ jen dlouhé názvy servisů a zájemců v úzkých řádcích (celý název je v detailu i v `title`).

## 2. Nalezené problémy a opravy

| # | Problém | Šířka / režim | Oprava | Stav |
|---|---|---|---|---|
| 1 | `--ow-dim` (58 %) dával 4,2–4,4:1, `--ow-faint` (40 %) 2,5:1 – a faint nese drobný text (štítky navigace, počty v záložkách, osy) | vše, světlý | dim 68 % (5,7:1), faint 62 % (4,5–5:1) | opraveno |
| 2 | Tóny `ok/warn/bad` ve světlém režimu pod 4,5:1 na pozadí (warn 3,7:1) | vše, světlý | `#177245 / #985a00 / #b3302a` | opraveno |
| 3 | `.ow-dialog form { display: contents }` – sdílené pravidlo rušilo rozvržení **všech** formulářů v dialozích (CRM: Nový úkol, Příležitost, Zájemce – dva sloupce se slily do jednoho, ztráta odsazení); obezličky v `ekonomika.css` a `rust.css` | vše | zúženo na `.ow-dialog-form` (zápis platby), obezličky odstraněny | opraveno |
| 4 | Nativní zaškrtávací pole v tmavém režimu skoro neviditelné (okraj ~1,6:1), na telefonu 16 px | tmavý, ≤ 430 | vlastní kreslení (okraj 55 % textu, zaškrtnuté v akcentu), na telefonu 22 px + neviditelná plocha 40 px | opraveno |
| 5 | Spodní navigace: 7 sekcí + hledání, popisky „Nastavení/Analytika“ se tlačily, plochy 34 px | ≤ 760 | 5 položek: Přehled, Servisy, Obchod, Peníze, **Další** (spodní list s Analytikou, Provozem, Nastavením a přímými odkazy na podstránky, Hledat, Zpět do Jobi); hledání (⌘K) v horní liště | opraveno |
| 6 | Tlačítka, záložky, čipy, segmenty, pole, položky menu 24–34 px | ≤ 760 | jednotně min. 40 px (položky menu 44 px), pole 40 px a 16 px písmo (iOS nezoomuje) | opraveno |
| 7 | Platby a Faktury na telefonu = desktopová tabulka s vodorovným posouváním (6–10 sloupců) | ≤ 900 | režim `data-karty`: řádek jako kompaktní karta (hlavní údaj, období/částka/uhrazeno s popisky, stav, akce přes celou šířku) | opraveno |
| 8 | Servisy a Faktury přetékaly o 25–40 px i na 1440 px; na 1024/768 posuvník u Servisů, Plateb i Faktur | 1440, 1024, 768 | užší odsazení buněk do 1500 px, vedlejší sloupce (`data-desktop`, členové, zakázky, chyby, poslední zakázka) do 1100 px skryté, Tarif/Stav do 900 px, zalamování Pozornosti | opraveno |
| 9 | Detail servisu: 5 záložek v mřížce 2 × 2 + osamocená „Diagnostika“ | ≤ 760 | krátké názvy (Profil, Předplatné, Tým, Aktivita, Diagnostika) v jednom řádku i při 320 px | opraveno |
| 10 | Detail servisu: „…“ se při 320 px zalomil samostatně pod akce | 320 | kratší „Předplatné“ na telefonu, do 360 px dvě hlavní akce na první řádek | opraveno |
| 11 | Hodnota ukazatele „Čeká na den platby“ vytékala z dlaždice | ≤ 430 | text hodnoty a stav se zalamují | opraveno |
| 12 | Poznámky pod ukazateli a podtitulky řádků oříznuté „…“ (např. „opakovaný měsíční příje…“) | 768–320 | zalamování (`text-wrap: pretty`) | opraveno |
| 13 | Celá skupina K vyřízení (i tlačítka a názvy) červená/oranžová – obecné `.ow [data-ton="problem"]` z etapy 3 dědilo do skupiny; totéž hrozilo u `pv-cast`, `pv-souhrn`, `ow-rs-servis` | vše | tón jen v levém pruhu a tečce, text zpět v barvě textu | opraveno |
| 14 | Odznak počtu v navigaci: červená na červené (2,8–3,8:1), v tmavém bílý na světle červené | vše | plná tmavě červená + bílé číslo (6,2:1), varování s jemnějším podkladem | opraveno |
| 15 | Ekonomika: obsah přetékal mimo stránku; metodika „i“ u pravého okraje vyjížděla z okna | 1440–320 | bublina se při otevření překlopí doleva | opraveno |
| 16 | Metodika „i“ na telefonu 16 px a bublina mimo obrazovku | ≤ 760 | 22 px + rozšířená plocha, obsah jako list nad spodní navigací | opraveno |
| 17 | Řádky „Aktivita“ v Přehledu měly napevno `min-height: 38px` (inline styl) | ≤ 760 | `data-husty`, na telefonu 44 px | opraveno |
| 18 | Popisy a stavy (Zobrazit, Upravit, Evidence plateb, drobečková navigace, „Definice a zdroj“, odkazy v CRM) 15–19 px vysoké | ≤ 760 | min. 40 px | opraveno |
| 19 | Rovnice pod ukazateli Plateb nalepená na dlaždice (záporný okraj) | vše | normální odstup | opraveno |
| 20 | Počty v čipech s průhledností 0,7 (3,2:1) | vše | bez průhlednosti | opraveno |
| 21 | Šipky období v Ekonomice 24 px | ≤ 760 | 40 px | opraveno |
| 22 | Vodorovně posuvné záložky a čipy bez náznaku, že pokračují | ≤ 1100 | zeslabený pravý okraj (maska) | opraveno |
| 23 | Popisky pruhů v Ekonomice („4 platby · z toho ≈ …“) oříznuté | 1440 | zalamování | opraveno |
| 24 | Patička hlavního ukazatele Ekonomiky („předběžný – 3 variabilních plateb nemá částk…“) oříznutá | 1440 | zalamování | opraveno |
| 25 | Čtyři ukazatele na tabletu 768 px jako úzké sloupce s textem po slovech | 761–900 | dvě řady po dvou | opraveno |
| 26 | Nový úkol z globálního seznamu neuměl předvyplnit servis | vše | `?novy=1&s=<servis>` předvyplní vazbu (lze změnit) | opraveno |
| 27 | „Faktury“ v menu detailu vedly na všechny faktury | vše | „Faktury servisu“ s filtrem | opraveno |
| — | Kanban zájemců se na desktopu vodorovně posouvá | 1440 | záměr (fáze vedle sebe), ponecháno | beze změny |
| — | Roční historie plateb a matice adopce se posouvají | ≤ 430 | specializované posouvání povolené zadáním | beze změny |

Prázdné stavy: všech 14 nalezených má nadpis i vysvětlení (např. „V ukázkovém režimu
nedostupné – …“, „Bez chyb – za posledních 24 hodin…“). Nefunkční tlačítka ani prázdné
položky navigace nalezeny nebyly; všechny odkazy navigace i listu „Další“ vedou na existující
obrazovky.

## 3. Mobilní UX

- **Navigace:** 5 položek dole (Přehled s počtem k vyřízení, Servisy, Obchod, Peníze, Další),
  hledání ⌘K vpravo nahoře. „Další“ je spodní list (Escape / klik mimo zavře) s přímými odkazy
  na všech 19 podstránek Analytiky, Provozu a Nastavení – např. Provoz › Chyby = 2 dotyky.
- **Dotykové plochy** ≥ 40 px u všech ovládacích prvků, zaškrtávací pole 22 px s plochou 40 px.
- **Tabulky:** Platby a Faktury jako karty; Servisy jen název + platba (zbytek v detailu);
  Ekonomika a Provize už měly vlastní kompaktní řádky; roční historie záměrně posuvná.
- **Dialogy** jako spodní listy (zápis platby, nový úkol, náklad), patička s akcemi drží dole.
- **Bezpečný odstup od spodní navigace** – obsah končí nad lištou, `safe-area-inset-bottom`.
- Úlohy z bodu 28 ověřené na 390/375/320: stav Jobi (Přehled), najít servis (lupa → psaní),
  zapsat platbu (Přehled → Zapsat platbu → list), přidat náklad (Ekonomika › Náklady → Přidat),
  přidat poznámku (detail → Profil, formulář nahoře), dokončit úkol (Přehled → Hotovo,
  nebo Úkoly → zaškrtnout), prohlédnout ekonomiku, technický problém (Přehled → Zobrazit chyby).

## 4. Efektivita – kliky před / po (bod 29)

| Úloha | Před | Po |
|---|---|---|
| Zjistit, co řešit | 0 (Přehled je výchozí) | 0 |
| Najít servis | ⌘K, psaní, Enter | stejně; na telefonu lupa nahoře místo v přeplněné liště |
| Zapsat platbu známému servisu (mimo K vyřízení) | ⌘K → servis → detail → Zapsat platbu → Zapsat (3 kroky + přechod) | ⌘K „název“ → **Zapsat platbu – servis** → Zapsat (2 kroky, bez přechodu) |
| Zapsat platbu dlužníkovi | Přehled → Zapsat platbu → Zapsat (2) | 2 (beze změny) |
| Dokončit úkol z K vyřízení | Otevřít úkol → dialog → Stav „Hotovo“ → Uložit (4) | **Hotovo** (1) |
| Nový úkol k servisu | ⌘K → servis → CRM → Nový úkol → … (4) | ⌘K → **Nový úkol – servis** (2), servis předvyplněný |
| Upravit tarif | ⌘K → servis → Upravit předplatné (3) | ⌘K → **Upravit předplatné – servis** (2) |
| Faktury jednoho servisu z detailu | … → Faktury → psát název (2 + psaní) | … → **Faktury servisu** (2) |
| Provoz › Chyby na telefonu | Provoz → záložka Chyby (2, malé plochy) | Další → Chyby (2, plochy 44 px) |
| Změnit fázi zájemce | desktop přetažení (1); telefon karta → Fáze (2) | beze změny |
| Přidat poznámku | detail → formulář nahoře (0 přechodů) | beze změny |

Všechny nové rychlé akce používají existující sdílené cesty: zápis platby přes
`useZapisPlatby().otevri` (stejný dialog a kontext jako Přehled/Platby/Faktury), dokončení
úkolu přes `ulozUkol` (RPC `crm_ukol_uloz`, stejně jako zaškrtnutí v seznamu), předplatné
přes adresovatelný dialog `?dialog=predplatne`. Stav filtrů, období a pohledů zůstává
v adrese (beze změny).

## 5. Co zůstává

- Zdraví, Porovnání, Feedback, Oznámení, Report, Provoz a Nastavení nejdou v ukázkovém
  režimu vykreslit s daty – vizuální kontrolu s daty je potřeba udělat na lokální databázi
  (stejné sdílené komponenty a CSS jsou opravené, specifické rozvržení těchto obrazovek ne).
- Textové odkazy uvnitř klikacích řádků tabulek zůstávají menší než 40 px (cílem je celý řádek).
- Kanban zájemců na telefonu nemá přetažení – fáze se mění v panelu zájemce (select).
- Tmavý režim: hlavní tlačítko (`data-hlavni`) je světlé na tmavém – v pořádku, ale akcentní
  modrá se pro hlavní akce zatím nepoužívá; sjednocení na modrou by byl samostatný krok
  (bod 26 „konzistentní využití modré“) s dopadem na všechny obrazovky.
- Tabulka vyúčtování provizí v Ekonomice se při 1024 px posouvá (926 / 794 px).
- Původní panely (Nastavení, „Původní panel“ v Provizích a Provozu) si drží vlastní vzhled.

## 6. Ověření

- `npx tsc --noEmit -p .` – 0 chyb
- `npx vitest run src/admin` – 15 souborů, 234 testů prošlo
- `npx eslint src/admin` – 0 chyb, 0 varování
- Snímky: `docs/owner2/final/` (82 PNG, popis v `README.md`), archiv `docs/owner2/final.zip`.
