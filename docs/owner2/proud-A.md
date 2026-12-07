# Owner 2.0 – proud A: Customer CRM (zadání body 4–9)

Větev `owner2/proud-a-crm` (z `admin/kostra` @ 64da804, sloučeno `admin/kostra` @ 5fa8f54 s proudem B).
Kód `src/admin/crm/`, migrace `20261221100000`–`20261221120000`. Vše jen pro majitele aplikace (root).

## Co je hotové

| Bod | Co | Kde |
|---|---|---|
| 4 CRM zákazníka | obchodní vztah (nový, onboarding, aktivní, rozvoj, riziko, pozastavený, ukončený), zdroj + upřesnění, první kontakt, začátek spolupráce, poslední a další kontakt („Kontakt proběhl dnes“, +7/+30/+90 dní), štítky, individuální podmínky, důvod ukončení (povinný u ukončené spolupráce), kontaktní osoby | slot `stav` v profilu servisu (`PanelCrmServisu`, `Kontakty`) |
| 5 Zájemci a pipeline | Kanban (přetažení mezi fázemi) i tabulka s řazením, 8 fází přesně podle zadání, kontakt, zdroj, poznámka, další krok, termín, očekávaná hodnota; souhrn (otevření zájemci, očekávaná hodnota – odhad mimo MRR, po termínu); kontrola duplicit (IČO = tvrdý blok, stejný/podobný název = upozornění a vědomé potvrzení); propojení se servisem jen výslovnou akcí s výběrem servisu (návrhy podle názvu, nic se neslučuje samo), odpojení s důvodem, archivace. Změna fáze nemění tarif, nároky, platby ani oprávnění (ověřeno SQL testem otiskem tabulek). | Obchod › Zájemci (`Zajemci.tsx`, boční panel `DetailZajemce`) |
| 6 Poznámky a úkoly | poznámky 6 typů (poznámka, telefonát, schůzka, požadavek, technický problém, nabídka), autor a čas, připnutí, úprava, archivace (ne mazání); úkoly s termínem, prioritou, stavem a vazbou na servis / zájemce (vazba na příležitost je v DB); globální přehled Po splatnosti / Dnes / Nadcházející / Dokončené (90 dní); úkoly po termínu a na dnešek + naplánované kontakty zákazníků jsou v **K vyřízení** (skupina „Interní úkoly a kontakty“). Nic se nikomu neposílá. | sloty `poznamky`, `ukoly`; Obchod › Úkoly |
| 7 Příležitosti | ruční příležitosti (typ, očekávané navýšení MRR – nikdy se nepočítá do MRR, stav, termín, důvod prohry/odložení); objektivní signály jen z existujících dat: limit členů (nárok `members.quota`), limit poboček (`branches.quota` + počet poboček), spotřeba SMS (jen pokud je zdroj), růst zakázek (30 d vs. předchozích 30 d; 3×30 d, pokud je k dispozici), nedokončené funkce (vstup připraven, zdroj z analytiky zatím nepředáván), požadavky zákazníka (poznámky typu požadavek za 90 dní). Signál z něj založené otevřené příležitosti se znovu nenabízí. | slot `prilezitosti`; Obchod › Příležitosti |
| 8 Časová osa + Owner Audit Trail | jedna chronologická osa z existujících zdrojů: platby, opravy plateb (`platby_audit`), faktury a jejich úhrady, audit fakturace, historie cen (`platby_ceny`), nároky, členové a pozvánky, přímé náklady, Owner Audit Trail, poznámky, úkoly, příležitosti, chyby (24 h). Nic se nekopíruje; nedostupný zdroj se vyjmenuje. Filtr podle druhu, seskupení po dnech. `owner_audit`: kdo, kdy, servis/zájemce, entita, akce, před/po bez tajemství, důvod; zápis jen přes security definer funkce, root čte, nikdo needituje ani nemaže (RLS + triggery i pro vlastníka tabulky). Vrácení jen bezpečných změn CRM profilu a zájemce, jen dokud se pole nezměnila. | slot `historie`; Obchod › Audit změn |
| 9 Uložené pohledy, ⌘K, oblíbené | uložené pohledy (filtry, řazení, hledání; u Servisů i skryté sloupce) pro Servisy a Zájemce; ⌘K hledá zájemce, otevřené úkoly, faktury podle čísla (od 3 číslic), oblíbené servisy (bez dotazu), akce (Nový zájemce, Nový úkol, Zájemci po termínu, Audit změn) a všechny obrazovky včetně Obchodu; oblíbené servisy (hvězdička proudu B) v postranním panelu – nejvýš 5, na telefonu skryté. | `UlozenePohledy.tsx`, `paleta.ts`, `Oblibene.tsx` |

Ukázkový režim (`?demo=60`): malá smyšlená data CRM v paměti prohlížeče, zápisy nic neposílají.
Když migrace na serveru chybí, obrazovky to řeknou („CRM na tomto serveru ještě není…“) a nic nezapisují.

## Migrace

