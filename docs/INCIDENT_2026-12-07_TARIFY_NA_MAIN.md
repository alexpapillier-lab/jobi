# Incident 7. 12. 2026: rozpracované tarify na `main` (commit 2ddc295)

## Shrnutí

Rozpracovaná, neschválená větev `tarify/doplnky` (5 commitů `ccb2400`…`2ddc295`:
ceník s doplňky, nároky doplňků, předplatné) se omylem dostala na `main`.
Cloudflare Pages ji nasadil na web. Build `2ddc295` byl v provozu **od 10:36:27 do
10:37:37 UTC (asi 70 s)**, pak se `main` vrátil na `d2f494a` a web se nasadil znovu.

## Příčina

Několik sessions sdílelo jeden pracovní adresář `~/jobi-tarify`. Zatímco provozní
session čekala na E2E, jiná session v tomtéž adresáři přepnula větev na
`tarify/doplnky`. Provozní session pak poslala `git push origin HEAD:main` – `HEAD`
už byl cizí rozpracovaná větev, ne její práce.

## Časová osa (UTC)

| Čas | Událost |
|---|---|
| ~10:35 | `git push origin HEAD:main` z `~/jobi-tarify` → `main` = `2ddc295` |
| 10:36:27 | Cloudflare Pages nasadil build `2ddc295` |
| ~10:37 | Force push s podmínkou (`--force-with-lease` na `2ddc295`) vrátil `main` na `d2f494a` |
| 10:37:37 | Web zpět na `d2f494a` |
| později | Provozní práce rebasovaná na `d2f494a`, na `main` jako `f7b171e` |

## Co se (ne)nasadilo

- **Web (Cloudflare Pages):** ano, asi 70 s.
- **Migrace databáze:** ne – push je nespouští (migrace tarifů `20261210100000` v produkci není).
- **Edge funkce:** ne – workflow `nasazeni-funkci.yml` běží jen ručně.
- **CI / E2E pro `2ddc295`:** zrušené.
- Větev `tarify/doplnky` zůstala netknutá.

## Ověření dat (čtení produkce, jen SELECT, okno 10:30–10:50 UTC)

| Kontrola | Výsledek |
|---|---|
| Žádosti o předplatné (`platby_nastaveni.zadost_at`) | 0 (žádost nebyla nikdy) |
| Změny předplatného (`platby_nastaveni.updated_at`) | 0 |
| Fakturace Jobi (`jobi_fakturace`), faktury Jobi (`jobi_faktury`) | 0 |
| Nahlášené platby (`platby_nahlaseni`), platby (`platby`) | 0 |
| Nároky (`service_entitlements`), `service_billing` | 0 |
| Ostatní změny v okně | běžný provoz: 31 zakázek E2E servisu (běh E2E), 2 zakázky iSwap Repair Point Praha, faktury jen E2E servisu |

Závěr: během nasazení nevznikly žádné žádosti o předplatné podle rozpracovaného
ceníku ani jiné nechtěné změny dat. Rozpracovaný ceník mohl nanejvýš vidět
návštěvník webu v 70s okně; databáze ani serverové funkce se nezměnily, takže
nic z něj nešlo objednat ani uložit.

## Opatření

- Pravidla paralelního vývoje v [CLAUDE.md](../CLAUDE.md): vlastní worktree a větev
  pro každou session, žádné `HEAD:main`, kontrola rozsahu před pushem, jedna session
  koordinuje nasazení, žádný force push do `main` bez schválení.
- Ochrana `main` (níže) – **zatím není zapnutá**, čeká na schválení majitele.

## Ochrana main (návrh, nic nenastaveno)

Stav 7. 12. 2026: `main` v `alexpapillier-lab/jobi` nemá branch protection ani ruleset.

Navržený ruleset pro `main` (GitHub → Settings → Rules → Rulesets):

1. **Require a pull request before merging** – přímý push do `main` neprojde
   (ani `git push origin HEAD:main`). Schválení recenzí 0 (jediný vývojář), ale PR povinný.
2. **Require status checks to pass**, větev musí být aktuální vůči `main`:
   - `Typecheck, lint a testy` (ci.yml)
   - `RLS – anonymní přístup` (ci.yml)
   - volitelně `Hlavní cesty v prohlížeči` (e2e.yml) – pomalé, zvážit.
3. **Block force pushes** a **Restrict deletions**.
4. **Bypass:** jen majitel repozitáře, jen pro nouzi (např. vrácení rozbitého `main`);
   každé použití zapsat do incidentního dokumentu.

Dopad: sessions budou nasazovat přes PR (`gh pr create` → CI → merge), Cloudflare
Pages nasadí až po merge. Nasazení edge funkcí a migrací zůstává ruční.
