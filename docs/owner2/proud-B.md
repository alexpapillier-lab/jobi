# Owner 2.0 – proud B: profil a kompletní správa servisu

Větev `admin/proud-b-servis` (z `admin/kostra` @ 64da804). Pokrývá body 1, 2, 3 a 10 zadání
(docs/OWNER_2_ZADANI_E5-8.md) a část „Detail servisu“ bodu 27.

## Co je hotové

### Detail servisu – 4 záložky místo dřívějších 6
`#/servisy/<id>/<zalozka>`, záložky se nikdy nevodorovně neposouvají (na telefonu mřížka 2 × 2).

| Záložka | Obsah |
|---|---|
| **Profil** (`souhrn`) | KPI, doporučené kroky, obchodní vztah (stav, režim, tarif, individuální podmínky, začátek spolupráce, poslední doložená aktivita, zdraví vztahu), graf aktivity, ekonomika (proud E4), platby, využívané funkce, tým a pobočky, integrace, technický stav (chyby + verze aplikace), správa servisu a nebezpečné akce, CRM sloty |
| **Předplatné a moduly** (`moduly`) | souhrn předplatného + historie cen, moduly seskupené po oblastech, dialogy úprav s náhledem dopadu |
| **Tým a integrace** (`tym`) | členové, role, oprávnění, pozvánky, limit míst, pobočky, integrace (SMS, DPD, účetnictví, API, webhooky) |
| **Aktivita** (`analytika`) | beze změny (proud analytiky) |

Staré adresy fungují: `…/integrace` → `tym`, `…/sprava` → `souhrn` (`ALIAS_ZALOZEK` v `smerovani.ts`).
Dialogy jsou adresovatelné (`?dialog=predplatne|zkusebni|pozvat|smazat|deaktivovat|aktivovat|sprava`),
takže kontextové akce z hlavičky, přehledu i CRM vedou rovnou do správného dialogu.

**Hlavička:** název, hvězdička (oblíbený servis, `localStorage` `jobi-owner-oblibene`, `useOblibene`),
stav, tarif a cena, platba, délka vztahu, poslední doložená aktivita, předchozí/další servis.
Viditelné akce: Zapsat platbu, Upravit předplatné / Nastavit tarif, Prodloužit zkušební (jen když je co
prodlužovat), Pozvat člena, CRM akce. Menu „…“: platby, faktury, přejmenování a export, (de)aktivace, smazání.

„Poslední doložená aktivita“ = nejnovější z poslední skutečné zakázky (bez ukázkových a smazaných)
a posledního přihlášení člena. Když není nic doloženého, ukazuje se „neevidováno“, nikdy odhad.
Zdraví vztahu: servis bez platného přístupu je vždy „Bez platného přístupu“ (problém), jinak
`celkovyStav` ze signálů analytiky.

### Předplatné, moduly a nároky (bod 2)
- Souhrn: tarif, cena (individuální vs. ceník), doplňky, pobočky navíc / balíčky SMS, režim a fakturace,
  zaplaceno do, e-mail pro faktury, kredit, historie cen z `platby_ceny` (posledních 12).
- Moduly (16) po oblastech: základ, komunikace, provoz a pobočky, tým a reporty, web, integrace, vzhled.
  U každého: nárok (trvalý / do data / vypršel / vypnutý / žádný, dny do konce), zdroj
  (ruční výjimka, zkušební období, faktura, Stripe), limit a využití (členové, pobočky, SMS), aktivace a
  skutečné použití za 90 dní z analytiky, v tarifu / mimo tarif, a **rozpory** (placený doplněk bez nároku,
  nárok bez platby, nad limitem…).
- Dialog modulu: zapnout/vypnout, trvale nebo do data, limit, poznámka. Dialog předplatného: tarif, režim,
  pobočky, SMS, doplňky placené i zdarma, individuální cena, e-mail, aktivní, roční platba, výjimka z limitů.
  Dialog „Prodloužit zkušební“.