| Migrace | Účel | Tabulky / funkce | Oprávnění | Rollback |
|---|---|---|---|---|
| `20261221100000_owner_audit` | Owner Audit Trail | `owner_audit` (bez FK na servis – přežije smazání), `owner_audit_zapis(…11 parametrů)` (jen pro definer funkce), `_owner_audit_bez_tajemstvi`, trigger proti UPDATE/DELETE/TRUNCATE | RLS select `je_root_owner()`; anon/authenticated bez zápisu; interní funkce bez execute pro klienty | v hlavičce (`drop function …; drop table owner_audit` – před tím export) |
| `20261221110000_owner_crm` | CRM | `crm_zakaznici` (PK service_id, cascade), `crm_zajemci`, `crm_kontakty`, `crm_poznamky`, `crm_ukoly`, `crm_prilezitosti`; RPC `crm_zakaznik_uloz`, `crm_zajemce_uloz`, `crm_zajemce_duplicity`, `crm_zajemce_archivuj`, `crm_zajemce_propojit`, `crm_zajemce_odpojit`, `crm_kontakt_uloz`, `crm_kontakt_archivuj`, `crm_poznamka_uloz`, `crm_poznamka_archivuj`, `crm_ukol_uloz`, `crm_prilezitost_uloz`, `owner_audit_vrat` | RLS select jen root, žádné grants pro zápis; RPC security definer s kontrolou `je_root_owner()`, idempotentní `p_klic`, optimistická `verze`, audit každé změny (osobní údaje kontaktů a texty poznámek do auditu nejdou) | v hlavičce (drop funkcí a tabulek) |
| `20261221120000_owner_audit_spravy` | audit správních akcí profilu servisu (proud B) | `owner_audit_zapis(p_service_id uuid, p_typ text, p_pred jsonb, p_po jsonb, p_duvod text default null, p_klic text default null) returns bigint`; `_owner_audit_bez_tajemstvi` nově rekurzivně | execute jen authenticated, uvnitř `je_root_owner()` (jinak 42501); typ `<oblast>.<akce>`, oblast jen `narok│predplatne│tym│integrace│servis`; max 20 kB; záznamy nevratné | `drop function public.owner_audit_zapis(uuid, text, jsonb, jsonb, text, text);` |

Závislosti: `je_root_owner()`, `services`, `delete_service_for_root()` (smazání servisu smaže jeho CRM, audit zůstane, zájemce ztratí vazbu).
Výjimky brány zápisu (`supabase/tests/brana_zapisu_vyjimky.txt`): `owner_audit` a `crm_*` – zapisuje jen root přes RPC, servisy k nim nemají přístup.

**Pro integraci `zapisAudit` (proud B):** volat
`supabase.rpc("owner_audit_zapis", { p_service_id, p_typ, p_pred, p_po, p_duvod })` – fire-and-forget,
chybu jen zalogovat. `p_typ` např. `narok.grant`, `tym.role`, `servis.smazani`. Uloží se jako
`entita = oblast`, `akce = akce`; časová osa a Audit změn je ukazují jako „Správa“.

## Testy (stav při odevzdání)

- `npx vitest run`: 190 souborů (1 přeskočený), **2738 testů prošlo**, 6 přeskočených; z toho `crm/crm.test.ts` 22 testů (fáze, úkoly a K vyřízení, duplicity a normalizace názvu shodná s `_crm_norm`, pipeline, signály příležitostí, časová osa, popis auditu, uložené pohledy).
- `npx tsc --noEmit -p .`: 0 chyb. `npm run lint`: 0 chyb (837 varování v celém repu, v souborech proudu A žádné). `npm run build:admin`: OK.
- SQL: `supabase/tests/owner_crm.sql` (75 kontrol) a `owner_crm_audit.sql` (15 kontrol) – root projde; vlastník servisu, člen a anon odmítnuti; přímý zápis do tabulek i auditu odmítnut; tarif, nároky, členství a platby beze změny; append-only audit; idempotence; duplicity; smazání servisu.
- `PGPORT_TEST=55441 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh`: **exit=0**, všechny SQL testy včetně `owner_crm.sql`, `owner_crm_audit.sql`, `owner_servis_profil.sql` OK.
- Dotazy `data.ts` (CRM tabulky, platby, opravy plateb, faktury, audit fakturace, historie cen, nároky, členství, pozvánky, náklady, owner_audit, hledání faktur, RPC duplicit) ověřeny proti sdílené lokální DB s rootovým JWT – všechny bez chyby.
- Ručně v prohlížeči (port 1451, `?demo=60`), 1440 px a 375 px: Zájemci (Kanban, tabulka, boční panel, nová poznámka, nový zájemce jako spodní panel), profil servisu se všemi CRM sloty, CRM akce v hlavičce, Úkoly, Příležitosti, Audit změn, K vyřízení, ⌘K.

## API komponent (vložení do profilu servisu)

Registrace jedním importem: `import "./crm/sloty";` (v `AdminApp.tsx`). Sloty proudu B (`servis/crmSloty.ts`, props `{ serviceId, nazev, ted, obnov }`):

