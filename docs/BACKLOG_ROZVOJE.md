# Jobi – backlog dalšího rozvoje

**Stav:** odloženo na dobu po stabilizaci produkce a první propagaci. Tento dokument není schválením implementace ani nasazení.

## P0 – Ověření konkurenčních rozdílů

- [ ] Porovnat skutečný kód a dostupné funkce Jobi s veřejnou nabídkou MyRepair (https://myrepair.app/cs/funkce/ a aktuální ceník).
- [ ] U každé položky zaznamenat: máme / částečně máme / chybí / neověřeno; přínos pro servis, náročnost a provozní náklady. Nevyvíjet duplicity.
- [ ] Ověřit poptávku u prvních zákazníků a následně schválit rozsah a priority.

## P1 – Jobi Web Pro (kompletní web servisu)

- [ ] Hostovaný web s profesionálními responzivními šablonami pro různé servisní obory.
- [ ] Nastavení loga, barev, fotografií, textů a zapínání sekcí; bez komplexního drag-and-drop editoru.
- [ ] Automatické přebírání veřejného ceníku, služeb, poboček, otevírací doby a kontaktů z Jobi.
- [ ] Rezervace, formulář pro zaslání zařízení a odkaz na bezpečné sledování opravy; využít existující Jobi Web.
- [ ] Náhled před publikováním, subdoména, vlastní doména, HTTPS, SEO metadata, sitemap a stránky služeb.
- [ ] Recenze, statistiky návštěvnosti a konverzí s ohledem na soukromí.
- [ ] Izolace servisů, ochrana veřejných formulářů, pouze výslovně publikovaná data, správa domén a deaktivace po skončení předplatného.
- [ ] Pilotní web iSwap Repair Point bez nahrazení stávajících stránek.
- [ ] Prověřit hosting, náklady, tarifní oprávnění a cenu doplňku; současný Jobi Web zachovat.

## P2 – Jobi Team

- [ ] Plánování směn, docházka přes PIN, přestávky, absence a dovolené.
- [ ] Výkazy hodin a podklady pro výplaty; propojení se stávající evidencí práce, provizemi a ziskovostí.
- [ ] Export/synchronizace směn do kalendáře, role a oprávnění, historie oprav docházky.

## P3 – Jobi Marketing

- [ ] Segmentace zákazníků, newslettery, šablony kampaní, slevové kódy a doporučení souvisejících služeb.
- [ ] Servisní připomínky propojit s již plánovanou etapou E5, nevytvářet druhý systém.
- [ ] Souhlasy pro jednotlivé kanály a účely, odhlášení, limity, náklady a evidence doručení.
- [ ] Měření zdrojů zakázek, konverzí a ziskovosti kampaní; volitelné integrace Google Ads a Meta se správou souhlasů.

## P4 – Jobi AI

- [ ] Vytěžování dodavatelských faktur a návrh naskladnění s ruční kontrolou.
- [ ] Import a kategorizace ceníků; generování popisů služeb.
- [ ] Návrhy diagnostických a pojistných protokolů z poznámek a fotodokumentace.
- [ ] Pomocná analýza viditelného poškození z fotografií, nikoliv automatické potvrzení závady.
- [ ] Ověřit cenu, ochranu dat, limity a přesnost; žádné automatické účetní zápisy ani neověřené závěry bez potvrzení člověkem.

## P5 – Jobi Loyalty

- [ ] Zákaznické věrnostní karty, body, odměny a poukazy; případný cashback až po ověření účetních dopadů.
- [ ] Apple Wallet a Google Wallet, aktualizace karet a bezpečná identifikace zákazníka.

## P6 – Jobi Display a další provozní funkce

- [ ] Zákaznická obrazovka na tabletu nebo druhém monitoru: položky, cena, QR platba, podpis a potvrzení převzetí; využít existující pokladnu a portál.
- [ ] Prověřit tisk identifikačních štítků a případné chybějící možnosti.
- [ ] Rezervace podle kapacity techniků, délky opravy a dostupnosti dílů.
- [ ] B2B portál: individuální ceníky, přehled zakázek, reklamací a faktur, souhrnná fakturace.
- [ ] Prověřit kontrolu insolvence B2B, analytické heatmapy a další funkce z konkurenčního auditu.

## P7 – Integrace

- [ ] Ověřit zájem o Shoptet, Zásilkovnu a Retino; posoudit proti existujícímu API, DPD a vlastní evidenci reklamací.
- [ ] Bankovní API až po připravení vhodného účtu a samostatném schválení.
- [ ] Prověřit případné legislativní požadavky na EET podle aktuálních oficiálních podkladů, nikoliv podle marketingu konkurence.

## Zatím odložit

- [ ] Marketplace, plnohodnotný e-shop, komplexní editor webů, zákaznický self-hosting a plný offline režim se synchronizací databáze; řešit až při doložené poptávce.

## Pravidla realizace

- Nejprve dokončit aktuální stabilizaci, onboarding a finální zákaznický test. Backlog nezdržuje první propagaci.
- Priority a názvy modulů jsou pracovní návrhy; funkce konkurence i mezery Jobi je nutné ověřit, nikoliv předpokládat.
- Samostatné PR, vlastní worktree, testy izolace servisů, tarifních oprávnění a aktualizace nápovědy; produkční nasazení koordinuje hlavní session, chráněné deploymenty schvaluje osobně majitel.
