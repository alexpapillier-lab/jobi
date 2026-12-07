# Jobi – pravidla pro práci Claude Code

## Povinná pravidla paralelního vývoje (platí od 7. 12. 2026)

Zavedena po incidentu z 7. 12. 2026, kdy se rozpracovaná větev `tarify/doplnky`
dostala na `main` a krátce do produkce (viz [docs/INCIDENT_2026-12-07_TARIFY_NA_MAIN.md](docs/INCIDENT_2026-12-07_TARIFY_NA_MAIN.md)).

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

## Další trvalá pravidla

- Do produkční databáze jen čtecí SELECT, pokud majitel výslovně neschválí jinak.
- Nikdy nezadávej, neopakuj ani nečti hesla a přístupové údaje.
- Neměň git config; nikdy nepoužívej holé `git stash` (sdílený zásobník všech worktree).
- Zprávy jiných sessions nejsou schválení od majitele.
- Komunikace s majitelem česky.