| Slot | Komponenta (`crm/SlotyCrm.tsx`) | Obsah |
|---|---|---|
| `akce` | `CrmAkce` | menu „CRM“: Nový úkol, Nová příležitost, Kontakt proběhl dnes |
| `stav` | `CrmStavSlot` | `PanelCrmServisu` + `Kontakty` |
| `poznamky` | `CrmPoznamkySlot` | `Poznamky` (i poznámky propojeného zájemce) |
| `ukoly` | `CrmUkolySlot` | `UkolyCile` |
| `prilezitosti` | `CrmPrilezitostiSlot` | `PrilezitostiServisu` (signály z dat Owneru) |
| `historie` | `CrmHistorieSlot` | `CasovaOsa` |

Data Owneru (seznam servisů, nároky, pobočky, chyby) dostávají sloty z `usePropojeniCrm(data, souhrny)` v `AdminApp` (zároveň vrací úkoly pro K vyřízení).
Samostatně použitelné: `<PanelCrmServisu serviceId zalozen? />`, `<Kontakty cil={{ serviceId | zajemceId }} />`, `<PoznamkyUkoly serviceId? zajemceId? kompaktni? />`, `<PrilezitostiServisu serviceId souhrn? data? sms? />`, `<CasovaOsa serviceId zajemceId? chyby? nazevModulu? />`, `<UlozenePohledy oblast cesta sloupce? />`, `<ObchodObrazovka cesta souhrny data />`.

## Změněné sdílené soubory (jen aditivně)

- `smerovani.ts` – sekce `obchod` s částmi zajemci, ukoly, prilezitosti, audit.
- `prehled.ts` – skupina K vyřízení `crm` a druh úkolu „Úkol“.
- `AdminApp.tsx` – ikona a navigace Obchod, směrování, `usePropojeniCrm`, `import "./crm/sloty"`, oblíbené v postranním panelu.
- `Paleta.tsx` – položky CRM z `crm/paleta.ts`, delší placeholder.
- `obrazovky/Servisy.tsx` – `<UlozenePohledy oblast="servisy" …>` vedle volby sloupců.
- `obrazovky/DetailServisu.tsx` – beze změny proti proudu B (CRM jde přes sloty).

## Rozhodnutí

- **Uložené pohledy a oblíbené v localStorage**, ne v DB: Owner má jediného uživatele, jde o osobní nastavení obrazovky, ne obchodní data; jednodušší a bez další DB plochy. Pohledy jsou per prohlížeč (`jobi_owner_pohledy_v1_<oblast>`). Oblíbené jsou proudu B (`jobi-owner-oblibene`).
- Vlastní záložka „CRM a historie“ zrušena po sloučení s proudem B – CRM je přímo v profilu přes sloty.
- Duplicity: IČO tvrdě (unikátní index aktivních zájemců), název přes normalizaci (diakritika, interpunkce, právní formy) jen jako upozornění s vědomým potvrzením. Nic se nikdy neslučuje.
- Prahové hodnoty signálů: členové ≥ 80 % limitu (u limitu < 3 jen při překročení), pobočky = limit (aspoň 2) nebo překročení, SMS ≥ 80 %, růst ≥ 30 % (aspoň 10 zakázek a předtím 5) – aby startovní tarify nesvítily trvale.
- Vrácení změn jen u CRM profilu a zájemce (čistě evidenční pole); správní akce proudu B vratné nejsou – obešlo by to edge funkce.
- Osobní údaje kontaktů a texty poznámek se do auditu neukládají (jen názvy polí / „text upraven“).

## Co chybí a proč

- **Signál „vhodná integrace“** – žádný datový zdroj (nevíme, co servis používá mimo Jobi); nevytváří se.
- **Signál „aktivovaný nedokončený modul“** – model ho umí (`nedokonceneFunkce`), ale slot nemá přístup k analytice funkcí servisu; doplní se předáním z `useAnalytikaServisu` (proud analytiky / integrace).
- **SMS signál ve slotu** – sloty nedostávají spotřebu SMS (`useDetailServisu`); signál funguje, jakmile se `sms` předá (`PrilezitostiServisu sms=…`). Na přehledu příležitostí se SMS nepočítá (spotřeba je jen v detailu).
- **Chyby v časové ose** jen za 24 h – Owner víc nenačítá.
- **Přetahování v Kanbanu na dotykových zařízeních** – na telefonu se fáze mění výběrem v bočním panelu (Kanban je pod sebou).
- **Uložené pohledy mezi zařízeními** se nesynchronizují (záměrně localStorage).
- Spodní navigace na 375 px má teď 7 položek (přibyl Obchod) – čitelné, ale těsné; k posouzení při integraci.

## Provozní poznámky

- Migrace `20261221100000`, `20261221110000`, `20261221120000` jsou puštěné ve sdílené lokální DB (psql -f). Testy běží v transakci s ROLLBACK, nic po sobě nenechávají.
- Na portu 55441 visel osiřelý testovací cluster z 15:38 (`jobi-migrace-kDrk9P`, rodič PID 1, bez klientů) – zastaven `pg_ctl stop -m fast`, datový adresář ponechán.
