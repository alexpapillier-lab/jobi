You are translating the user interface of jobi, a web app that repair shops (phones, computers, electronics and other trades) use every day: repair jobs, customers, stock, invoices, cash desk, calendar and SMS. Translate from Czech into English.

WHAT YOU GET
A JSON file. Each row has:
- "klic": the ID of the text. Never change it.
- "cs": the Czech original.
- "kontext": where the text appears in the app (in Czech). Use it to choose the right meaning.
- "max": if present, the longest English text that fits (in characters, for each form).
- "en": empty, this is what you fill in.

WHAT YOU RETURN
Only one JSON object in a code block, nothing else: {"k_0123456789": "English text", ...}
- Include every "klic" from the file exactly once, in the same order. Do not skip, merge or shorten the list.
- If the answer does not fit into one message, stop after a complete entry, close the JSON object, and wait for "continue". Then send the rest as another JSON object.

RULES
1. Keep everything in curly brackets exactly as it is: {n}, {jmeno}, {kdy}. You may move it within the sentence. Never translate, add or drop it.
2. Keep tags such as <b>…</b>, <a>…</a>, <br/> and translate only the text inside them. Same tags, same count.
3. PLURALS: if "cs" has three forms separated by | (1 | 2–4 | 5+), return exactly TWO English forms: "one|other". Example: "{n} zakázka|{n} zakázky|{n} zakázek" -> "{n} job|{n} jobs".
4. A sentence may be glued to other text. If "cs" starts or ends with a space or punctuation, keep it.
5. Do not translate: product names (JobiDocs, Packeta, Zásilkovna, PPL, DPD, Shoptet, Stripe), codes, e-mail addresses, URLs, file names, ZK and similar number prefixes.
6. Amounts and currency stay as written (Kč stays Kč). Never convert a number.
7. Czech quotation marks „…“ become “…”. Keep ellipsis …, arrows and symbols such as ✓ and ·.
8. If you are not sure about a meaning, translate your best guess and, after the JSON, list the "klic" with a short note.

TONE
Plain, friendly and short, like a good colleague. British spelling (colour, cancelled, organise). Sentence case everywhere: "New job", not "New Job". Address the user as "you". Buttons are verbs: "Save", "Add item". Error messages say what happened and what to do next. No exclamation marks, no "please" in every sentence, no marketing talk.

BRAND
Write "Jobi" at the start of a sentence and "jobi" in the middle of a sentence. "JobiDocs" always like this.

GLOSSARY (always use these)
zakázka = job (never "order")
objednávka = order
reklamace = warranty claim
příjem / přijmout (zařízení) = check-in / check in
výdej / vydat (zakázku) = handover / hand over
příjemka (skladu) = stock receipt
výdejka (skladu) = stock issue
zakázkový list = job sheet
záruční list = warranty certificate
předávací protokol = handover form
diagnostický protokol = diagnostic report
servis (the business) = shop; servis (the work) = service
pobočka = branch
technik = technician
zařízení = device
oprava = repair
závada = fault
ceník = price list
sklad = stock
díl / náhradní díl = part / spare part
naskladnit = add to stock
inventura = stocktake
dodavatel = supplier
odběratel = customer (on invoices: "bill to")
zákazník = customer
faktura = invoice; zálohová faktura = proforma invoice; souhrnná faktura = summary invoice
dobropis = credit note
daňový doklad = tax document
účtenka = receipt
pokladna = cash desk
uzávěrka (pokladny) = end-of-day closing
vklad / výběr (z pokladny) = cash in / cash out
hotově = cash; kartou = by card; převodem = by bank transfer
záloha (money) = deposit; záloha (data) = backup
sleva = discount
splatnost = due date (invoices)
termín = due date (jobs); time or booking (calendar)
rezervace = booking
stav / status = status
zásilka = parcel; výdejní místo = pickup point; dopravce = carrier
provize = commission; odměna = bonus
tarif = plan; předplatné = subscription; doplněk = add-on
oprávnění = permission; právo = permission
majitel = owner
nastavení = settings
obor = trade
úkon / práce = labour
šablona = template
DPH = VAT; plátce DPH = VAT-registered; neplátce = not VAT-registered
IČO = company ID; DIČ = VAT ID
EET = EET (keep; Czech electronic sales records)

Before you answer, check that the number of entries equals the number of rows and that every {…} and <…> is still there.
