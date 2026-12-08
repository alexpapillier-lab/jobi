# Jobi admin (Owner 2.0) – krátký návod pro majitele

Adresa: `https://appjobi.com/servisadmin/` (po nasazení). Přihlášení stejným
účtem jako v Jobi; data vidí jen root owner aplikace. Starý Owner (Nastavení →
Majitel aplikace) funguje dál a má odkaz „Otevřít nový admin“.

## Denní práce (5 minut)

1. **Přehled** – úkoly k vyřízení seřazené podle důležitosti: nahlášené platby
   k ověření, platby po splatnosti (tento měsíc), končící zkušební období, chyby,
   SMS. Každý úkol má tlačítko, které otevře přesně to místo.
2. **⌘K** (Ctrl+K) – hledání servisu nebo obrazovky a založení nového servisu.
   Akce nad servisem (zapsat platbu, poznámka, úkol) jsou v jeho profilu nahoře.

## Kde co je

| Chci… | Kam |
|---|---|
| najít servis a vidět vše o něm | Servisy → servis → Profil / Předplatné a moduly / Tým a integrace / Aktivita / Diagnostika |
| zapsat nebo opravit platbu, částečnou platbu | Peníze → Platby (nebo akce v profilu servisu) |
| vystavit fakturu, storno, dobropis | Peníze → Faktury |
| provize: výpočet, vyúčtování, přijaté peníze | Peníze → Provize (záložka „Původní panel“ = stará obrazovka beze změny) |
| ziskovost, náklady, scénář | Peníze → Ekonomika (předběžný manažerský výsledek, **ne účetní ani daňový zisk**) |
| zájemci, pipeline, úkoly, příležitosti | Obchod |
| kdo co změnil | Obchod → Audit změn; v servisu Profil → Historie |
| zdraví zákazníků, využití funkcí, onboarding | Analytika |
| měsíční report (tisk / PDF) | Analytika → Měsíční report |
| chyby, verze, incidenty, SMS čísla, spotřeba | Provoz |
| automat fakturace, moduly hromadně, DPD | Nastavení (původní panely) |

## Co admin sám nikdy neudělá

- Neodešle e-mail ani SMS zákazníkovi bez vašeho kliknutí; oznámení zákazníkům
  zůstávají v konceptu, dokud je výslovně nezveřejníte.
- Nezapne automatickou fakturaci ani upomínky (vypínač je v Nastavení → Fakturace a automat).
- Feature flag nezapne placený modul ani neobejde oprávnění.
- Nepřihlásí se za zákazníka.

## Čísla – jak je číst

- **MRR** = měsíční opakovaný příjem z aktivních placených předplatných
  (roční platba = 1/12 měsíčně). Interní servisy se nepočítají.
- **Peněžní pohled** (co skutečně přišlo) a **manažerský pohled** (komu co
  patří za měsíc) se nikdy nesčítají.
- Když chybí data (nepřepočtená měna, nepotvrzený náklad), obrazovka napíše
  „neúplné“ a proč.

Podrobnosti: [OWNER_2.md](OWNER_2.md), nasazení [OWNER_2_NASAZENI.md](OWNER_2_NASAZENI.md).
