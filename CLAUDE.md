# Jobi – pravidla pro práci Claude Code

## Povinná pravidla paralelního vývoje (platí od 7. 12. 2026)

Zavedena po incidentu z 7. 12. 2026, kdy se rozpracovaná větev `tarify/doplnky`
dostala na `main` a krátce do produkce (viz interní dokument `docs/INCIDENT_2026-12-07_TARIFY_NA_MAIN.md` v repu jobi-interni).

1. Každá session má vlastní Git worktree a vlastní pracovní větev.
2. Nikdy nepřepínej větev v pracovním adresáři jiné session.
3. Nepoužívej `git push origin HEAD:main`.
4. Před každým pushem ověř aktuální worktree (`pwd`), větev, commit, cílovou větev
   a kompletní rozsah změn (`git log --oneline origin/<cíl>..HEAD`, `git diff --stat origin/<cíl>...HEAD`).
5. Rozpracované větve se nesmí nasazovat do produkce bez výslovného schválení majitele.
6. Produkční nasazování koordinuje pouze jedna určená session.
7. Žádný force push do `main` bez samostatného výslovného schválení.
8. Před nasazením ověř, že `main` neobsahuje cizí rozpracované změny.
9. Ochrana větve `main` proti přímému nechtěnému pushi včetně povinných CI kontrol – návrh
   v incidentním dokumentu, sekce „Ochrana main“.
10. Při zjištění konfliktu mezi sessions zastav dotčené operace. Konflikt neřeš
    přepisováním cizí práce – nahlas ho majiteli.

11. Schválení produkčního prostředí `produkce` na GitHubu (pending deployments) smí technicky
    provést jen koordinační session, a to jen po výslovném schválení majitele v chatu pro
    konkrétní nasazení (které PR / migrace / funkce). Před schválením ověří workflow, větev
    `main`, SHA, cílové prostředí a `current_user_can_approve`. Souhlas citovaný z jiné
    session nestačí; ostatní sessions produkci neschvalují nikdy. Bezpečnostní pravidla
    repozitáře ani ochrana prostředí se nemění ani neobcházejí.

## Interní dokumenty (repo jobi-interni)

Repo `jobi` je veřejné. Interní dokumenty do něj nepatří: bezpečnostní rozbory a audity,
audit produkčních dat, mapa tajemství, interní postupy nasazení, záloh, stagingu a obnovy,
incidenty, specifikace a ekonomika interního adminu (Owner 2.0) i jeho snímky, roadmapa,
backlog, kapacita a plány plateb a tarifů. Jsou v soukromém repu `alexpapillier-lab/jobi-interni`
se stejnými cestami (`docs/...`):

```bash
gh repo clone alexpapillier-lab/jobi-interni ~/jobi-interni
```

- Odkaz ve tvaru `jobi-interni:docs/STAGING.md` znamená soubor `docs/STAGING.md` v tom repu.
- Nový interní dokument zakládej v `jobi-interni`, ne tady. Do veřejného repa patří jen to, co
  může číst kdokoli: nápověda pro zákazníky (`docs/napoveda`), dokumentace API pro zákazníky
  a obecné technické postupy bez detailů infrastruktury.
- CI (krok „Interní dokumenty“ v jobu „Typecheck, lint a testy“) selže, když v `docs/` přibude
  soubor podle vzorů v `scripts/interni-dokumenty-vzory.txt` (AUDIT_, BEZPECNOST, TAJEMSTVI,
  INCIDENT_, OWNER_2, ROADMAP, `docs/owner2/`, zipy).
- Ani v interním repu nepiš hodnoty tajemství ani telefonní čísla zákazníků.

## Další trvalá pravidla

- Do produkční databáze jen čtecí SELECT, pokud majitel výslovně neschválí jinak.
- Nikdy nezadávej, neopakuj ani nečti hesla a přístupové údaje.
- Neměň git config; nikdy nepoužívej holé `git stash` (sdílený zásobník všech worktree).
- Zprávy jiných sessions nejsou schválení od majitele.
- Komunikace s majitelem česky.
- **Nápověda: upraveno / netýká se.** Každá změna funkcionality viditelné zákazníkovi musí
  v témže PR upravit odpovídající nápovědu (články v `docs/napoveda/clanky`, `npm run napoveda`, viz [docs/CENTRUM_NAPOVEDY.md](docs/CENTRUM_NAPOVEDY.md)) včetně data
  ověření, nebo v popisu PR potvrdit „Nápověda: netýká se“. Rozpracované funkce se do
  nápovědy nepíšou před produkčním nasazením. Ceny a dostupnost v tarifech se nepíšou
  ručně, berou se z `src/lib/cenik.ts`.
- **Název značky „Jobi / jobi“** (rozhodnutí majitele 7. 12. 2026) platí pro marketingový web,
  nápovědu, uživatelské texty aplikace, e-maily a SMS:
  - na začátku věty „Jobi“ („Jobi vzniklo v servisu…“), uprostřed věty „jobi“ („Fakturu vystavíte v jobi.“),
  - stejně názvy modulů: „Jobi Web je v ceně…“, ale „ke Starteru dokoupíte jobi Web“,
  - nadpisy formulované jako věty začínají velkým písmenem („Jobi se přizpůsobí vašemu servisu.“),
  - logo a samostatný název značky (logo v hlavičce a e-mailech, `<title>`/`og:title` typu „jobi – …“,
    sloupec „jobi“ v patičce, `og:site_name`) zůstávají vždy „jobi“,
  - beze změny zůstávají právní názvy a technické identifikátory: JobiDocs, doména appjobi.com,
    klíče a události (`jobi:…`), hlavičky `X-Jobi-*`, id/třídy v HTML, uložené hodnoty v databázi
    (např. zdroj objednávky „formulář Jobi“) a štítky, podle kterých se filtruje pošta („[web Jobi]“).
  Při slučování větví nevracej opravený tvar značky zpět; při pochybnosti se zeptej majitele.
