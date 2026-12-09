# Dvoufázové ověření (MFA)

Uživatel si v **Nastavení → Můj účet → Přihlášení a zabezpečení** zapne ověřovací aplikaci
(TOTP: Google Authenticator, Microsoft Authenticator, 1Password, Hesla v iPhonu…). Při
přihlášení pak po hesle (nebo po Apple) zadá šestimístný kód.

Kód: `src/lib/mfa.ts`, `src/auth/AuthProvider.tsx` (relace bez kódu se aplikaci nepředá),
`src/components/OvereniKodem.tsx` (druhý krok přihlášení),
`src/pages/Settings/PrihlaseniZabezpeceniSection.tsx` (zapnutí a vypnutí).

## Cena

TOTP je v Supabase Auth součástí všech tarifů včetně Free („Basic Multi-Factor Auth –
Included“). SMS nebo telefonní hovor jako druhý faktor je placený doplněk **Advanced MFA –
Phone**: 75 USD měsíčně za první projekt a 10 USD měsíčně za každý další. Platí se po
hodinách, nekryje ho Spend Cap a SMS od poskytovatele se platí zvlášť (ceník supabase.com/pricing,
ověřeno 8. 12. 2026). Jobi ho proto nenabízí.

## Nastavení Supabase (majitel)

1. **Authentication → Multi-Factor** (u některých verzí dashboardu **Sign In / Providers →
   Multi-Factor Authentication**):
   - **TOTP (App Authenticator)**: Enabled (zapnutí i ověřování),
   - **Phone**: Disabled (placený doplněk),
   - **Maximum number of factors per user**: 10 nebo méně. Aplikace sama dovolí dvě
     zařízení, hlavní a záložní.
2. Nic dalšího. Uživatelé bez zapnutého MFA se přihlašují beze změny.

Lokální Supabase (E2E) má TOTP zapnuté v `supabase/config.toml`.

## Obnova, když člověk přijde o telefon

1. **Záložní zařízení.** Aplikace nabízí po zapnutí přidat druhé zařízení (druhý telefon,
   tablet, správce hesel). Kód z kteréhokoli z nich při přihlášení projde.
2. **Bez zálohy: podpora.** Člověk napíše na info@appjobi.com **z e-mailu svého účtu**.
   Než se MFA vypne, ověřte, že žádost opravdu posílá on: zpětné volání na známé číslo,
   nebo potvrzení od vlastníka servisu. Pak v Supabase dashboardu:
   - **Authentication → Users** → účet → sekce **Multi-Factor Authenticated (MFA) Factors**
     → smazat faktor; nebo
   - v SQL editoru (jen po ověření totožnosti, s ID účtu z Authentication → Users):

     ```sql
     delete from auth.mfa_factors where user_id = '<id účtu>';
     ```

   Člověk se pak přihlásí jen heslem a v profilu si MFA zapne znovu.
3. Obnova hesla (`Zapomněl jsem heslo`) dvoufázové ověření **nevypíná**. Po novém heslu
   aplikace dál chce kód.

## Vynucení na serveru (krok 1, migrace 20261231230000_mfa_na_serveru.sql)

Zapnutí MFA je dobrovolné. Kdo má ověřený faktor, musí ho použít i na serveru:
s relací `aal1` (jen heslo) nic nepřečte ani nezapíše, s `aal2` (po kódu) ano.
Účty bez faktoru beze změny.

Pravidlo je jedno, `public._mfa_splneno()`. Hlídá se centrálně, ne v každé politice:

| Kanál | Kde |
| --- | --- |
| čtecí politiky a zápisová brána | `servisy_kde_smim_pracovat()` (zdroj ~200 politik i `_smim_pracovat_v` / `_brana_zapisu`) |
| root owner | `je_root_owner()` |
| REST a RPC (PostgREST) | `pgrst.db_pre_request = public._pred_pozadavkem` na roli `authenticator` → 403 |
| Realtime, Storage | restriktivní politika `mfa_vyzadovano` na tabulkách v publikaci `supabase_realtime`, na `storage.objects` a `service_memberships` |
| edge funkce | `_shared/pristup.ts`: `mfaChybi(req, user)` / `mfaChybiPodleId` → 403 `mfa_required` |

Nová tabulka v publikaci `supabase_realtime` potřebuje `select public._mfa_politika('public.<tabulka>');`.
Hlídá to `supabase/tests/mfa_na_serveru.sql`. Nová edge funkce s `getUser()` potřebuje `mfaChybi`,
což hlídá `src/lib/mfaEdge.test.ts`.

Bez JWT (cron), `anon` a `service_role` se pravidlo netýká.

## Návrh dalších kroků (nezapnuto)

### Krok 2: povinné MFA pro majitele aplikace (root owner)

Root owner je skrytým členem všech servisů a přes RPC a edge funkce spravuje všechny tenanty.
Návrh:

- `public.je_root_owner()` vrací `true` jen pro relaci `aal2`
  (`... and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'`),
- edge funkce, které porovnávají volajícího s `ROOT_OWNER_ID`, přidají kontrolu
  `aal === "aal2"` z JWT,
- před nasazením si root owner MFA zapne a nastaví záložní zařízení. Jinak se po nasazení
  k adminu nedostane (obnova jen přes SQL editor v dashboardu).

### Krok 3: povinné MFA pro vlastníky servisů

- Aplikace u vlastníka bez MFA po přihlášení ukáže průvodce zapnutím (místo dnešního
  doporučení v profilu) s přechodným obdobím, např. 30 dní.
- Po přechodném období RPC a politiky pro role `owner`/`admin` vyžadují `aal2`.
- Ostatní členové týmu zůstanou u dobrovolného MFA.

Pořadí: krok 1 hned po ověření dobrovolné fáze, krok 2 po zapnutí MFA u root ownera,
krok 3 po domluvě se servisy. Každý krok je samostatná migrace se schválením majitele.