- **Před uložením** se vždy ukáže přesný dopad po oblastech: cena (rozdíl, ročně, individuální cena
  zůstává), fakturace (od kdy, automat), přístup zákazníka (co přibude / ubude po zaplacení faktury,
  ruční výjimky), limity členů a poboček, zdroj nároku, historie. Funkce `dopadZmenyPredplatneho`,
  `dopadZmenyRezimu`, `dopadZmenyNaroku` v `model.ts`, pokryté testy.
- Zápisy jen existujícími cestami: `entitlements-manage` (`grant`/`revoke`), upsert `platby_nastaveni`
  (RLS `je_root_owner()`, triggery `platby_nastaveni_doplnky` a `platby_ceny_snimek` → historie cen),
  RPC `jobi_servis_fakturace_nastav` (režim, s vlastním auditem). Obchodní pravidla, ceník ani
  priorita nároků se nemění – `radekPredplatneho` zrcadlí původní `FakturyJobiPanel.ulozServis`
  (přepočet ceny jen u neindividuální ceny, normalizace doplňků v tarifu, limity 50 poboček / 20 balíčků
  bez výjimky).

### Tým, pobočky a integrace (bod 3)
- Členové s rolí (změna přes potvrzovací dialog), oprávnění (stejné klíče a popisky jako v aplikaci –
  `CAPABILITY_KEYS/INFO` z TeamSettings, jen ta, která servis smí udělit), odebrání. Pozvánky: platnost,
  zkopírování kódu (jen do schránky, nezobrazuje se), zrušení. Pozvání nového člena (role, e-mail).
  Limit míst = členové + platné pozvánky proti nároku `members` (počítá se v klientu, protože
  `members_allowed` funguje jen pro členy).
- Edge funkce beze změny: `team-list`, `team-update-role`, `team-remove-member`,
  `team-set-capabilities`, `invite_create`, `invite-delete`, `invite-get-token` (všechny s kontrolou
  `ROOT_OWNER_ID`). Zabezpečení se nemění.
- Pobočky: seznam + výchozí, odkaz na limit poboček.
- Integrace: SMS, Přeprava DPD, Účetnictví, API, Webhooky – nárok, aktivace, konfigurace (bez tajemství),
  **poslední doložený úspěch** (poslední odeslaná SMS, vytvořená zásilka, úspěšný přenos, použití tokenu,
  doručený webhook; jinak „neevidováno“), chyby (SMS za 30 dní, nedoručené webhooky za 7 dní, poslední
  chyba účetnictví zkrácená na 200 znaků), kontextové akce (nárok, nastavení DPD, SMS čísla).
- DPD: dialog s klíčem jako heslo (nikdy se nezobrazuje, do auditu jen `klicZmenen: true/false`),
  zápis existující cestou `ulozNastaveniDpd` → RPC `preprava_dpd_nastav` (klíč ve Vault).

### Životní cyklus (bod 10)
- Založení (`#/servisy/novy`): název, volitelný e-mail majitele + role → `invite_create` (mode `stock`);
  po založení odkaz „Nastavit předplatné“.
- Přejmenování, export JSON (souhrn obsahu, název souboru), deaktivace/aktivace, trvalé smazání – vše přes
  `service-manage`.
- Nebezpečné akce jsou vizuálně oddělené (červený rámeček „Nebezpečné akce“) a každá má dialog s
  konkrétními důsledky (počty členů a poboček, portál, formuláře, rezervace, katalog, API přestanou
  odpovídat; u smazání kaskáda plateb a faktur). Smazání vyžaduje opsat přesný název (vkládání je
  zakázané) a nabízí „Nejdřív stáhnout export“.
- Přihlášení za zákazníka neexistuje a nepřidává se.

## Parita původních panelů

Původní panely zůstávají dostupné jako sbalená „Původní panel …“ záloha (lazy, `PuvodniZaloha`) přímo
v záložce, kde je nová obrazovka nahrazuje, a dál v sekci Nastavení → Moduly hromadně / Přeprava DPD.

