# Jobi 0.9.0 – tarify a doplňky

Vydává se současně s nasazením migrace `20261210100000_tarify_doplnky.sql` a edge funkcí.

## Novinky
- Předplatné: tarif s funkcemi, doplňky (Jobi Web, účetní integrace, API a webhooky),
  SMS balíčky po 249 Kč a další pobočky. Živý rozpis ceny měsíčně i ročně (sleva 15 %
  i z doplňků), platnost a doporučení vyššího tarifu, pokud vyjde levněji.
- Nastavení → Jobi Web a API: formulář, ceník na web a rezervace s cenou fungují
  s Jobi Webem i bez API. Tokeny, zápis a webhooky jen s API.
- Týmový chat, odměny, PIN, pokročilá oprávnění, více IČO a automatické PDF reporty
  podle tarifu (Business, Enterprise); bez nich aplikace vysvětlí, v jakém tarifu jsou.
- Owner → Faktury za Jobi: doplňky, doplněk zdarma, výjimka z limitů, individuální
  cena se nepřepočítává bez potvrzení.

## Proč aktualizovat
Starší verze (0.8.0 a níž) fungují bezpečně – omezení hlídá server – ale:
- na Businessu bez API neukážou nastavení Jobi Webu,
- v Předplatném počítají SMS balíček po 199 Kč (účtuje se cena z databáze, 249 Kč),
- Owner panel 0.8.0 při změně tarifu přepočítá cenu bez doplňků – Owner používejte
  jen v 0.9.0 nebo na webu (/servis/).

## Postup vydání
Webová verze (/servis/) se nasadí sama po merge do main (Cloudflare Pages).
Desktop: `npm run tauri:build:universal:signed`, `./scripts/notarize-jobi.sh`
(potřebuje přihlašovací údaje Apple – spouští majitel), `./scripts/pack-notarized-ota.sh`,
`./scripts/create-jobi-dmg.sh`, GitHub release `v0.9.0` s `latest.json` (docs/RELEASE_NA_GITHUB.md).
