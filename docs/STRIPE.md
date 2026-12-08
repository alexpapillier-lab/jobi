# Spuštění plateb (Stripe)

Všechno v Jobi je připravené. Až založíte účet, projděte tenhle seznam;
kód se měnit nemusí.

> **Postup krok za krokem pro den D je v `jobi-interni:docs/PLATBY_DEN_D.md`** – včetně
> zkoušky v testovacím režimu, návratu zpět a kontrolního skriptu
> `npm run platby:kontrola`. Tenhle soubor je kratší přehled a souvislosti.

## 1. Ve Stripe

Účet ve **zkušebním (test) režimu**, přepnutí naostro až nakonec.

**Produkty a ceny** (Product catalog → Add product). U každé ceny nastavte
`Lookup key` – kód se odkazuje na něj, ne na `price_…` id, takže cenu můžete
kdykoli změnit bez zásahu do aplikace.

| Co | Cena podle ceníku | Lookup key |
|---|---|---|
| Starter měsíčně | 590 Kč / měsíc | `jobi_starter_monthly` |
| Starter ročně | 6 018 Kč / rok | `jobi_starter_yearly` |
| Business měsíčně | 1 490 Kč / měsíc | `jobi_business_monthly` |
| Business ročně | 15 198 Kč / rok | `jobi_business_yearly` |
| Enterprise měsíčně | od 2 490 Kč / měsíc (u větších sítí dohodou) | `jobi_enterprise_monthly` |
| Enterprise ročně | 25 398 Kč / rok | `jobi_enterprise_yearly` |
| SMS k Starteru měsíčně | 249 Kč / měsíc (od 12/2026; Stripe není aktivní, cenu v něm je při spuštění potřeba založit nově) | `jobi_sms_addon_monthly` |
| SMS k Starteru ročně | 2 030 Kč / rok (k rozhodnutí, web ji neuvádí) | `jobi_sms_addon_yearly` |
| Pobočka navíc měsíčně | 490 Kč / měsíc (Business i Enterprise) | `jobi_branch_addon_monthly` |
| Pobočka navíc ročně | 4 998 Kč / rok (k rozhodnutí, web ji neuvádí) | `jobi_branch_addon_yearly` |

Co který tarif zapíná, je v `supabase/functions/_shared/stripe.ts` (`PLANS`):
Starter zakázky a faktury, Business navíc SMS, pobočky a napojení na
účetnictví, Enterprise navíc veřejné API a dvě pobočky v ceně. SMS v ceně: Starter 0 (balíček 100 za příplatek, násobí se množstvím), Business 300, Enterprise 600 zpráv měsíčně – po vyčerpání se neodesílá, nic se nedoúčtovává. Ceny se
v aplikaci nikde neopisují – obrazovka Předplatné si je bere ze Stripe
(funkce `billing-prices`).

Měnu nastavte na CZK. U pobočky navíc povolte množství (quantity), aby si
servis mohl koupit víc než jednu.

**Zákaznický portál** (Settings → Billing → Customer portal): zapnout,
povolit změnu karty, faktury a zrušení předplatného. Nic dalšího se
neprogramuje, aplikace na něj jen odkazuje.

**Webhook** (Developers → Webhooks → Add endpoint):

- URL: `https://ijtvcgolsdsrquqbvjrz.supabase.co/functions/v1/billing-webhook`
- Události: `customer.subscription.created`, `customer.subscription.updated`,
  `customer.subscription.deleted`, `invoice.payment_failed`
- Po uložení zkopírujte **Signing secret** (`whsec_…`).

**Daně** (volitelné): Stripe Tax spočítá DPH sám. Ceník na webu ale tvrdí
„nejsme plátci DPH, ceny jsou konečné“ – dokud to platí, Stripe Tax nezapínejte
a v obchodních podmínkách doplňte „není plátcem DPH“ místo `[doplňte]`.

## 2. Klíče do Supabase

```bash
npx supabase secrets set STRIPE_SECRET_KEY=sk_test_… STRIPE_WEBHOOK_SECRET=whsec_…
```

Víc není potřeba. Funkce `billing-checkout`, `billing-portal`,
`billing-prices` a `billing-webhook` jsou nasazené a do té doby vracejí
„Platby zatím nejsou spuštěné“ (`billing-prices` odpoví 200 s
`configured: false` a prázdným ceníkem), takže nic nespadne.

## 3. Vyzkoušení (test režim)

1. V Jobi otevřete Nastavení → Firma → Předplatné → **Vybrat plán**.
2. Ve Stripe Checkout zaplaťte testovací kartou `4242 4242 4242 4242`,
   libovolné datum v budoucnu a CVC.
3. Po návratu zkontrolujte v databázi:

```sql
select * from service_billing where service_id = '…';
select module, active, valid_until, quota from service_entitlements where service_id = '…';
```

Mělo by být: `status = active`, u nároků `valid_until` = konec období + 3 dny
hájení a u `branches` limit = pobočky v tarifu plus dokoupené.

4. Ve Stripe zrušte předplatné (Customer → Subscription → Cancel) a ověřte,
   že se v Jobi zamkne obrazovka „Zkušební období skončilo“.

## 4. Naostro

Přepnout Stripe do živého režimu, znovu vytvořit produkty a ceny se stejnými
lookup key, přidat živý webhook a nastavit `sk_live_…` a nové `whsec_…`.

## Jak to spolu souvisí

- **Stripe** drží ceny a platby.
- **`service_entitlements`** drží, co má servis zapnuté; podle nich se řídí
  aplikace. Zapisuje je jen webhook (nebo ručně Owner panel).
- **`service_billing`** drží spojení na Stripe a stav předplatného kvůli
  zobrazení „platí do“ a odkazu do portálu.
- Nárok **`access`** znamená „smí se pracovat“. Bez něj se aplikace zamkne.
- Mapování cena → moduly je v `supabase/functions/_shared/stripe.ts`
  (`PLANS`, `ADDONS`, `GRACE_DAYS`). Nový tarif = jeden řádek navíc.

## Co zbývá dořešit obchodně

- **Platba převodem.** Stripe umí kartu; kdo bude chtít fakturu a převod,
  vystavte ji ručně a nárok zapněte v Owner → Placené moduly (kliknutím na
  datum platnosti se z nároku stane trvalý).
- **Kdo vystaví fakturu za předplatné** – Stripe Invoicing, nebo si ji
  generovat do Fakturoidu, na který má Jobi napojení.
- **Serverové zamčení zápisů** po vypršení už hotové (migrace
  `20260911100000` a `20260912130000`): bez nároku `access` databáze zápis
  odmítne, čtení a export zůstávají. Není co doplňovat.

## Počet členů podle tarifu

Starter je pro jednoho člověka. Stejný vzor jako pobočky: tarif zapíše nárok
`members` s `quota` (u Starteru 1), `members_allowed()` ho přečte a triggery
na `service_memberships` a `service_invites` odmítnou, co by limit překročilo.
Do obsazených míst se počítají i čekající pozvánky, jinak by šlo limit obejít
tím, že se nechají viset. Business a vyšší nárok nemají = bez omezení; stejně
tak stávající servisy a zkušební období – limit vzniká jen tam, kde ho tarif
výslovně stanoví. Při přechodu na nižší tarif se nikdo nevyhazuje, jen se
nedá pozvat další.