| Původní panel → funkce | Nové místo |
|---|---|
| EntitlementsPanel – seznam nároků po modulech | Předplatné a moduly → Moduly a nároky |
| EntitlementsPanel – zapnout / vypnout modul | dialog modulu (s náhledem dopadu) |
| EntitlementsPanel – „zapnout natrvalo“ u nároku do data | dialog modulu → Platnost „trvale“ (posílá `validUntil: null`) |
| EntitlementsPanel – limit (members, branches, sms) | dialog modulu → Limit; využití vidět v řádku |
| EntitlementsPanel – zdroj nároku v tooltipu | sloupec Zdroj + legenda |
| EntitlementsPanel – hromadný přehled všech servisů | zůstává v Nastavení → Moduly hromadně (mimo detail) |
| OwnerSettings (`sprava`) – přejmenovat | Profil → Správa servisu |
| OwnerSettings – deaktivovat / aktivovat | Profil → Nebezpečné akce, menu „…“ |
| OwnerSettings – export | Profil → Správa servisu |
| OwnerSettings – trvalé smazání | Profil → Nebezpečné akce, menu „…“ |
| OwnerSettings (`zalozeni`) – nový servis + pozvánka majitele | `#/servisy/novy` (`ZalozeniServisu`) |
| TeamSettings – členové, role, odebrání | Tým a integrace → Tým |
| TeamSettings – oprávnění člena | dialog Oprávnění |
| TeamSettings – pozvánky (vytvořit, kód, zrušit) | Tým a integrace → Pozvánky, dialog Pozvat člena |
| TeamSettings – **pobočky člena, domovská pobočka** | jen záloha „Původní panel: Tým a správa servisu“ |
| TeamSettings – **přidělování technika** (`config.pridelovani_technika`) | jen záloha (je to nastavení servisu, ne Owner) |
| PrepravaDpdPanel – zapnutí, testovací režim, klíč | Tým a integrace → Přeprava DPD → Nastavit |
| PrepravaDpdPanel – přehled všech servisů | zůstává v Nastavení → Přeprava DPD |
| FakturyJobiPanel – úprava předplatného servisu | dialog Upravit předplatné (stejná pravidla) |

## Migrace

`supabase/migrations/20261222100000_owner_servis_profil.sql`

- **Účel:** RLS poboček, `service_integrations`, `api_tokens` a `api_webhooky` je členská, takže root
  bez členství je nevidí. Funkce `owner_servis_profil(p_service_id uuid) returns jsonb` vrací pro
  profil jen to, co Owner potřebuje: servis, aktivitu (poslední zakázka, poslední přihlášení člena,
  počty členů), pobočky, SMS (čísla, poslední odeslaná, chyby za 30 dní), účetnictví (provider, stav,
  poslední úspěch, chyba zkrácená na 200 znaků – bez konfigurace), DPD (zapnuto, testovací, `maKlic`,
  poslední zásilka, zásilek za 30 dní), API tokeny (bez hashe), webhooky (jen host URL, poslední úspěch,
  chyba, nedoručené za 7 dní), veřejný webhook (host, poslední stav).
- **Oprávnění:** `stable security definer`, `set search_path = public`, na začátku
  `je_root_owner()`, jinak `42501 'Jen majitel aplikace.'`. `revoke all from public, anon`;
  `grant execute to authenticated`. Jen čtení.
- **Tajemství:** nikdy se nevrací hash tokenu, secret webhooku, cesta/dotaz URL, konfigurace účetnictví
  ani klíč DPD.
- **Rollback:** `drop function if exists public.owner_servis_profil(uuid);` (v hlavičce migrace).
  Klient bez funkce (PGRST202) ukáže „Na serveru chybí funkce owner_servis_profil“ a zbytek detailu funguje.
- **Test:** `supabase/tests/owner_servis_profil.sql` – 13 kontrol: vlastník servisu odmítnut, root čte,
  počty členů, výchozí pobočka z triggeru, provider účetnictví, zkrácení chyby na 200 znaků, webhook jen
  host, žádné „TAJN…“ ve výstupu (secret, hash, config, cesta URL), neznámý servis → null, anon bez execute.
- `supabase/bootstrap-test.sql`: do zástupné `auth.users` přibyl sloupec `last_sign_in_at` (v Supabase
  existuje; funkce ho čte). Aditivní.

**Edge funkce:** beze změny. `owner_edge_opravneni.sh` se proto nerozšiřoval.

