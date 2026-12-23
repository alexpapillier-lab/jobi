# Cloudflare Worker `jobi-api`

Jeden Worker (`jobi-api-worker.js`) obsluhuje dvě věci:

- `api.appjobi.com/*` – veřejné API a widgety (cache, limity, hlavičky),
- `*.appjobi.com/*` – weby servisů na adrese `<adresa-servisu>.appjobi.com`.

## Než přidáte novou subdoménu appjobi.com

Route `*.appjobi.com/*` zachytí **každou** subdoménu, i tu, která s weby servisů nesouvisí.
Co Worker nezná, bere jako adresu servisu a vrátí 404 „Web není k dispozici“.

Před zprovozněním jakékoli nové subdomény proto:

1. Přidejte její název do `NE_WEB` v `jobi-api-worker.js` a do `REZERVOVANE_ADRESY`
   v `supabase/functions/_shared/webServisu/nastaveni.ts` (seznamy musí být stejné, hlídá to test
   v `src/lib/webServisu.test.ts`).
2. Nasaďte Worker.
3. Teprve potom subdoménu zapněte v DNS.

Názvy v `NE_WEB` Worker pouští beze změny na jejich původ. Servis s takovou adresou web mít
nemůže – nastavení mu řekne, ať si zvolí jinou.

Subdomény, na kterých jobi něco provozuje: `api`, `www`, `capture` (focení diagnostiky přes QR).
Ostatní názvy v seznamu jsou vyhrazené dopředu.
