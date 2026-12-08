# Owner 2.0 – finální snímky (proud I, 8. 12. 2026)

Skutečná implementace (žádné makety), vývojový server na portu 1458,
`/servisadmin/servisadmin.html?demo=60#/…` – **ukázkový režim, 60 smyšlených servisů**,
požadavky na ostrý backend jsou zablokované (`src/admin/demoRezim.ts`). Žádná skutečná data.
Světlý režim. Desktop DPR 1, telefon (`< 760 px`) DPR 2, výška okna 900 / 844 px.
Každý snímek vznikl v novém okně prohlížeče, takže na něm nezůstal dialog z předchozí obrazovky.
Admin se posouvá ve vlastním kontejneru: `…-b.png` je tatáž obrazovka posunutá o výšku okna.
Komprimováno pngquantem (kvalita 70–90). Archiv: `docs/owner2/final.zip`.

Pojmenování `NN-obrazovka-sirka[-b].png`.

| Č. | Obrazovka | Šířky | Co ukazuje |
|---|---|---|---|
| 01 | Přehled | 1920, 1440, 1024, 768, 430, 390, 375, 320 (+ `-b`) | ukazatele, K vyřízení (skupiny jen s tónovým pruhem, úkol CRM s „Hotovo“ a „Upravit“), spodní navigace se 5 položkami a hledáním nahoře na telefonu |
| 02 | Servisy | 1440, 390 | seznam; na telefonu jen název + platba, pohledy se zeslabeným okrajem |
| 03 | Detail servisu – Profil | 1920 … 320 (+ `-b`) | hlavička s akcemi, pět záložek (na telefonu krátké názvy v jednom řádku), ukazatele se zalomeným textem, poznámky |
| 04 | Detail – Předplatné a moduly | 1440, 390 | v ukázkovém režimu vysvětlení, proč data nejsou (čte jen ostrá data) |
| 05 | Detail – Aktivita | 1440, 390 | analytika servisu |
| 06 | Detail dlužníka | 1440, 390 | „Zapsat platbu“ jako hlavní akce |
| 07 | Zájemci – Kanban | 1440, 390 | pipeline; na telefonu sloupce pod sebou |
| 08 | Zájemci – tabulka | 1440, 390 | |
| 09 | Úkoly | 1440, 390 | nová zaškrtávací pole (viditelná i v tmavém režimu, na telefonu 22 px + dotyková plocha 40 px) |
| 10 | Příležitosti | 1440, 390 | |
| 11 | Platby | 1440, 390 (+ `-b`) | na telefonu řádky jako karty (servis, období, očekáváno, uhrazeno, stav, „Zapsat platbu“ přes celou šířku) |
| 12 | Platby – roční historie | 1440, 390 | matice servis × měsíc (záměrně vodorovně posouvatelná) |
| 13 | Faktury | 1440, 390 (+ `-b`) | na telefonu karty faktur |
| 14 | Provize | 1440, 390 | |
| 15 | Ekonomika – přehled | 1440, 390 (+ `-b`) | |
| 16 | Ekonomika – náklady | 1440, 390 | |
| 17 | Jobi Live | 1440, 390 | |
| 18 | Využití funkcí | 1440, 390 | |
| 19 | Onboarding | 1440, 390 | |
| 20 | Provoz (ukázkový režim) | 1440, 390 | prázdný stav s vysvětlením – Provoz čte jen ostrá data |
| 21 | Dialog Zapsat přijatou platbu | 1440, 390 | otevřený z K vyřízení; na telefonu jako spodní list |
| 22 | ⌘K s rychlými akcemi | 1440, 390 | „fixit pard“ → servis + Zapsat platbu / Nový úkol / Upravit předplatné |
| 23 | Telefon – list „Další“ | 390, 320 | Analytika, Provoz, Nastavení s přímými odkazy, Hledat, Zpět do Jobi |
| 24 | Dialog Nový úkol | 1440, 390 | otevřený z ⌘K s předvyplněným servisem (`#/obchod/ukoly?novy=1&s=…`) |

Obrazovky Zdraví zákazníků, Porovnání, Feedback, Oznámení, Měsíční report, celý Provoz
a Nastavení jsou v ukázkovém režimu vypnuté (počítají ze serverových agregací); jejich
vzhled byl kontrolovaný jen přes sdílené komponenty a CSS – viz `docs/OWNER_2_VZHLED.md`.
