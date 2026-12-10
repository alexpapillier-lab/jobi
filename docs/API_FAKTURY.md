# API Faktury – faktury z vašeho e-shopu v jobi

Pro servisy a jejich webaře. E-shop, vlastní web nebo účetní program může
v jobi **vystavit fakturu** (i zálohovou fakturu a dobropis), **číst faktury**,
stáhnout **PDF** a fakturu **označit jako zaplacenou** nebo ji **stornovat**.
Faktura dostane číslo z řady servisu, údaje firmy, bankovní účet, QR platbu
a stejnou šablonu jako faktura vystavená v aplikaci.

Jobi zákazníkovi nic samo neposílá – faktura vznikne jen na vaše výslovné
volání API a pošle ji váš e-shop, nebo servis tlačítkem v aplikaci.

Strojový popis: `https://api.appjobi.com/v1/openapi.json`,
čitelná dokumentace: `https://api.appjobi.com/v1/docs`.

---

## 1. Co je potřeba

1. Servis má doplněk **API a webhooky** a modul **Fakturace**.
2. Majitel nebo správce vytvoří v **Nastavení → Jobi Web a API → Napojení programů** token se
   zaškrtnutým **Vystavovat faktury a měnit jejich stav** (`invoices:write`,
   zahrnuje čtení) nebo jen **Číst faktury a stahovat PDF** (`invoices:read`).
   Token se ukáže jen jednou; patří na server, **nikdy ne do JavaScriptu na stránce**.
3. V části **Faktury přes API** servis zvolí, co se stane, když požadavek
   neobsahuje `status`: uložit **koncept** (výchozí, doporučeno) nebo **rovnou vystavit**.
4. Pro vystavení musí být vyplněné **Nastavení → Firma → Údaje firmy**.

---

## 2. Vystavení faktury

```bash
curl -X POST https://api.appjobi.com/v1/invoices \
  -H "Authorization: Bearer jobi_…" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: eshop-0042" \
  -d '{
    "external_id": "ESHOP-0042",
    "status": "issued",
    "customer": { "name": "Jan Novák", "email": "jan@example.cz", "address": "Dlouhá 1, 110 00 Praha" },
    "due_days": 14,
    "payment_method": "transfer",
    "items": [
      { "name": "Výměna displeje iPhone 13", "qty": 1, "unit_price": 2490, "vat_rate": 21 },
      { "name": "Ochranné sklo", "qty": 2, "unit": "ks", "unit_price": 299, "vat_rate": 21 }
    ]
  }'
```

Odpověď `201` obsahuje celou fakturu (`invoice`) i s položkami, součty
a QR platbou (`qr_payment`, řetězec SPAYD).

| Pole | Význam |
|---|---|
| `kind` | `invoice` (výchozí, řada FV), `proforma` (zálohová, ZF), `credit_note` (dobropis, DB) |
| `status` | `draft` = koncept, `issued` = vystavit; bez něj volba servisu |
| `external_id` | vaše číslo objednávky, v servisu jedinečné (max. 100 znaků) |
| `customer` | `name`, `ico`, `dic`, `address`, `email`, `phone` |
| `customer_id` | zákazník z jobi – chybějící údaje se doplní z jeho karty |
| `order_code` | kód zakázky v jobi, faktura se k ní připojí (jen `invoice`) |
| `related_invoice` | id nebo číslo původní faktury; u dobropisu povinné |
| `firma_id`, `branch_id` | firma (servis s více IČO) a pobočka – údaje dodavatele a účet |
| `issue_date`, `due_date` / `due_days`, `taxable_date` | data `YYYY-MM-DD`; výchozí dnes, splatnost 14 dní, DUZP = vystavení |
| `currency` | `CZK` (výchozí) nebo `EUR` |
| `payment_method` | `transfer`, `card`, `cash`, `other` |
| `prices_include_vat` | `true` = `unit_price` všech položek je s DPH |
| `notes` | poznámka na faktuře |
| `items[]` | `name`, `qty` (> 0, výchozí 1), `unit` (výchozí ks), `unit_price` (bez DPH), `vat_rate` (0, 12, 21) |

**Ceny a DPH.** `unit_price` je bez DPH, DPH a součty dopočítá jobi stejně
jako v aplikaci; částka v Kč se zaokrouhlí na celé koruny. Neplátce DPH
posílá `vat_rate: 0` (nebo ji vynechá). Dobropis má zápornou `unit_price`,
množství zůstává kladné.

**Koncept vs. vystavení.** Koncept dostane číslo hned, ale v jobi ho servis
ještě může upravit a vystavit. Vystavená faktura potřebuje odběratele
(`customer.name` nebo `customer_id`) a vyplněné údaje firmy.

### Opakování a duplicity

- `Idempotency-Key` je **povinný**. Stejný klíč se stejným tělem vrátí
  původní odpověď s hlavičkou `Idempotency-Replayed: true` – druhá faktura nevznikne.
  Stejný klíč s jiným tělem vrátí `409`.