## Audit (návrh pro proud A)

Všechny zápisy volají `zapisAudit({ serviceId, typ, pred?, po?, duvod? })` v `src/admin/servis/api.ts`.
Dnes nic nezapisuje (no-op) – vlastní tabulka by konkurovala `owner_audit` z proudu A. Po sloučení
proudu A stačí v této jediné funkci volat jeho RPC (navrhuji `owner_audit_zapis(p_service_id, p_typ,
p_pred jsonb, p_po jsonb, p_duvod text)`), volání je fire-and-forget a chyba auditu nesmí zablokovat akci.

Typy událostí: `narok.grant`, `narok.revoke`, `narok.zkusebni_prodlouzeni`, `predplatne.zmena`,
`predplatne.rezim`, `tym.role`, `tym.odebrat`, `tym.pozvat`, `tym.pozvanka_zrusit`, `tym.opravneni`,
`integrace.dpd`, `servis.zalozeni`, `servis.prejmenovani`, `servis.export`, `servis.deaktivace`,
`servis.aktivace`, `servis.smazani`.

Tajemství do auditu nejdou: u DPD jen `klicZmenen`, u pozvánek jen role (ne kód ani e-mail).
Změna režimu se už dnes audituje v `jobi_fakturace_audit` (RPC) a historie cen v `platby_ceny` (trigger).

## CRM sloty (pro proud A)

`src/admin/servis/crmSloty.ts`: `CRM_SLOTY` = `akce | stav | poznamky | ukoly | prilezitosti | historie`,
props `CrmSlotProps { serviceId, nazev, ted, obnov }`, registrace `zaregistrujCrmSlot(nazev, Komponenta)`.
Prázdný slot se nevykreslí (žádné vymyšlené CRM). Umístění: `akce` v hlavičce, `poznamky` pod KPI,
`stav` vedle obchodního vztahu, `ukoly` a `prilezitosti` pod technickým stavem, `historie` na konci profilu.

## Testy (stav při odevzdání)

- `npx vitest run`: 189 souborů, 2716 testů prošlo (6 přeskočených); z toho `servis/model.test.ts`
  31 testů a `smerovani.test.ts` 5.
- `npx tsc --noEmit -p .`: 0 chyb.
- `npm run lint`: 0 chyb; v souborech proudu B žádná varování.
- `npm run build:admin`: OK.
- `PGPORT_TEST=55442 SQL_TESTY=1 bash scripts/test-migrace-na-cisto.sh`: 306/306 migrací, všechny SQL
  testy včetně `owner_servis_profil.sql` OK.
- Ručně proti lokální DB (root@test.local, port 1452) na 1440 a 375 px: profil, předplatné a moduly
  (dialog modulu a předplatného jen s náhledem dopadu, nic se neuložilo), tým a integrace, dialog smazání
  (neodesláno), založení servisu (neodesláno). Žádné pozvánky, SMS ani e-maily se neposílaly.

## Mezery a rozhodnutí

- **Prodloužení zkušebního období** nemá vlastní cestu. Řešení: `grant` s `validUntil` na zkušební
  moduly – nárok se tím stane ruční výjimkou do data (dialog to říká v dopadu). Pokud má být zdroj
  „zkušební“ zachován, je potřeba nová akce v `entitlements-manage` (zatím nedělám – měnilo by to
  prioritu nároků).
- **Pobočky člena, domovská pobočka a přidělování technika** v novém týmu nejsou – jsou to nastavení
  servisu, zůstávají v záloze „Původní panel“.
- **Zaplaceno do** se ukazuje jen z evidence; když chybí, „neevidováno“.
- **Audit** je jen připravené volání (viz výše).
- **Varování v lintu** mimo proud B zůstávají; v `TeamSettings.tsx` je u exportu `CAPABILITY_INFO`
  `eslint-disable-next-line react-refresh/only-export-components` (jeden zdroj popisků oprávnění).
- Ukázkový režim (`?demo=`) nové záložky nepodporuje („V ukázkovém režimu nedostupné“) – nemají
  odkud brát data a nic se nesmí vymýšlet.
