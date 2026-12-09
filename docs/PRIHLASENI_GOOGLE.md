# Přihlášení přes Google – nastavení

Tlačítko „Pokračovat přes Google“ je v kódu hotové (`src/components/PrihlaseniGoogle.tsx`,
tok v `src/lib/prihlaseniOAuth.ts`). Ukáže se samo na webu (`/servis/`), v servisadminu
i v aplikaci, jakmile je v Supabase Auth zapnutý provider **Google**. Do té doby se
přihlašovací obrazovka nemění.

Nastavení dělá majitel ve dvou administracích: Google Cloud Console a Supabase.
**Client secret nikam nepište** – ani do repa, chatu, issue nebo dokumentu. Vkládá se
jen do formuláře v Supabase.

Callback URL Supabase najdete v **Authentication → Sign In / Providers → Google**
(„Callback URL (for OAuth)“). Má tvar `https://<projekt>.supabase.co/auth/v1/callback`.

---

## 1. Google Cloud Console: projekt a obrazovka souhlasu

1. console.cloud.google.com → nahoře výběr projektu → **New project** (např. `Jobi`).
2. **Google Auth Platform → Branding** (dřív „OAuth consent screen“) → Get started:
   - App name `jobi`, User support email: váš e-mail,
   - Audience: **External**,
   - Contact information: váš e-mail → Create.
3. **Branding**: App domain – Application home page `https://appjobi.com`,
   Privacy policy `https://appjobi.com/ochrana-osobnich-udaju.html`,
   Terms of service `https://appjobi.com/obchodni-podminky.html`.
   Authorized domains: `appjobi.com`. Logo je volitelné (s logem chce Google ověření značky).
4. **Data Access → Add or remove scopes**: `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile`. Nic dalšího – jiné rozsahy vyžadují ověření u Google.
5. **Audience → Publish app** (stav „In production“). V režimu „Testing“ se přihlásí jen
   ručně přidaní testovací uživatelé. Se třemi základními rozsahy Google ověření nevyžaduje.

## 2. Google Cloud Console: OAuth client

1. **Google Auth Platform → Clients → Create client**.
2. Application type **Web application**, Name např. `Jobi (Supabase)`.
3. **Authorized JavaScript origins**: `https://appjobi.com`.
4. **Authorized redirect URIs**: Callback URL ze Supabase
   (`https://<projekt>.supabase.co/auth/v1/callback`). Nic jiného – aplikace i web se
   vracejí přes Supabase, ne přímo od Google.
5. Create. Zobrazí se **Client ID** a **Client secret**. Nechte okno otevřené a hodnoty
   vložte rovnou do Supabase (krok 3). Secret jde později zobrazit nebo vytvořit nový
   v detailu klienta.

## 3. Supabase: zapnutí provideru

1. **Authentication → Sign In / Providers → Google** → zapnout.
2. **Client IDs**: Client ID z kroku 2.
3. **Client Secret (for OAuth)**: Client secret z kroku 2. Uložit.
4. **Skip nonce check** nechte vypnuté.

## 4. Supabase: adresy návratu

**Authentication → URL Configuration → Redirect URLs** – musí obsahovat:

- `https://appjobi.com/servis/` (web, už tam je kvůli Apple),
- `https://appjobi.com/servisadmin/` (servisadmin),
- `jobi://prihlaseni` (aplikace pro Mac a Windows).

Bez nich Supabase po přihlášení vrátí uživatele na `Site URL` místo do aplikace.

## 5. Propojení s existujícími účty

- **Automaticky podle e-mailu.** Supabase připojí Google k existujícímu účtu se stejnou
  e-mailovou adresou (Google posílá ověřený e-mail). Druhý účet nevznikne. Nic se nenastavuje.
- **Jiný e-mail u Google**: člověk se přihlásí heslem a v **Nastavení → Můj účet →
  Přihlášení a zabezpečení** klikne na **Propojit s Google**. To vyžaduje
  **Authentication → Sign In / Providers → Allow manual linking**. Bez toho tlačítko ohlásí,
  že propojení zatím není zapnuté.
- **Ověřování e-mailu při registraci musí zůstat zapnuté** (Authentication → Sign In /
  Providers → Email → Confirm email). Jinak si kdokoli může založit účet na cizí adresu
  a skutečný majitel by se k němu přes Google připojil. Supabase při propojení odebere
  neověřené identity účtu, ale zapnuté potvrzování je hlavní ochrana.

## 6. Aplikace pro Mac a Windows

Aplikace otevře přihlášení Google v systémovém prohlížeči a vrátí se odkazem
`jobi://prihlaseni`. Schéma `jobi://` registruje až nová verze aplikace
(`tauri-plugin-deep-link`), takže v aplikaci Google funguje od prvního vydání po tomhle PR.
Na macOS se schéma zaregistruje při prvním spuštění nainstalované aplikace, na Windows
ho zapíše instalátor.

## 7. Ověření

1. Anonymní okno → `https://appjobi.com/servis/`. Pod „Přihlásit se“ je bílé tlačítko
   „Pokračovat přes Google“.
2. Přihlaste se účtem Google se stejným e-mailem, jaký má váš účet jobi. Musíte se dostat
   do svého servisu, ne na „Založte si servis“.
3. Máte zapnuté dvoufázové ověření? Po návratu od Google musí přijít výzva ke kódu.
4. Supabase **Authentication → Users**: u vašeho účtu přibyl provider `google`
   a uživatelů nepřibylo.
5. V aplikaci (nová verze): tlačítko otevře prohlížeč, po přihlášení se prohlížeč zeptá na
   otevření aplikace jobi a aplikace je přihlášená.

## Vypnutí

Supabase → Google → vypnout. Tlačítko zmizí po obnovení stránky. Účty propojené s Google
dál fungují s heslem. Kdo se zaregistroval jen přes Google, nastaví si heslo přes
„Zapomněl jsem heslo“.
