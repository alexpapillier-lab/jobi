# Přihlášení přes Apple – nastavení

Tlačítko „Přihlásit se přes Apple“ je v kódu hotové (`src/components/PrihlaseniApple.tsx`).
Ukáže se samo, jakmile je v Supabase Auth zapnutý provider **Apple**. Do té doby se
přihlašovací obrazovka nemění.

Nastavení dělá majitel ve dvou administracích: Apple Developer a Supabase. Hodnoty klíčů
(soubor `.p8`, vygenerovaný secret) **nikam nepište** – ani do repa, chatu, issue nebo
dokumentu. Vkládají se jen do formuláře v Supabase.

Potřebujete:

- placený účet Apple Developer Program (Account Holder nebo Admin),
- přístup do Supabase dashboardu projektu Jobi,
- adresu callbacku ze Supabase: **Authentication → Sign In / Providers → Apple**. Pole
  „Callback URL (for OAuth)“ má tvar `https://<projekt>.supabase.co/auth/v1/callback`.

---

## 1. Apple Developer: App ID

Pokud už Jobi App ID má (iOS aplikace), použijte ho a jděte na krok 2.

1. developer.apple.com → **Certificates, Identifiers & Profiles → Identifiers → +**.
2. Typ **App IDs** → **App**.
3. Description `Jobi`, Bundle ID explicitní (např. `com.appjobi.jobi`).
4. V seznamu Capabilities zaškrtněte **Sign In with Apple** → Continue → Register.

## 2. Apple Developer: Services ID (to je „client ID“ pro web)

1. **Identifiers → +** → **Services IDs** → Continue.
2. Description `Jobi web`, Identifier např. `com.appjobi.web`. Ten identifier je
   později **Client ID** v Supabase.
3. Register. Pak Services ID otevřete, zaškrtněte **Sign In with Apple** → **Configure**:
   - Primary App ID: App ID z kroku 1,
   - **Domains and Subdomains**: doména Supabase projektu (`<projekt>.supabase.co`,
     bez `https://`),
   - **Return URLs**: celá Callback URL ze Supabase
     (`https://<projekt>.supabase.co/auth/v1/callback`).
4. Next → Done → Continue → **Save**.

## 3. Apple Developer: klíč pro Sign in with Apple

1. **Keys → +**. Key Name `Jobi Sign in with Apple`.
2. Zaškrtněte **Sign In with Apple** → Configure → Primary App ID z kroku 1 → Save.
3. Continue → Register → **Download**. Soubor `AuthKey_XXXXXXXXXX.p8` jde stáhnout
   **jen jednou**. Uložte ho do správce hesel, ne do repa ani do sdílené složky.
4. Poznamenejte si **Key ID** (10 znaků) a **Team ID** (vpravo nahoře u jména účtu).

## 4. Supabase: secret a zapnutí provideru

Apple nechce pevné heslo. Chce JWT podepsaný klíčem `.p8` (tzv. client secret), který
platí **nejvýš 6 měsíců**.

1. Supabase dashboard → **Authentication → Sign In / Providers → Apple** → zapnout.
2. **Client IDs**: Services ID z kroku 2 (např. `com.appjobi.web`). Má-li se přes Apple
   přihlašovat i nativní iOS aplikace, přidejte za čárku i její Bundle ID.
3. **Secret Key (for OAuth)**: vygenerujte ho nástrojem z dokumentace Supabase (stránka
   „Login with Apple“, část o client secretu pro webový OAuth). Zadáte Team ID, Key ID,
   Services ID a obsah `.p8`. Nástroj běží jen ve vašem prohlížeči. Výsledek vložte do
   pole a uložte. Jiným nástrojům, které chtějí `.p8` nahrát na server, klíč nedávejte.
4. Do kalendáře si dejte připomínku **za 5 měsíců**: secret vygenerovat znovu a vložit.
   Po vypršení přihlášení přes Apple přestane fungovat, ostatní přihlášení ne.

## 5. Supabase: adresy návratu

**Authentication → URL Configuration → Redirect URLs**: musí obsahovat adresu webové verze,
kam se po Apple vrací:

- `https://appjobi.com/servis/`
- (volitelně pro testy) `https://appjobi.com/servis/**`

Bez toho Supabase po přihlášení vrátí uživatele na `Site URL` místo do aplikace.

## 6. Propojení s existujícími účty

- **Automaticky podle e-mailu.** Supabase připojí Apple k existujícímu účtu se stejnou
  e-mailovou adresou. Druhý účet nevznikne. Nic se nenastavuje.
- **Skrytý e-mail u Apple** („Hide My Email“): Apple pošle adresu
  `…@privaterelay.appleid.com`, ta se s účtem nespáruje a vznikl by nový prázdný účet.
  Přihlašovací obrazovka proto radí zvolit „Sdílet můj e-mail“. Kdo chce e-mail skrývat,
  přihlásí se heslem a v **Nastavení → Můj účet → Přihlášení a zabezpečení** klikne na
  **Propojit s Apple**. To vyžaduje v Supabase zapnout **Authentication → Sign In /
  Providers → Allow manual linking** („Enable Manual Linking“). Bez toho tlačítko ohlásí,
  že propojení zatím není zapnuté.
- Pozor na souvislost s ověřováním e-mailu: dokud registrace e-mail neověřuje, může si
  kdokoli založit účet na cizí adresu. Kdyby se pak skutečný majitel adresy přihlásil
  přes Apple, Supabase ho připojí k tomu účtu. Zapnutí potvrzování e-mailu při registraci
  tohle riziko odstraní.

## 7. Ověření

1. Otevřete `https://appjobi.com/servis/` v anonymním okně. Pod „Přihlásit se“ je
   černé tlačítko „Přihlásit se přes Apple“.
2. Přihlaste se Apple ID se stejným e-mailem, jaký má váš účet Jobi, a zvolte
   „Sdílet můj e-mail“. Musíte se dostat do svého servisu, ne na „Založte si servis“.
3. V Supabase **Authentication → Users** u vašeho účtu přibyl provider `apple`
   a uživatelů nepřibylo.

## Vypnutí

Supabase → Apple → vypnout. Tlačítko z přihlašovací obrazovky zmizí po obnovení stránky.
Účty propojené s Apple dál fungují s heslem.
