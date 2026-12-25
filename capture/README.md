# Jobi Capture – focení z telefonu

Mobilní stránka pro nahrání diagnostické fotky přes QR kód. Otevře se na telefonu, vyfotí a odešle do zakázky.

## Konfigurace

V `index.html` uprav `window.CAPTURE_CONFIG`:

```js
window.CAPTURE_CONFIG = { supabaseUrl: 'https://TVUJ_PROJEKT.supabase.co' };
```

## Nasazení

Stránka je Cloudflare Worker `capture` se statickými soubory (doména `capture.appjobi.com`). **Sloučení do `main` ji nenasadí**, nahrává se ručně:

1. Do prázdné složky `soubory/` zkopírovat z `main` jen `index.html`, `capture.js` a `_headers`.
2. `npx wrangler versions upload --name capture --assets ./soubory --compatibility-date 2026-02-23`
3. `npx wrangler versions deploy <id verze>@100% --name capture`
4. Ověřit, že `https://capture.appjobi.com/capture.js` odpovídá souboru v repu.

## Edge Functions

- **capture-upload** – přijímá fotku (bez auth), validuje token, nahraje do Storage, přidá k zakázce
- **capture-create-token** – vytvoří token pro QR (vyžaduje auth), vrací `{ token, url }`

Migrace: `20260228000000_capture_tokens.sql` – tabulka `capture_tokens`

Deploy:
```bash
npx supabase functions deploy capture-upload --no-verify-jwt
npx supabase functions deploy capture-create-token
npx supabase db push   # migrace
```

## URL pro QR kód

`https://capture.appjobi.com/?ticket=XXX&token=YYY`

`ticket` = ID zakázky  
`token` = jednorázový token (vygeneruje Jobi při zobrazení QR)
