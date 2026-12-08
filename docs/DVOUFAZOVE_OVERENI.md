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

## Dobrovolná fáze

Kód zatím vyžaduje aplikace: relace bez kódu (úroveň `aal1`) se do aplikace nepustí.
Na serveru (RLS, edge funkce) se úroveň ověření začne kontrolovat až krokem 1 níže.
Lidé si tak MFA zapnou a vyzkouší dřív, než ho server začne vyžadovat.

## Návrh vynucení (nezapnuto)

### Krok 1: kdo MFA zapnul, musí ho na serveru použít

Doporučený postup Supabase je restriktivní politika RLS, která relaci bez kódu pustí jen
k účtům bez ověřeného faktoru:

```sql
create or replace function public.mfa_splneno()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors
        where user_id = auth.uid() and status = 'verified'
      );
$$;

-- pro každou tabulku s daty servisu:
create policy "mfa: kdo MFA zapnul, musí ho použít"
  on public.<tabulka> as restrictive to authenticated
  using (public.mfa_splneno());
```

Edge funkce, které ověřují JWT uživatele, potřebují stejnou kontrolu (`aal` v tokenu,
případně dotaz na `auth.mfa_factors`).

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