- `external_id` je v servisu jedinečné: druhá faktura ke stejné objednávce
  vrátí `409` s `code: "external_id"` a id a číslem té první.
- Zakázka (`order_code`), která už fakturu má, vrátí `409` s `code: "zakazka"`.

---

## 3. Čtení faktur

```bash
# jedna faktura i s položkami
curl "https://api.appjobi.com/v1/invoices?external_id=ESHOP-0042" -H "Authorization: Bearer jobi_…"
curl "https://api.appjobi.com/v1/invoices?number=FV2027-0042"     -H "Authorization: Bearer jobi_…"

# seznam (bez položek), od naposledy změněných
curl "https://api.appjobi.com/v1/invoices?status=paid&updated_since=2027-01-01T00:00:00Z&limit=100" \
  -H "Authorization: Bearer jobi_…"
```

Seznam vrací `{ "invoices": […], "next_cursor": "…" }`. Další stránku načtete
s `cursor=<next_cursor>`; `null` znamená konec. Filtry: `status`, `kind`,
`from` a `to` (datum vystavení), `updated_since`, `limit` (1–100, výchozí 50).
Pro synchronizaci s účetnictvím si pamatujte čas posledního běhu a posílejte
ho v `updated_since`.

Pole `source` říká, jestli faktura vznikla přes API (`api`), nebo v aplikaci (`app`).

---

## 4. Změna stavu

```bash
curl -X POST https://api.appjobi.com/v1/invoices/status \
  -H "Authorization: Bearer jobi_…" -H "Content-Type: application/json" \
  -d '{ "external_id": "ESHOP-0042", "action": "paid", "payment_method": "card" }'
```

| `action` | Co udělá |
|---|---|
| `issue` | vystaví koncept (zkontroluje odběratele a položky) |
| `paid` | označí jako zaplacenou; volitelně `paid_at` (ISO 8601) a `payment_method` |
| `cancel` | stornuje; zaplacenou fakturu stornovat nejde – vystavte dobropis |

Fakturu adresujete právě jedním z `id`, `number`, `external_id`. Odpověď je
`{ "result": "updated" | "unchanged", "invoice": … }`; opakovaná stejná změna
vrátí `unchanged`, takže ji jde bezpečně poslat znovu. Nepovolený přechod
vrátí `409`.

---

## 5. PDF a tisk

```bash
curl -o faktura.pdf "https://api.appjobi.com/v1/invoices/pdf?number=FV2027-0042" -H "Authorization: Bearer jobi_…"
```

PDF se vytvoří při prvním stažení a uloží; znovu se generuje jen po změně
faktury nebo šablony. Nových PDF jde vytvořit nejvýš 10 za minutu a 200 za den
na servis, uložená se stahují bez omezení. Když PDF zrovna nejde vytvořit
(`503`), použijte `/v1/invoices/html` – stejný doklad jako stránka k tisku
z prohlížeče.

---

## 6. Webhooky

U webhooku v **Nastavení → Jobi Web a API → Upozornění** může servis zaškrtnout události
faktur (z výroby vypnuté):

| Událost | Kdy |
|---|---|
| `invoice.created` | faktura byla vystavena (z API i z aplikace) |
| `invoice.paid` | faktura byla označena jako zaplacená |
| `invoice.cancelled` | faktura byla stornována |

```json
{
  "event": "invoice.paid",
  "invoice": {
    "id": "…", "number": "FV2027-0042", "kind": "invoice", "status": "paid",
    "external_id": "ESHOP-0042", "source": "api", "variable_symbol": "120270042",
    "currency": "CZK", "total": 3088, "issue_date": "2027-01-06", "due_date": "2027-01-20",
    "paid_at": "2027-01-07T10:00:00Z", "payment_method": "card", "customer_name": "Jan Novák"
  },
  "updated_at": "2027-01-07T10:00:00Z"
}
```

Podpis (`X-Jobi-Signature`), hlavičky a opakování doručení jsou stejné jako
u webhooků objednávek – viz [API_OBJEDNAVKY.md](API_OBJEDNAVKY.md).

---

## 7. Chyby a limity

| Kód | Kdy |
|---|---|
| `400` | chybí `Idempotency-Key`, tělo není JSON nebo neprošlo kontrolou (`errors` – seznam česky) |
| `401` | chybí nebo neplatný token |
| `403` | token nemá potřebný rozsah, nebo servis nemá API či Fakturaci |
| `404` | faktura v servisu neexistuje |
| `409` | duplicitní `external_id`, zakázka už vyfakturovaná, nepovolená změna stavu |
| `413` | tělo nad 256 kB |
| `422` | odběratel, firma, pobočka nebo faktura nepatří servisu; chybí údaje firmy |
| `429` | 60 požadavků / 30 zápisů za minutu na token (hlavička `Retry-After`) |

Faktura může mít nejvýš 100 položek. Odpovědi se necachují.
