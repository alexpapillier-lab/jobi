// @ts-self-types="./jobidocs.d.ts"
// VYGENEROVÁNO scripts/sbal-jobidocs.mjs z jobidocs/core – needitovat ručně.
// Po změně v jobidocs/core spusťte: node scripts/sbal-jobidocs.mjs
// jobidocs/core/types.ts
var DOC_TYPE_LABELS = {
  zakazkovy_list: "Zakázkový list",
  zarucni_list: "Záruční list",
  diagnosticky_protokol: "Diagnostika zařízení",
  prijemka_reklamace: "Příjemka reklamace",
  vydejka_reklamace: "Výdejka reklamace",
  faktura: "Faktura",
  smlouva_zapujcka: "Smlouva o zápůjčce"
};

// jobidocs/core/variables.ts
var G = {
  doc: "Dokument",
  customer: "Zákazník",
  device: "Zařízení",
  dates: "Data",
  service: "Servis",
  price: "Ceny",
  other: "Ostatní",
  invoice: "Faktura",
  consent: "Podpis a souhlas"
};
var VARIABLES = [
  { key: "title", label: "Nadpis dokladu (Faktura / Zálohová faktura / Dobropis)", group: G.doc, sample: "Faktura – daňový doklad" },
  { key: "number", label: "Číslo dokumentu (zakázky)", group: G.doc, sample: "Z26000123" },
  { key: "relatedNumber", label: "Číslo původní zakázky", group: G.doc, sample: "Z26000098" },
  { key: "pin", label: "PIN zakázky", group: G.doc, sample: "9398" },
  { key: "portalUrl", label: "Odkaz na stav zakázky online", group: G.doc, sample: "https://appjobi.com/z/?t=ukazka" },
  { key: "today", label: "Dnešní datum", group: G.doc, sample: "3. 9. 2026" },
  { key: "customer.name", label: "Jméno zákazníka", group: G.customer, sample: "Jan Novák" },
  { key: "customer.company", label: "Firma zákazníka", group: G.customer, sample: "Novák s.r.o." },
  { key: "customer.ico", label: "IČO zákazníka", group: G.customer, sample: "87654321" },
  { key: "customer.dic", label: "DIČ zákazníka", group: G.customer, sample: "CZ87654321" },
  { key: "customer.phone", label: "Telefon zákazníka", group: G.customer, sample: "+420 777 123 456" },
  { key: "customer.email", label: "E-mail zákazníka", group: G.customer, sample: "jan.novak@email.cz" },
  { key: "customer.address", label: "Adresa zákazníka", group: G.customer, sample: "Havlíčkova 45, 110 00 Praha 1" },
  { key: "customer.contact", label: "Kontakt (jméno + telefon)", group: G.customer, sample: "Jan Novák, Tel.: +420 777 123 456" },
  { key: "customer.note", label: "Poznámka k zákazníkovi", group: G.customer, sample: "" },
  { key: "device.name", label: "Zařízení", group: G.device, sample: "iPhone 13 Pro 128 GB" },
  { key: "device.serial", label: "Sériové číslo", group: G.device, sample: "F2LXK1ABCD9" },
  { key: "device.imei", label: "IMEI", group: G.device, sample: "35 123456 789012 3" },
  { key: "device.serialOrImei", label: "Sériové číslo / IMEI", group: G.device, sample: "F2LXK1ABCD9" },
  { key: "device.passcode", label: "Heslo zařízení / kód obrazovky", group: G.device, sample: "1234" },
  { key: "device.condition", label: "Popis stavu zařízení", group: G.device, sample: "Škrábance na rámu" },
  { key: "device.accessories", label: "Příslušenství", group: G.device, sample: "Kryt, nabíjecí kabel" },
  { key: "device.issue", label: "Požadovaná oprava / závada", group: G.device, sample: "Nefunguje dotyk v rohu displeje" },
  { key: "device.note", label: "Poznámka k zařízení", group: G.device, sample: "" },
  { key: "device.warranty", label: "Záruční / pozáruční oprava", group: G.device, sample: "Záruční oprava" },
  { key: "device.purchaseDate", label: "Datum nákupu zařízení", group: G.device, sample: "12. 3. 2025" },
  { key: "device.purchaseProof", label: "Doklad o koupi", group: G.device, sample: "Účtenka Alza č. 2025-0312" },
  { key: "device.findMy", label: "Find My (Apple) při příjmu", group: G.device, sample: "vypnuto" },
  { key: "device.fields", label: "Údaje zařízení (vlastní pole podle typu)", group: G.device, sample: "Typ kola: Horské · Kapacita baterie: 500 Wh" },
  { key: "dates.received", label: "Přijetí zařízení do opravy", group: G.dates, sample: "1. 9. 2026" },
  { key: "dates.eta", label: "Předpokládané dokončení", group: G.dates, sample: "5. 9. 2026" },
  { key: "dates.completed", label: "Zakázka dokončena", group: G.dates, sample: "3. 9. 2026" },
  { key: "dates.diagnosed", label: "Datum vytvoření diagnostiky", group: G.dates, sample: "3. 9. 2026" },
  { key: "dates.released", label: "Vydáno zákazníkovi", group: G.dates, sample: "4. 9. 2026" },
  { key: "ticket.warrantyUntil", label: "Záruka na opravu do", group: G.dates, sample: "3. 9. 2028" },
  { key: "dates.issued", label: "Datum vystavení", group: G.dates, sample: "3. 9. 2026" },
  { key: "dates.due", label: "Datum splatnosti", group: G.dates, sample: "17. 9. 2026" },
  { key: "dates.taxable", label: "Datum zdanitelného plnění", group: G.dates, sample: "3. 9. 2026" },
  { key: "handoff.receive", label: "Převzetí zařízení servisem", group: G.dates, sample: "Osobně" },
  { key: "handoff.return", label: "Převzetí zařízení zákazníkem", group: G.dates, sample: "Pomocí poštovní zásilky" },
  { key: "service.name", label: "Název servisu", group: G.service, sample: "Ukázkový servis Praha" },
  { key: "service.person", label: "Kontaktní osoba", group: G.service, sample: "Petr Vzorný" },
  { key: "service.ico", label: "IČO servisu", group: G.service, sample: "12345678" },
  { key: "service.dic", label: "DIČ servisu", group: G.service, sample: "" },
  { key: "service.registration", label: "Zápis v rejstříku", group: G.service, sample: "zapsaná v obchodním rejstříku vedeném Krajským soudem v Plzni, oddíl C, vložka 0000" },
  { key: "service.address", label: "Adresa servisu", group: G.service, sample: "Ukázková 12, 110 00 Praha 1" },
  { key: "service.phone", label: "Telefon servisu", group: G.service, sample: "+420 123 456 789" },
  { key: "service.email", label: "E-mail servisu", group: G.service, sample: "servis@example.cz" },
  { key: "service.web", label: "Web servisu", group: G.service, sample: "www.example.cz" },
  { key: "totals.total", label: "Celková cena", group: G.price, sample: "5 990,00 Kč" },
  { key: "totals.subtotal", label: "Základ daně", group: G.price, sample: "4 950,41 Kč" },
  { key: "totals.vat", label: "DPH", group: G.price, sample: "1 039,59 Kč" },
  { key: "totals.estimated", label: "Předpokládaná cena", group: G.price, sample: "6 000,00 Kč" },
  { key: "items.summary", label: "Položky v jednom řádku", group: G.price, sample: "Výměna displeje iPhone 13 Pro – 5 990,00 Kč" },
  { key: "items.count", label: "Počet položek", group: G.price, sample: "1" },
  { key: "diagnostic", label: "Text diagnostiky", group: G.other, sample: "Telefon přijat s nefunkční dotykovou vrstvou…" },
  { key: "loaner.name", label: "Náhradní zařízení", group: G.device, sample: "iPhone SE 2020, černý" },
  { key: "loaner.serial", label: "Náhradní zařízení – sériové číslo / IMEI", group: G.device, sample: "DNPZK0ABCD12" },
  { key: "loaner.accessories", label: "Náhradní zařízení – příslušenství", group: G.device, sample: "Nabíječka, kryt" },
  { key: "loaner.deposit", label: "Náhradní zařízení – kauce", group: G.price, sample: "2 000,00 Kč" },
  { key: "loaner.depositText", label: "Náhradní zařízení – kauce (jen když je; do textu)", group: G.price, sample: "2 000,00 Kč" },
  { key: "loaner.lentAt", label: "Náhradní zařízení – půjčeno dne", group: G.dates, sample: "1. 9. 2026" },
  { key: "loaner.returnedAt", label: "Náhradní zařízení – vráceno dne", group: G.dates, sample: "4. 9. 2026" },
  { key: "loaner.note", label: "Náhradní zařízení – poznámka", group: G.other, sample: "Drobné škrábance na krytu." },
  { key: "checklist.summary", label: "Kontrola po opravě – shrnutí", group: G.other, sample: "Ověřeno 8 z 8, vše v pořádku" },
  { key: "checklist.list", label: "Kontrola po opravě – položky po řádcích", group: G.other, sample: "✓ Displej a dotyk po celé ploše\n✓ Nabíjení a přenos dat\n✗ Tlačítka a vibrace – vibrace slabší" },
  { key: "note", label: "Poznámka", group: G.other, sample: "" },
  { key: "warranty.months", label: "Záruka (měsíce)", group: G.other, sample: "12" },
  { key: "warranty.days", label: "Záruka (dny)", group: G.other, sample: "" },
  { key: "warranty.duration", label: "Záruční doba", group: G.other, sample: "12 měsíců" },
  { key: "warranty.until", label: "Záruka do", group: G.other, sample: "3. 9. 2027" },
  { key: "warranty.text", label: "Text záruky", group: G.other, sample: "" },
  { key: "consent.text", label: "Elektronické odsouhlasení – celý řádek", group: G.consent, sample: "Elektronicky odsouhlaseno 13. 10. 2026 14:32 · ID ABC123 · formulář servis.example.cz" },
  { key: "consent.detail", label: "Elektronické odsouhlasení – IP a podmínky", group: G.consent, sample: "IP 203.0.113.7 · podmínky v3" },
  { key: "consent.id", label: "ID odsouhlasení", group: G.consent, sample: "ABC123" },
  { key: "consent.signedAt", label: "Odsouhlaseno (datum a čas)", group: G.consent, sample: "13. 10. 2026 14:32" },
  { key: "consent.method", label: "Způsob odsouhlasení", group: G.consent, sample: "zaškrtnutím souhlasu" },
  { key: "consent.source", label: "Odkud souhlas přišel", group: G.consent, sample: "servis.example.cz" },
  { key: "consent.signerName", label: "Kdo odsouhlasil", group: G.consent, sample: "Jan Novák" },
  { key: "consent.ip", label: "IP adresa při odsouhlasení", group: G.consent, sample: "203.0.113.7" },
  { key: "consent.termsVersion", label: "Verze podmínek", group: G.consent, sample: "v3" },
  { key: "consent.orderNumber", label: "Číslo objednávky z webu", group: G.consent, sample: "SRV-2026-0123" },
  { key: "payment.account", label: "Číslo účtu", group: G.invoice, sample: "19-2000145399/0800" },
  { key: "payment.iban", label: "IBAN", group: G.invoice, sample: "CZ65 0800 0000 1920 0014 5399" },
  { key: "payment.swift", label: "SWIFT", group: G.invoice, sample: "GIBACZPX" },
  { key: "payment.vs", label: "Variabilní symbol", group: G.invoice, sample: "2026001" }
];
var LEGACY_ALIASES = {
  ticket_code: "number",
  order_code: "number",
  complaint_code: "number",
  reclamation_code: "number",
  inv_number: "number",
  original_ticket_code: "relatedNumber",
  customer_name: "customer.name",
  customer_phone: "customer.phone",
  customer_email: "customer.email",
  customer_address: "customer.address",
  inv_customer_name: "customer.name",
  inv_customer_ico: "customer.ico",
  inv_customer_dic: "customer.dic",
  inv_customer_address: "customer.address",
  inv_customer_email: "customer.email",
  device_name: "device.name",
  device_serial: "device.serial",
  device_imei: "device.imei",
  device_state: "device.condition",
  device_problem: "device.issue",
  service_name: "service.name",
  service_phone: "service.phone",
  service_email: "service.email",
  service_address: "service.address",
  service_ico: "service.ico",
  service_dic: "service.dic",
  inv_supplier_name: "service.name",
  inv_supplier_ico: "service.ico",
  inv_supplier_dic: "service.dic",
  inv_supplier_address: "service.address",
  inv_supplier_email: "service.email",
  inv_supplier_phone: "service.phone",
  repair_date: "dates.received",
  repair_completion_date: "dates.eta",
  inv_issue_date: "dates.issued",
  inv_date_issued: "dates.issued",
  inv_due_date: "dates.due",
  inv_date_due: "dates.due",
  inv_taxable_date: "dates.taxable",
  inv_date_taxable: "dates.taxable",
  total_price: "totals.total",
  inv_total: "totals.total",
  inv_subtotal: "totals.subtotal",
  inv_vat: "totals.vat",
  inv_vat_amount: "totals.vat",
  warranty_until: "warranty.until",
  diagnostic_text: "diagnostic",
  checklist_summary: "checklist.summary",
  checklist_list: "checklist.list",
  inv_notes: "note",
  inv_title: "title",
  doc_title: "title",
  inv_vs: "payment.vs",
  inv_supplier_bank: "payment.account",
  inv_supplier_iban: "payment.iban",
  inv_supplier_swift: "payment.swift",
  inv_iban: "payment.iban",
  inv_account_number: "payment.account"
};
var ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;
function formatDate(value) {
  if (!value) return "";
  const s = String(value).trim();
  if (!ISO_DATE.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
}
function naHalere(n) {
  if (!Number.isFinite(n)) return 0;
  const setiny = Math.abs(n) * 100;
  const zaokrouhleno = Math.round(setiny + setiny * Number.EPSILON) / 100;
  return zaokrouhleno === 0 ? 0 : n < 0 ? -zaokrouhleno : zaokrouhleno;
}
function bezpecnaMena(currency) {
  if (typeof currency !== "string") return "CZK";
  const cista = currency.replace(/[<>&"'`]/g, "").trim().slice(0, 20);
  return cista || "CZK";
}
function formatMoney(value, currencyRaw = "CZK") {
  if (value == null || !Number.isFinite(value)) return "";
  const currency = bezpecnaMena(currencyRaw);
  const v = Math.abs(value) < 5e-3 ? 0 : value;
  try {
    return new Intl.NumberFormat("cs-CZ", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  } catch {
    return `${new Intl.NumberFormat("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)} ${currency}`;
  }
}
function formatDateTime(value) {
  if (!value) return "";
  const s = String(value).trim();
  if (!ISO_DATE.test(s) || !/[T ]\d{2}:\d{2}/.test(s)) return formatDate(s);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const casti = {};
  for (const p of new Intl.DateTimeFormat("cs-CZ", { timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d)) casti[p.type] = p.value;
  return `${casti.day}. ${casti.month}. ${casti.year} ${casti.hour}:${casti.minute}`;
}
var CONSENT_METHODS = {
  checkbox: "zaškrtnutím souhlasu",
  drawn: "podpisem na displeji",
  sms_code: "kódem z SMS",
  email_code: "kódem z e-mailu",
  bankid: "přes BankID",
  other: "jiným způsobem"
};
function consentText(data) {
  const c = data.consent;
  if (!c || !c.id && !c.signedAt) return "";
  const zdroj = (c.source ?? "").trim();
  return joinPartsExport([
    `Elektronicky odsouhlaseno${c.signedAt ? ` ${formatDateTime(c.signedAt)}` : ""}`,
    c.id ? `ID ${c.id}` : void 0,
    zdroj ? /^(formulář|web)/i.test(zdroj) ? zdroj : `formulář ${zdroj}` : void 0
  ], " · ");
}
function consentDetailText(data) {
  const c = data.consent;
  if (!c) return "";
  return joinPartsExport([
    c.signerName,
    c.ip ? `IP ${c.ip}` : void 0,
    c.termsVersion ? `podmínky ${c.termsVersion}` : void 0
  ], " · ");
}
function joinPartsExport(parts, sep) {
  return parts.map((p) => (p ?? "").trim()).filter(Boolean).join(sep);
}
function formatQty(value) {
  if (value == null || !Number.isFinite(value)) return "";
  return new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 3 }).format(value);
}
function monthsText(n) {
  if (n === 1) return `${n} měsíc`;
  if (n >= 2 && n <= 4) return `${n} měsíce`;
  return `${n} měsíců`;
}
function daysText(n) {
  if (n === 1) return `${n} den`;
  if (n >= 2 && n <= 4) return `${n} dny`;
  return `${n} dnů`;
}
function warrantyDurationText(warranty) {
  if (warranty?.months != null && warranty.months > 0) return monthsText(warranty.months);
  if (warranty?.days != null && warranty.days > 0) return daysText(warranty.days);
  return "v zákonné délce";
}
function lineTotal(it) {
  return it.total ?? (it.unitPrice != null ? it.unitPrice * (it.qty ?? 1) : void 0);
}
function soucetOcenenych(data) {
  let sum = 0;
  let ocenenych = 0;
  for (const it of data.items ?? []) {
    const line = lineTotal(it);
    if (line == null) continue;
    sum += line;
    ocenenych += 1;
  }
  return ocenenych > 0 ? naHalere(sum) : void 0;
}
function itemsSubtotal(data) {
  const items = data.items ?? [];
  if (items.length === 0) return void 0;
  if (items.some((it) => lineTotal(it) == null)) return void 0;
  return soucetOcenenych(data);
}
function discountAmount(data) {
  const d = data.discount;
  if (!d || !(d.value > 0)) return void 0;
  const subtotal = soucetOcenenych(data);
  if (subtotal == null || subtotal <= 0) return void 0;
  const raw = d.type === "percentage" ? subtotal * d.value / 100 : d.value;
  return Math.min(subtotal, naHalere(raw));
}
function vatRozpis(data) {
  const poslany = data.totals?.vatBreakdown;
  if (poslany && poslany.length > 0) return [...poslany].sort((a, b) => a.rate - b.rate);
  const podleSazby = /* @__PURE__ */ new Map();
  for (const it of data.items ?? []) {
    const rate = it.vatRate;
    const line = lineTotal(it);
    if (rate == null || !Number.isFinite(rate) || line == null) continue;
    const e = podleSazby.get(rate) ?? { base: 0, vat: 0 };
    const zaklad = naHalere(line);
    e.base = naHalere(e.base + zaklad);
    e.vat = naHalere(e.vat + naHalere(zaklad * (rate / 100)));
    podleSazby.set(rate, e);
  }
  return Array.from(podleSazby.entries()).sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, base: v.base, vat: v.vat }));
}
function itemsTotal(data) {
  if (data.totals?.total != null) return data.totals.total;
  const subtotal = itemsSubtotal(data);
  if (subtotal == null) return void 0;
  return Math.max(0, naHalere(subtotal - (discountAmount(data) ?? 0)));
}
function joinParts(parts, sep) {
  return parts.map((p) => (p ?? "").trim()).filter(Boolean).join(sep);
}
function resolveVariable(key, data) {
  const k = LEGACY_ALIASES[key] ?? key;
  const currency = data.totals?.currency ?? "CZK";
  switch (k) {
    case "title":
      return data.title ?? "";
    case "number":
      return data.number ?? "";
    case "relatedNumber":
      return data.relatedNumber ?? "";
    case "pin":
      return data.pin ?? "";
    case "portalUrl":
      return data.portalUrl ?? "";
    case "today":
      return formatDate((/* @__PURE__ */ new Date()).toISOString());
    case "customer.contact":
      return joinParts([data.customer?.name, data.customer?.phone ? `Tel.: ${data.customer.phone}` : void 0], ", ");
    case "device.serialOrImei":
      return data.device?.serial || data.device?.imei || "";
    // Booleovské údaje se na papír píší slovy; neuvedené (undefined) zůstane
    // prázdné, aby řádek v šabloně zmizel jako u každé jiné chybějící hodnoty.
    case "device.warranty":
      return data.device?.warrantyClaim == null ? "" : data.device.warrantyClaim ? "Záruční oprava" : "Pozáruční oprava";
    case "device.purchaseDate":
      return formatDate(data.device?.purchaseDate);
    case "device.purchaseProof":
      return data.device?.purchaseProof ?? "";
    case "device.findMy":
      return data.device?.findMyOff == null ? "" : data.device.findMyOff ? "vypnuto" : "NEVYPNUTO";
    case "totals.total":
      return formatMoney(itemsTotal(data), currency);
    case "totals.subtotal":
      return formatMoney(data.totals?.subtotal, currency);
    case "totals.vat":
      return formatMoney(data.totals?.vat, currency);
    case "totals.estimated":
      return formatMoney(data.totals?.estimated, currency);
    case "items.count":
      return String(data.items?.length ?? 0);
    case "items.summary": {
      const items = data.items ?? [];
      if (items.length === 0) return "";
      return items.map((it) => joinParts([it.name, it.total != null || it.unitPrice != null ? formatMoney(it.total ?? (it.unitPrice ?? 0) * (it.qty ?? 1), currency) : void 0], " – ")).join("; ");
    }
    case "warranty.months":
      return data.warranty?.months != null ? String(data.warranty.months) : "";
    case "warranty.duration":
      return warrantyDurationText(data.warranty);
    case "warranty.until":
      return formatDate(data.warranty?.until);
    case "warranty.text":
      return data.warranty?.text ?? "";
    // Datum ze zakázky (tickets.warranty_until), ne dopočet z nastavení dokumentů.
    case "ticket.warrantyUntil":
      return formatDate(data.ticket?.warrantyUntil);
    case "diagnostic":
      return data.diagnostic ?? "";
    case "loaner.name":
      return data.loaner?.name ?? "";
    case "loaner.serial":
      return data.loaner?.serial ?? "";
    case "loaner.accessories":
      return data.loaner?.accessories ?? "";
    case "loaner.deposit":
      return data.loaner?.deposit ? formatMoney(data.loaner.deposit, data.totals?.currency) : data.loaner ? "bez kauce" : "";
    case "loaner.depositText":
      return data.loaner?.deposit ? formatMoney(data.loaner.deposit, data.totals?.currency) : "";
    case "loaner.lentAt":
      return formatDate(data.loaner?.lentAt);
    case "loaner.returnedAt":
      return formatDate(data.loaner?.returnedAt);
    case "loaner.note":
      return data.loaner?.note ?? "";
    case "checklist.summary": {
      const items = data.checklist?.items ?? [];
      if (items.length === 0) return "";
      const overeno = items.filter((i) => i.status).length;
      const chyb = items.filter((i) => i.status === "fail").length;
      const zaklad = `Ověřeno ${overeno} z ${items.length}`;
      return chyb > 0 ? `${zaklad}, ${chyb} s chybou` : overeno === items.length ? `${zaklad}, vše v pořádku` : zaklad;
    }
    case "checklist.list": {
      const items = data.checklist?.items ?? [];
      return items.map((i) => `${i.status === "ok" ? "✓" : i.status === "fail" ? "✗" : "–"} ${i.text}${i.note ? ` – ${i.note}` : ""}`).join("\n");
    }
    case "note":
      return data.note ?? "";
    case "consent.text":
      return consentText(data);
    case "consent.detail":
      return consentDetailText(data);
    case "consent.signedAt":
      return formatDateTime(data.consent?.signedAt);
    case "consent.method":
      return data.consent?.method ? CONSENT_METHODS[data.consent.method] ?? data.consent.method : "";
  }
  if (k.startsWith("dates.")) {
    const field2 = k.slice(6);
    return formatDate(data.dates?.[field2]);
  }
  if (k.startsWith("extra.")) return data.extra?.[k.slice(6)] ?? "";
  const [root, field] = k.split(".");
  if (!field) return "";
  const obj = data[root];
  const v = obj?.[field];
  if (v == null) return "";
  if (typeof v === "number") return String(v);
  return String(v);
}
var VAR_RE = /\{\{\s*([\w.]+)\s*\}\}/g;
function hasVariables(text2) {
  return /\{\{\s*[\w.]+\s*\}\}/.test(text2);
}
function substitute(text2, data) {
  return text2.replace(VAR_RE, (_m, key) => {
    const known = isKnownVariable(key);
    const val = resolveVariable(key, data);
    if (val === "" && !known) return `{{${key}}}`;
    return val;
  });
}
function isEmptyAfterSubstitution(text2, data) {
  if (!hasVariables(text2)) return text2.trim() === "";
  const filled = text2.replace(VAR_RE, (_m, key) => resolveVariable(key, data));
  const blank = text2.replace(VAR_RE, "");
  return filled.trim() === blank.trim();
}
function substitutePlaceholders(text2) {
  return text2.replace(VAR_RE, (_m, key) => {
    const k = LEGACY_ALIASES[key] ?? key;
    const def = VARIABLES.find((v) => v.key === k);
    return `⟨${def?.label ?? key}⟩`;
  });
}
function isKnownVariable(key) {
  const k = LEGACY_ALIASES[key] ?? key;
  if (k.startsWith("extra.")) return true;
  return VARIABLES.some((v) => v.key === k);
}

// jobidocs/core/defaults.ts
var seq = 0;
function id(prefix) {
  seq += 1;
  return `${prefix}-${seq}`;
}
function newId(prefix = "b") {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rnd}`;
}
var DEFAULT_BRAND = {
  reviewText: "Ohodnoťte náš servis"
};
var DEFAULT_THEME = {
  style: "modern",
  font: "roboto",
  accent: "#0e7c86",
  tableLines: "rows",
  color: "color"
};
var LEGAL_TEXTS = {
  zakazkovy_list: "Předáním zařízení do servisu zákazník objednává diagnostiku a případnou opravu popsanou výše a zavazuje se uhradit sjednanou cenu. Překročí-li skutečná cena opravy uvedený odhad, servis si před pokračováním vyžádá souhlas zákazníka.\n\nServis neodpovídá za data uložená v zařízení; zákazník potvrzuje, že si před předáním pořídil zálohu. Nevyzvedne-li zákazník zařízení do 30 dnů od výzvy k převzetí, může servis účtovat skladné 20 Kč za každý započatý den; zařízení nevyzvednuté do 6 měsíců od výzvy může servis po předchozím upozornění prodat na účet zákazníka (§ 2609 občanského zákoníku).\n\nZákazník podpisem stvrzuje správnost uvedených údajů a souhlas s těmito podmínkami.",
  zarucni_list: "Na provedenou práci a použité náhradní díly poskytuje servis záruku {{warranty.duration}} ode dne převzetí zařízení zákazníkem. Práva spotřebitele z vadného plnění podle občanského zákoníku (24 měsíců od převzetí) tím nejsou dotčena. Záruka se vztahuje na vadu, která byla předmětem opravy, a na použité díly; nekryje mechanické poškození, zásah kapaliny, neodborný zásah ani běžné opotřebení.\n\nZákazník při převzetí zkontroluje stav zařízení a zjištěné vnější poškození oznámí hned. Reklamaci lze uplatnit v provozovně servisu uvedené v hlavičce.",
  prijemka_reklamace: "Servis převzal zařízení k posouzení reklamace a tímto potvrzuje, kdy byla uplatněna, co je jejím obsahem a jaký způsob vyřízení zákazník požaduje. Reklamace bude vyřízena bez zbytečného odkladu, nejpozději do 30 dnů od uplatnění, nedohodnou-li se strany na delší lhůtě; o způsobu a datu vyřízení vydá servis písemné potvrzení. Uznaná reklamace se řeší bezplatnou opravou nebo výměnou dílu.",
  vydejka_reklamace: "Zákazník podpisem potvrzuje převzetí zařízení po vyřízení reklamace a seznámení s jejím výsledkem.",
  smlouva_zapujcka: "Servis půjčuje zákazníkovi výše uvedené náhradní zařízení bezplatně na dobu opravy zakázky {{number}}. Zákazník zařízení převzal funkční a bez viditelného poškození, zavazuje se s ním zacházet šetrně, nepředávat ho třetí osobě a vrátit ho při vyzvednutí své opravy, nejpozději však do 3 dnů od výzvy servisu, ve stavu, v jakém ho převzal, včetně příslušenství. Za poškození, ztrátu nebo odcizení odpovídá zákazník v plné výši. Zákazník před vrácením odstraní své účty a data; servis zařízení po vrácení uvede do továrního nastavení."
};
function row(label, value) {
  return { id: id("r"), label, value };
}
function fields(rows, title, layout = "grid") {
  return { id: id("b"), type: "fields", title, rows, layout };
}
function text(content, opts) {
  return { id: id("b"), type: "text", content, size: opts?.size ?? "normal", align: opts?.align ?? "left", columns: opts?.columns, title: opts?.title, when: opts?.when };
}
function spacer(mm2) {
  return { id: id("b"), type: "spacer", height: mm2 };
}
function titleSlot() {
  return { id: id("s"), type: "title", style: "plain", showNumber: true, showDate: true };
}
function brandSlot() {
  return { id: id("s"), type: "brand", showContact: true };
}
function logoSlot() {
  return { id: id("s"), type: "logo", height: 14 };
}
function stampSlot(label = "Razítko a podpis servisu") {
  return { id: id("s"), type: "stamp", label, height: 20 };
}
function signatureSlot(label, source) {
  return { id: id("s"), type: "signature", label, width: 55, ...source ? { source } : {} };
}
var DEFAULT_MARGINS = { top: 12, right: 14, bottom: 12, left: 14 };
function emptySlots() {
  return { headerLeft: [], headerRight: [], bottomLeft: [], bottomCenter: [], bottomRight: [] };
}
function base(docType) {
  return {
    schemaVersion: 2,
    docType,
    page: { margins: { ...DEFAULT_MARGINS }, fit: "onePage", fontSize: 10 },
    slots: { ...emptySlots(), headerLeft: [logoSlot(), brandSlot()], headerRight: [titleSlot()] },
    blocks: []
  };
}
function zakazkovyList() {
  const t = base("zakazkovy_list");
  t.blocks = [
    fields([row("Jméno", "{{customer.name}}"), row("Telefon", "{{customer.phone}}"), row("E-mail", "{{customer.email}}"), row("Adresa", "{{customer.address}}")], "Zákazník"),
    fields(
      [
        row("Zařízení", "{{device.name}}"),
        row("Sériové číslo / IMEI", "{{device.serialOrImei}}"),
        row("Heslo / kód obrazovky", "{{device.passcode}}"),
        row("Příslušenství", "{{device.accessories}}"),
        row("Údaje zařízení", "{{device.fields}}"),
        row("Stav při převzetí", "{{device.condition}}"),
        row("Požadovaná oprava", "{{device.issue}}")
      ],
      "Zařízení"
    ),
    fields([row("Přijato", "{{dates.received}}"), row("Předpokládané dokončení", "{{dates.eta}}"), row("Předpokládaná cena", "{{totals.estimated}}"), row("Způsob vrácení", "{{handoff.return}}")], "Zakázka"),
    text(LEGAL_TEXTS.zakazkovy_list, { size: "small", align: "justify", columns: 2 })
  ];
  t.slots.bottomLeft = [signatureSlot("Zákazník – předání do opravy", "intake")];
  t.slots.bottomCenter = [stampSlot("Za servis převzal")];
  t.slots.bottomRight = [signatureSlot("Zákazník – vyzvednutí z opravy")];
  return t;
}
function zarucniList() {
  const t = base("zarucni_list");
  t.blocks = [
    fields([row("Zákazník", "{{customer.name}}"), row("Telefon", "{{customer.phone}}"), row("Zařízení", "{{device.name}}"), row("Sériové číslo / IMEI", "{{device.serialOrImei}}"), row("Přijato", "{{dates.received}}"), row("Dokončeno", "{{dates.completed}}")], "Zakázka"),
    { id: id("b"), type: "items", title: "Provedené práce", columns: ["name", "total"], showTotal: true, when: "notEmpty" },
    { id: id("b"), type: "warranty", title: "Záruka", when: "notEmpty" },
    text(LEGAL_TEXTS.zarucni_list, { size: "small", align: "justify", columns: 2 })
  ];
  t.slots.bottomLeft = [signatureSlot("Zákazník")];
  t.slots.bottomRight = [stampSlot()];
  return t;
}
function diagnostika() {
  const t = base("diagnosticky_protokol");
  t.blocks = [
    // „Původní zakázka“ jen u protokolu tištěného z reklamace (číslo dokladu je pak číslo reklamace); jinak je řádek prázdný a skryje se.
    fields([row("Zákazník", "{{customer.name}}"), row("Zařízení", "{{device.name}}"), row("Sériové číslo / IMEI", "{{device.serialOrImei}}"), row("Údaje zařízení", "{{device.fields}}"), row("Stav při převzetí", "{{device.condition}}"), row("Přijato", "{{dates.received}}"), row("Diagnostika provedena", "{{dates.diagnosed}}"), row("Původní zakázka", "{{relatedNumber}}")], "Zakázka"),
    text("{{diagnostic}}", { title: "Zjištěný stav a závady", when: "notEmpty" }),
    { id: id("b"), type: "items", title: "Doporučený postup a cena", columns: ["name", "total"], showTotal: true, when: "notEmpty" },
    { id: id("b"), type: "photos", mode: "pages", when: "notEmpty" }
  ];
  t.slots.bottomRight = [stampSlot("Technik")];
  return t;
}
function prijemka() {
  const t = base("prijemka_reklamace");
  t.blocks = [
    fields([row("Jméno", "{{customer.name}}"), row("Telefon", "{{customer.phone}}"), row("E-mail", "{{customer.email}}"), row("Původní zakázka", "{{relatedNumber}}")], "Zákazník"),
    fields([row("Zařízení", "{{device.name}}"), row("Sériové číslo / IMEI", "{{device.serialOrImei}}"), row("Stav při převzetí", "{{device.condition}}"), row("Reklamovaná závada", "{{device.issue}}"), row("Přijato k reklamaci", "{{dates.received}}")], "Reklamace"),
    text(LEGAL_TEXTS.prijemka_reklamace, { size: "small", align: "justify" })
  ];
  t.slots.bottomLeft = [signatureSlot("Zákazník", "intake")];
  t.slots.bottomRight = [signatureSlot("Za servis převzal")];
  return t;
}
function vydejka() {
  const t = base("vydejka_reklamace");
  t.blocks = [
    fields([row("Jméno", "{{customer.name}}"), row("Telefon", "{{customer.phone}}"), row("Zařízení", "{{device.name}}"), row("Sériové číslo / IMEI", "{{device.serialOrImei}}"), row("Přijato k reklamaci", "{{dates.received}}"), row("Vydáno", "{{dates.released}}")], "Reklamace"),
    text("{{note}}", { title: "Výsledek reklamace", when: "notEmpty" }),
    { id: id("b"), type: "items", title: "Provedené úkony", columns: ["name", "total"], showTotal: true, when: "notEmpty" },
    // Záruka a záruční podmínky jako na záručním listu – jen když se v rámci
    // reklamace něco opravovalo. U zamítnuté reklamace bez úkonů by záruka
    // na výdejce neměla na co odkazovat.
    { id: id("b"), type: "warranty", title: "Záruka", when: "notEmpty" },
    text(LEGAL_TEXTS.zarucni_list, { size: "small", align: "justify", columns: 2, when: "hasItems" }),
    text(LEGAL_TEXTS.vydejka_reklamace, { size: "small", align: "justify" })
  ];
  t.slots.bottomLeft = [signatureSlot("Zákazník")];
  t.slots.bottomRight = [stampSlot()];
  return t;
}
function faktura() {
  const t = base("faktura");
  t.blocks = [
    {
      id: id("b"),
      type: "columns",
      left: [fields([row("Název", "{{service.name}}"), row("IČO", "{{service.ico}}"), row("DIČ", "{{service.dic}}"), row("Adresa", "{{service.address}}"), row("E-mail", "{{service.email}}"), row("Telefon", "{{service.phone}}"), row("Zápis", "{{service.registration}}")], "Dodavatel", "table")],
      right: [fields([row("Název", "{{customer.name}}"), row("IČO", "{{customer.ico}}"), row("DIČ", "{{customer.dic}}"), row("Adresa", "{{customer.address}}"), row("E-mail", "{{customer.email}}")], "Odběratel", "table")]
    },
    fields([row("Datum vystavení", "{{dates.issued}}"), row("Datum zdanitelného plnění", "{{dates.taxable}}"), row("Datum splatnosti", "{{dates.due}}"), row("Variabilní symbol", "{{payment.vs}}"), row("Zakázka", "{{relatedNumber}}")]),
    { id: id("b"), type: "items", title: "Položky", columns: ["name", "qty", "unit", "unitPrice", "vatRate", "total"], showTotal: false },
    { id: id("b"), type: "vatSummary" },
    { id: id("b"), type: "payment", title: "Platební údaje", showQr: true },
    text("{{note}}", { size: "small", when: "notEmpty" }),
    spacer(2)
  ];
  t.slots.bottomLeft = [{ id: id("s"), type: "contact" }];
  t.slots.bottomRight = [{ id: id("s"), type: "pageNumber" }];
  return t;
}
function zapujcka() {
  const t = base("smlouva_zapujcka");
  t.blocks = [
    fields([row("Jméno", "{{customer.name}}"), row("Telefon", "{{customer.phone}}"), row("E-mail", "{{customer.email}}"), row("Adresa", "{{customer.address}}")], "Zákazník"),
    fields(
      [
        row("Zařízení", "{{loaner.name}}"),
        row("Sériové číslo / IMEI", "{{loaner.serial}}"),
        row("Příslušenství", "{{loaner.accessories}}"),
        row("Kauce", "{{loaner.deposit}}"),
        row("Půjčeno dne", "{{loaner.lentAt}}"),
        row("Vráceno dne", "{{loaner.returnedAt}}")
      ],
      "Náhradní zařízení"
    ),
    fields([row("Zakázka", "{{number}}"), row("Zařízení v opravě", "{{device.name}}"), row("Předpokládané dokončení", "{{dates.eta}}")], "Souvisí s opravou"),
    text("{{loaner.note}}", { title: "Poznámka", when: "notEmpty" }),
    text(LEGAL_TEXTS.smlouva_zapujcka, { size: "small", align: "justify", columns: 2 }),
    // Věta o kauci jen když nějaká je – bez ní by zněla „proti složené kauci bez kauce“.
    text("Zákazník složil kauci {{loaner.depositText}}; servis je oprávněn započíst proti ní škodu. Kauce se vrací při vrácení nepoškozeného zařízení.", { size: "small", align: "justify", when: "notEmpty" })
  ];
  t.slots.bottomLeft = [signatureSlot("Zákazník – převzetí zařízení")];
  t.slots.bottomCenter = [stampSlot("Za servis")];
  t.slots.bottomRight = [signatureSlot("Zákazník – vrácení zařízení")];
  return t;
}
var BUILDERS = {
  zakazkovy_list: zakazkovyList,
  zarucni_list: zarucniList,
  diagnosticky_protokol: diagnostika,
  prijemka_reklamace: prijemka,
  vydejka_reklamace: vydejka,
  faktura,
  smlouva_zapujcka: zapujcka
};
function defaultTemplate(docType) {
  seq = 0;
  return BUILDERS[docType]();
}
function defaultDocuments() {
  return { schemaVersion: 2, brand: { ...DEFAULT_BRAND }, theme: { ...DEFAULT_THEME }, templates: {} };
}
function templateFor(docs, docType) {
  const t = docs?.templates?.[docType];
  return t ? normalizeTemplate(t) : defaultTemplate(docType);
}
var STARY_ZARUCNI_TEXT = "{{warranty.months}} měsíců";
var NOVY_ZARUCNI_TEXT = "{{warranty.duration}}";
function opravStaryZarucniText(t) {
  const json = JSON.stringify(t);
  if (!json.includes(STARY_ZARUCNI_TEXT)) return t;
  try {
    return JSON.parse(json.split(STARY_ZARUCNI_TEXT).join(NOVY_ZARUCNI_TEXT));
  } catch {
    return t;
  }
}
function normalizeTemplate(vstup) {
  const t = opravStaryZarucniText(vstup);
  const slots = { ...emptySlots() };
  for (const k of Object.keys(slots)) {
    const arr = t.slots?.[k];
    slots[k] = Array.isArray(arr) ? arr.filter((i) => i && typeof i === "object" && typeof i.type === "string" && typeof i.id === "string") : [];
  }
  const fontSize = Number(t.page?.fontSize);
  return {
    schemaVersion: 2,
    docType: t.docType,
    page: {
      margins: { ...DEFAULT_MARGINS, ...t.page?.margins ?? {} },
      fit: t.page?.fit === "auto" ? "auto" : "onePage",
      fontSize: Number.isFinite(fontSize) && fontSize >= 6 && fontSize <= 14 ? fontSize : 10
    },
    slots,
    blocks: Array.isArray(t.blocks) ? t.blocks.filter((b) => b && typeof b === "object" && typeof b.type === "string" && typeof b.id === "string") : []
  };
}
function normalizeDocuments(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const templates = {};
  for (const [k, v] of Object.entries(d.templates ?? {})) {
    if (v && typeof v === "object") templates[k] = normalizeTemplate({ ...v, docType: k });
  }
  const theme = { ...DEFAULT_THEME, ...d.theme ?? {} };
  if (!["modern", "plain", "form"].includes(theme.style)) theme.style = "modern";
  if (!/^#[0-9a-fA-F]{6}$/.test(theme.accent)) theme.accent = DEFAULT_THEME.accent;
  return {
    schemaVersion: 2,
    brand: { ...DEFAULT_BRAND, ...d.brand ?? {} },
    theme,
    templates
  };
}

// node_modules/qrcode-generator/dist/qrcode.mjs
var qrcode = function(typeNumber, errorCorrectionLevel) {
  const PAD0 = 236;
  const PAD1 = 17;
  let _typeNumber = typeNumber;
  const _errorCorrectionLevel = QRErrorCorrectionLevel[errorCorrectionLevel];
  let _modules = null;
  let _moduleCount = 0;
  let _dataCache = null;
  const _dataList = [];
  const _this = {};
  const makeImpl = function(test, maskPattern) {
    _moduleCount = _typeNumber * 4 + 17;
    _modules = (function(moduleCount) {
      const modules = new Array(moduleCount);
      for (let row2 = 0; row2 < moduleCount; row2 += 1) {
        modules[row2] = new Array(moduleCount);
        for (let col = 0; col < moduleCount; col += 1) {
          modules[row2][col] = null;
        }
      }
      return modules;
    })(_moduleCount);
    setupPositionProbePattern(0, 0);
    setupPositionProbePattern(_moduleCount - 7, 0);
    setupPositionProbePattern(0, _moduleCount - 7);
    setupPositionAdjustPattern();
    setupTimingPattern();
    setupTypeInfo(test, maskPattern);
    if (_typeNumber >= 7) {
      setupTypeNumber(test);
    }
    if (_dataCache == null) {
      _dataCache = createData(_typeNumber, _errorCorrectionLevel, _dataList);
    }
    mapData(_dataCache, maskPattern);
  };
  const setupPositionProbePattern = function(row2, col) {
    for (let r = -1; r <= 7; r += 1) {
      if (row2 + r <= -1 || _moduleCount <= row2 + r) continue;
      for (let c = -1; c <= 7; c += 1) {
        if (col + c <= -1 || _moduleCount <= col + c) continue;
        if (0 <= r && r <= 6 && (c == 0 || c == 6) || 0 <= c && c <= 6 && (r == 0 || r == 6) || 2 <= r && r <= 4 && 2 <= c && c <= 4) {
          _modules[row2 + r][col + c] = true;
        } else {
          _modules[row2 + r][col + c] = false;
        }
      }
    }
  };
  const getBestMaskPattern = function() {
    let minLostPoint = 0;
    let pattern = 0;
    for (let i = 0; i < 8; i += 1) {
      makeImpl(true, i);
      const lostPoint = QRUtil.getLostPoint(_this);
      if (i == 0 || minLostPoint > lostPoint) {
        minLostPoint = lostPoint;
        pattern = i;
      }
    }
    return pattern;
  };
  const setupTimingPattern = function() {
    for (let r = 8; r < _moduleCount - 8; r += 1) {
      if (_modules[r][6] != null) {
        continue;
      }
      _modules[r][6] = r % 2 == 0;
    }
    for (let c = 8; c < _moduleCount - 8; c += 1) {
      if (_modules[6][c] != null) {
        continue;
      }
      _modules[6][c] = c % 2 == 0;
    }
  };
  const setupPositionAdjustPattern = function() {
    const pos = QRUtil.getPatternPosition(_typeNumber);
    for (let i = 0; i < pos.length; i += 1) {
      for (let j = 0; j < pos.length; j += 1) {
        const row2 = pos[i];
        const col = pos[j];
        if (_modules[row2][col] != null) {
          continue;
        }
        for (let r = -2; r <= 2; r += 1) {
          for (let c = -2; c <= 2; c += 1) {
            if (r == -2 || r == 2 || c == -2 || c == 2 || r == 0 && c == 0) {
              _modules[row2 + r][col + c] = true;
            } else {
              _modules[row2 + r][col + c] = false;
            }
          }
        }
      }
    }
  };
  const setupTypeNumber = function(test) {
    const bits = QRUtil.getBCHTypeNumber(_typeNumber);
    for (let i = 0; i < 18; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      _modules[Math.floor(i / 3)][i % 3 + _moduleCount - 8 - 3] = mod;
    }
    for (let i = 0; i < 18; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      _modules[i % 3 + _moduleCount - 8 - 3][Math.floor(i / 3)] = mod;
    }
  };
  const setupTypeInfo = function(test, maskPattern) {
    const data = _errorCorrectionLevel << 3 | maskPattern;
    const bits = QRUtil.getBCHTypeInfo(data);
    for (let i = 0; i < 15; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      if (i < 6) {
        _modules[i][8] = mod;
      } else if (i < 8) {
        _modules[i + 1][8] = mod;
      } else {
        _modules[_moduleCount - 15 + i][8] = mod;
      }
    }
    for (let i = 0; i < 15; i += 1) {
      const mod = !test && (bits >> i & 1) == 1;
      if (i < 8) {
        _modules[8][_moduleCount - i - 1] = mod;
      } else if (i < 9) {
        _modules[8][15 - i - 1 + 1] = mod;
      } else {
        _modules[8][15 - i - 1] = mod;
      }
    }
    _modules[_moduleCount - 8][8] = !test;
  };
  const mapData = function(data, maskPattern) {
    let inc = -1;
    let row2 = _moduleCount - 1;
    let bitIndex = 7;
    let byteIndex = 0;
    const maskFunc = QRUtil.getMaskFunction(maskPattern);
    for (let col = _moduleCount - 1; col > 0; col -= 2) {
      if (col == 6) col -= 1;
      while (true) {
        for (let c = 0; c < 2; c += 1) {
          if (_modules[row2][col - c] == null) {
            let dark = false;
            if (byteIndex < data.length) {
              dark = (data[byteIndex] >>> bitIndex & 1) == 1;
            }
            const mask = maskFunc(row2, col - c);
            if (mask) {
              dark = !dark;
            }
            _modules[row2][col - c] = dark;
            bitIndex -= 1;
            if (bitIndex == -1) {
              byteIndex += 1;
              bitIndex = 7;
            }
          }
        }
        row2 += inc;
        if (row2 < 0 || _moduleCount <= row2) {
          row2 -= inc;
          inc = -inc;
          break;
        }
      }
    }
  };
  const createBytes = function(buffer, rsBlocks) {
    let offset = 0;
    let maxDcCount = 0;
    let maxEcCount = 0;
    const dcdata = new Array(rsBlocks.length);
    const ecdata = new Array(rsBlocks.length);
    for (let r = 0; r < rsBlocks.length; r += 1) {
      const dcCount = rsBlocks[r].dataCount;
      const ecCount = rsBlocks[r].totalCount - dcCount;
      maxDcCount = Math.max(maxDcCount, dcCount);
      maxEcCount = Math.max(maxEcCount, ecCount);
      dcdata[r] = new Array(dcCount);
      for (let i = 0; i < dcdata[r].length; i += 1) {
        dcdata[r][i] = 255 & buffer.getBuffer()[i + offset];
      }
      offset += dcCount;
      const rsPoly = QRUtil.getErrorCorrectPolynomial(ecCount);
      const rawPoly = qrPolynomial(dcdata[r], rsPoly.getLength() - 1);
      const modPoly = rawPoly.mod(rsPoly);
      ecdata[r] = new Array(rsPoly.getLength() - 1);
      for (let i = 0; i < ecdata[r].length; i += 1) {
        const modIndex = i + modPoly.getLength() - ecdata[r].length;
        ecdata[r][i] = modIndex >= 0 ? modPoly.getAt(modIndex) : 0;
      }
    }
    let totalCodeCount = 0;
    for (let i = 0; i < rsBlocks.length; i += 1) {
      totalCodeCount += rsBlocks[i].totalCount;
    }
    const data = new Array(totalCodeCount);
    let index = 0;
    for (let i = 0; i < maxDcCount; i += 1) {
      for (let r = 0; r < rsBlocks.length; r += 1) {
        if (i < dcdata[r].length) {
          data[index] = dcdata[r][i];
          index += 1;
        }
      }
    }
    for (let i = 0; i < maxEcCount; i += 1) {
      for (let r = 0; r < rsBlocks.length; r += 1) {
        if (i < ecdata[r].length) {
          data[index] = ecdata[r][i];
          index += 1;
        }
      }
    }
    return data;
  };
  const createData = function(typeNumber2, errorCorrectionLevel2, dataList) {
    const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, errorCorrectionLevel2);
    const buffer = qrBitBuffer();
    for (let i = 0; i < dataList.length; i += 1) {
      const data = dataList[i];
      buffer.put(data.getMode(), 4);
      buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
      data.write(buffer);
    }
    let totalDataCount = 0;
    for (let i = 0; i < rsBlocks.length; i += 1) {
      totalDataCount += rsBlocks[i].dataCount;
    }
    if (buffer.getLengthInBits() > totalDataCount * 8) {
      throw "code length overflow. (" + buffer.getLengthInBits() + ">" + totalDataCount * 8 + ")";
    }
    if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
      buffer.put(0, 4);
    }
    while (buffer.getLengthInBits() % 8 != 0) {
      buffer.putBit(false);
    }
    while (true) {
      if (buffer.getLengthInBits() >= totalDataCount * 8) {
        break;
      }
      buffer.put(PAD0, 8);
      if (buffer.getLengthInBits() >= totalDataCount * 8) {
        break;
      }
      buffer.put(PAD1, 8);
    }
    return createBytes(buffer, rsBlocks);
  };
  _this.addData = function(data, mode) {
    mode = mode || "Byte";
    let newData = null;
    switch (mode) {
      case "Numeric":
        newData = qrNumber(data);
        break;
      case "Alphanumeric":
        newData = qrAlphaNum(data);
        break;
      case "Byte":
        newData = qr8BitByte(data);
        break;
      case "Kanji":
        newData = qrKanji(data);
        break;
      default:
        throw "mode:" + mode;
    }
    _dataList.push(newData);
    _dataCache = null;
  };
  _this.isDark = function(row2, col) {
    if (row2 < 0 || _moduleCount <= row2 || col < 0 || _moduleCount <= col) {
      throw row2 + "," + col;
    }
    return _modules[row2][col];
  };
  _this.getModuleCount = function() {
    return _moduleCount;
  };
  _this.make = function() {
    if (_typeNumber < 1) {
      let typeNumber2 = 1;
      for (; typeNumber2 < 40; typeNumber2++) {
        const rsBlocks = QRRSBlock.getRSBlocks(typeNumber2, _errorCorrectionLevel);
        const buffer = qrBitBuffer();
        for (let i = 0; i < _dataList.length; i++) {
          const data = _dataList[i];
          buffer.put(data.getMode(), 4);
          buffer.put(data.getLength(), QRUtil.getLengthInBits(data.getMode(), typeNumber2));
          data.write(buffer);
        }
        let totalDataCount = 0;
        for (let i = 0; i < rsBlocks.length; i++) {
          totalDataCount += rsBlocks[i].dataCount;
        }
        if (buffer.getLengthInBits() <= totalDataCount * 8) {
          break;
        }
      }
      _typeNumber = typeNumber2;
    }
    makeImpl(false, getBestMaskPattern());
  };
  _this.createTableTag = function(cellSize, margin) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    let qrHtml = "";
    qrHtml += '<table style="';
    qrHtml += " border-width: 0px; border-style: none;";
    qrHtml += " border-collapse: collapse;";
    qrHtml += " padding: 0px; margin: " + margin + "px;";
    qrHtml += '">';
    qrHtml += "<tbody>";
    for (let r = 0; r < _this.getModuleCount(); r += 1) {
      qrHtml += "<tr>";
      for (let c = 0; c < _this.getModuleCount(); c += 1) {
        qrHtml += '<td style="';
        qrHtml += " border-width: 0px; border-style: none;";
        qrHtml += " border-collapse: collapse;";
        qrHtml += " padding: 0px; margin: 0px;";
        qrHtml += " width: " + cellSize + "px;";
        qrHtml += " height: " + cellSize + "px;";
        qrHtml += " background-color: ";
        qrHtml += _this.isDark(r, c) ? "#000000" : "#ffffff";
        qrHtml += ";";
        qrHtml += '"/>';
      }
      qrHtml += "</tr>";
    }
    qrHtml += "</tbody>";
    qrHtml += "</table>";
    return qrHtml;
  };
  _this.createSvgTag = function(cellSize, margin, alt, title) {
    let opts = {};
    if (typeof arguments[0] == "object") {
      opts = arguments[0];
      cellSize = opts.cellSize;
      margin = opts.margin;
      alt = opts.alt;
      title = opts.title;
    }
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    alt = typeof alt === "string" ? { text: alt } : alt || {};
    alt.text = alt.text || null;
    alt.id = alt.text ? alt.id || "qrcode-description" : null;
    title = typeof title === "string" ? { text: title } : title || {};
    title.text = title.text || null;
    title.id = title.text ? title.id || "qrcode-title" : null;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    let c, mc, r, mr, qrSvg = "", rect;
    rect = "l" + cellSize + ",0 0," + cellSize + " -" + cellSize + ",0 0,-" + cellSize + "z ";
    qrSvg += '<svg version="1.1" xmlns="http://www.w3.org/2000/svg"';
    qrSvg += !opts.scalable ? ' width="' + size + 'px" height="' + size + 'px"' : "";
    qrSvg += ' viewBox="0 0 ' + size + " " + size + '" ';
    qrSvg += ' preserveAspectRatio="xMinYMin meet"';
    qrSvg += title.text || alt.text ? ' role="img" aria-labelledby="' + escapeXml([title.id, alt.id].join(" ").trim()) + '"' : "";
    qrSvg += ">";
    qrSvg += title.text ? '<title id="' + escapeXml(title.id) + '">' + escapeXml(title.text) + "</title>" : "";
    qrSvg += alt.text ? '<description id="' + escapeXml(alt.id) + '">' + escapeXml(alt.text) + "</description>" : "";
    qrSvg += '<rect width="100%" height="100%" fill="white" cx="0" cy="0"/>';
    qrSvg += '<path d="';
    for (r = 0; r < _this.getModuleCount(); r += 1) {
      mr = r * cellSize + margin;
      for (c = 0; c < _this.getModuleCount(); c += 1) {
        if (_this.isDark(r, c)) {
          mc = c * cellSize + margin;
          qrSvg += "M" + mc + "," + mr + rect;
        }
      }
    }
    qrSvg += '" stroke="transparent" fill="black"/>';
    qrSvg += "</svg>";
    return qrSvg;
  };
  _this.createDataURL = function(cellSize, margin) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    return createDataURL(size, size, function(x, y) {
      if (min <= x && x < max && min <= y && y < max) {
        const c = Math.floor((x - min) / cellSize);
        const r = Math.floor((y - min) / cellSize);
        return _this.isDark(r, c) ? 0 : 1;
      } else {
        return 1;
      }
    });
  };
  _this.createImgTag = function(cellSize, margin, alt) {
    cellSize = cellSize || 2;
    margin = typeof margin == "undefined" ? cellSize * 4 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    let img = "";
    img += "<img";
    img += ' src="';
    img += _this.createDataURL(cellSize, margin);
    img += '"';
    img += ' width="';
    img += size;
    img += '"';
    img += ' height="';
    img += size;
    img += '"';
    if (alt) {
      img += ' alt="';
      img += escapeXml(alt);
      img += '"';
    }
    img += "/>";
    return img;
  };
  const escapeXml = function(s) {
    let escaped = "";
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charAt(i);
      switch (c) {
        case "<":
          escaped += "&lt;";
          break;
        case ">":
          escaped += "&gt;";
          break;
        case "&":
          escaped += "&amp;";
          break;
        case '"':
          escaped += "&quot;";
          break;
        default:
          escaped += c;
          break;
      }
    }
    return escaped;
  };
  const _createHalfASCII = function(margin) {
    const cellSize = 1;
    margin = typeof margin == "undefined" ? cellSize * 2 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    let y, x, r1, r2, p;
    const blocks = {
      "██": "█",
      "█ ": "▀",
      " █": "▄",
      "  ": " "
    };
    const blocksLastLineNoMargin = {
      "██": "▀",
      "█ ": "▀",
      " █": " ",
      "  ": " "
    };
    let ascii = "";
    for (y = 0; y < size; y += 2) {
      r1 = Math.floor((y - min) / cellSize);
      r2 = Math.floor((y + 1 - min) / cellSize);
      for (x = 0; x < size; x += 1) {
        p = "█";
        if (min <= x && x < max && min <= y && y < max && _this.isDark(r1, Math.floor((x - min) / cellSize))) {
          p = " ";
        }
        if (min <= x && x < max && min <= y + 1 && y + 1 < max && _this.isDark(r2, Math.floor((x - min) / cellSize))) {
          p += " ";
        } else {
          p += "█";
        }
        ascii += margin < 1 && y + 1 >= max ? blocksLastLineNoMargin[p] : blocks[p];
      }
      ascii += "\n";
    }
    if (size % 2 && margin > 0) {
      return ascii.substring(0, ascii.length - size - 1) + Array(size + 1).join("▀");
    }
    return ascii.substring(0, ascii.length - 1);
  };
  _this.createASCII = function(cellSize, margin) {
    cellSize = cellSize || 1;
    if (cellSize < 2) {
      return _createHalfASCII(margin);
    }
    cellSize -= 1;
    margin = typeof margin == "undefined" ? cellSize * 2 : margin;
    const size = _this.getModuleCount() * cellSize + margin * 2;
    const min = margin;
    const max = size - margin;
    let y, x, r, p;
    const white = Array(cellSize + 1).join("██");
    const black = Array(cellSize + 1).join("  ");
    let ascii = "";
    let line = "";
    for (y = 0; y < size; y += 1) {
      r = Math.floor((y - min) / cellSize);
      line = "";
      for (x = 0; x < size; x += 1) {
        p = 1;
        if (min <= x && x < max && min <= y && y < max && _this.isDark(r, Math.floor((x - min) / cellSize))) {
          p = 0;
        }
        line += p ? white : black;
      }
      for (r = 0; r < cellSize; r += 1) {
        ascii += line + "\n";
      }
    }
    return ascii.substring(0, ascii.length - 1);
  };
  _this.renderTo2dContext = function(context, cellSize) {
    cellSize = cellSize || 2;
    const length = _this.getModuleCount();
    for (let row2 = 0; row2 < length; row2++) {
      for (let col = 0; col < length; col++) {
        context.fillStyle = _this.isDark(row2, col) ? "black" : "white";
        context.fillRect(col * cellSize, row2 * cellSize, cellSize, cellSize);
      }
    }
  };
  return _this;
};
qrcode.stringToBytes = function(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    bytes.push(c & 255);
  }
  return bytes;
};
qrcode.createStringToBytes = function(unicodeData, numChars) {
  const unicodeMap = (function() {
    const bin = base64DecodeInputStream(unicodeData);
    const read = function() {
      const b = bin.read();
      if (b == -1) throw "eof";
      return b;
    };
    let count = 0;
    const unicodeMap2 = {};
    while (true) {
      const b0 = bin.read();
      if (b0 == -1) break;
      const b1 = read();
      const b2 = read();
      const b3 = read();
      const k = String.fromCharCode(b0 << 8 | b1);
      const v = b2 << 8 | b3;
      unicodeMap2[k] = v;
      count += 1;
    }
    if (count != numChars) {
      throw count + " != " + numChars;
    }
    return unicodeMap2;
  })();
  const unknownChar = "?".charCodeAt(0);
  return function(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c < 128) {
        bytes.push(c);
      } else {
        const b = unicodeMap[s.charAt(i)];
        if (typeof b == "number") {
          if ((b & 255) == b) {
            bytes.push(b);
          } else {
            bytes.push(b >>> 8);
            bytes.push(b & 255);
          }
        } else {
          bytes.push(unknownChar);
        }
      }
    }
    return bytes;
  };
};
var QRMode = {
  MODE_NUMBER: 1 << 0,
  MODE_ALPHA_NUM: 1 << 1,
  MODE_8BIT_BYTE: 1 << 2,
  MODE_KANJI: 1 << 3
};
var QRErrorCorrectionLevel = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2
};
var QRMaskPattern = {
  PATTERN000: 0,
  PATTERN001: 1,
  PATTERN010: 2,
  PATTERN011: 3,
  PATTERN100: 4,
  PATTERN101: 5,
  PATTERN110: 6,
  PATTERN111: 7
};
var QRUtil = (function() {
  const PATTERN_POSITION_TABLE = [
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
    [6, 28, 50, 72, 94],
    [6, 26, 50, 74, 98],
    [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110],
    [6, 30, 58, 86, 114],
    [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122],
    [6, 30, 54, 78, 102, 126],
    [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134],
    [6, 34, 60, 86, 112, 138],
    [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150],
    [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158],
    [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166],
    [6, 30, 58, 86, 114, 142, 170]
  ];
  const G15 = 1 << 10 | 1 << 8 | 1 << 5 | 1 << 4 | 1 << 2 | 1 << 1 | 1 << 0;
  const G18 = 1 << 12 | 1 << 11 | 1 << 10 | 1 << 9 | 1 << 8 | 1 << 5 | 1 << 2 | 1 << 0;
  const G15_MASK = 1 << 14 | 1 << 12 | 1 << 10 | 1 << 4 | 1 << 1;
  const _this = {};
  const getBCHDigit = function(data) {
    let digit = 0;
    while (data != 0) {
      digit += 1;
      data >>>= 1;
    }
    return digit;
  };
  _this.getBCHTypeInfo = function(data) {
    let d = data << 10;
    while (getBCHDigit(d) - getBCHDigit(G15) >= 0) {
      d ^= G15 << getBCHDigit(d) - getBCHDigit(G15);
    }
    return (data << 10 | d) ^ G15_MASK;
  };
  _this.getBCHTypeNumber = function(data) {
    let d = data << 12;
    while (getBCHDigit(d) - getBCHDigit(G18) >= 0) {
      d ^= G18 << getBCHDigit(d) - getBCHDigit(G18);
    }
    return data << 12 | d;
  };
  _this.getPatternPosition = function(typeNumber) {
    return PATTERN_POSITION_TABLE[typeNumber - 1];
  };
  _this.getMaskFunction = function(maskPattern) {
    switch (maskPattern) {
      case QRMaskPattern.PATTERN000:
        return function(i, j) {
          return (i + j) % 2 == 0;
        };
      case QRMaskPattern.PATTERN001:
        return function(i, j) {
          return i % 2 == 0;
        };
      case QRMaskPattern.PATTERN010:
        return function(i, j) {
          return j % 3 == 0;
        };
      case QRMaskPattern.PATTERN011:
        return function(i, j) {
          return (i + j) % 3 == 0;
        };
      case QRMaskPattern.PATTERN100:
        return function(i, j) {
          return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 == 0;
        };
      case QRMaskPattern.PATTERN101:
        return function(i, j) {
          return i * j % 2 + i * j % 3 == 0;
        };
      case QRMaskPattern.PATTERN110:
        return function(i, j) {
          return (i * j % 2 + i * j % 3) % 2 == 0;
        };
      case QRMaskPattern.PATTERN111:
        return function(i, j) {
          return (i * j % 3 + (i + j) % 2) % 2 == 0;
        };
      default:
        throw "bad maskPattern:" + maskPattern;
    }
  };
  _this.getErrorCorrectPolynomial = function(errorCorrectLength) {
    let a = qrPolynomial([1], 0);
    for (let i = 0; i < errorCorrectLength; i += 1) {
      a = a.multiply(qrPolynomial([1, QRMath.gexp(i)], 0));
    }
    return a;
  };
  _this.getLengthInBits = function(mode, type) {
    if (1 <= type && type < 10) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 10;
        case QRMode.MODE_ALPHA_NUM:
          return 9;
        case QRMode.MODE_8BIT_BYTE:
          return 8;
        case QRMode.MODE_KANJI:
          return 8;
        default:
          throw "mode:" + mode;
      }
    } else if (type < 27) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 12;
        case QRMode.MODE_ALPHA_NUM:
          return 11;
        case QRMode.MODE_8BIT_BYTE:
          return 16;
        case QRMode.MODE_KANJI:
          return 10;
        default:
          throw "mode:" + mode;
      }
    } else if (type < 41) {
      switch (mode) {
        case QRMode.MODE_NUMBER:
          return 14;
        case QRMode.MODE_ALPHA_NUM:
          return 13;
        case QRMode.MODE_8BIT_BYTE:
          return 16;
        case QRMode.MODE_KANJI:
          return 12;
        default:
          throw "mode:" + mode;
      }
    } else {
      throw "type:" + type;
    }
  };
  _this.getLostPoint = function(qrcode2) {
    const moduleCount = qrcode2.getModuleCount();
    let lostPoint = 0;
    for (let row2 = 0; row2 < moduleCount; row2 += 1) {
      for (let col = 0; col < moduleCount; col += 1) {
        let sameCount = 0;
        const dark = qrcode2.isDark(row2, col);
        for (let r = -1; r <= 1; r += 1) {
          if (row2 + r < 0 || moduleCount <= row2 + r) {
            continue;
          }
          for (let c = -1; c <= 1; c += 1) {
            if (col + c < 0 || moduleCount <= col + c) {
              continue;
            }
            if (r == 0 && c == 0) {
              continue;
            }
            if (dark == qrcode2.isDark(row2 + r, col + c)) {
              sameCount += 1;
            }
          }
        }
        if (sameCount > 5) {
          lostPoint += 3 + sameCount - 5;
        }
      }
    }
    ;
    for (let row2 = 0; row2 < moduleCount - 1; row2 += 1) {
      for (let col = 0; col < moduleCount - 1; col += 1) {
        let count = 0;
        if (qrcode2.isDark(row2, col)) count += 1;
        if (qrcode2.isDark(row2 + 1, col)) count += 1;
        if (qrcode2.isDark(row2, col + 1)) count += 1;
        if (qrcode2.isDark(row2 + 1, col + 1)) count += 1;
        if (count == 0 || count == 4) {
          lostPoint += 3;
        }
      }
    }
    for (let row2 = 0; row2 < moduleCount; row2 += 1) {
      for (let col = 0; col < moduleCount - 6; col += 1) {
        if (qrcode2.isDark(row2, col) && !qrcode2.isDark(row2, col + 1) && qrcode2.isDark(row2, col + 2) && qrcode2.isDark(row2, col + 3) && qrcode2.isDark(row2, col + 4) && !qrcode2.isDark(row2, col + 5) && qrcode2.isDark(row2, col + 6)) {
          lostPoint += 40;
        }
      }
    }
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row2 = 0; row2 < moduleCount - 6; row2 += 1) {
        if (qrcode2.isDark(row2, col) && !qrcode2.isDark(row2 + 1, col) && qrcode2.isDark(row2 + 2, col) && qrcode2.isDark(row2 + 3, col) && qrcode2.isDark(row2 + 4, col) && !qrcode2.isDark(row2 + 5, col) && qrcode2.isDark(row2 + 6, col)) {
          lostPoint += 40;
        }
      }
    }
    let darkCount = 0;
    for (let col = 0; col < moduleCount; col += 1) {
      for (let row2 = 0; row2 < moduleCount; row2 += 1) {
        if (qrcode2.isDark(row2, col)) {
          darkCount += 1;
        }
      }
    }
    const ratio = Math.abs(100 * darkCount / moduleCount / moduleCount - 50) / 5;
    lostPoint += ratio * 10;
    return lostPoint;
  };
  return _this;
})();
var QRMath = (function() {
  const EXP_TABLE = new Array(256);
  const LOG_TABLE = new Array(256);
  for (let i = 0; i < 8; i += 1) {
    EXP_TABLE[i] = 1 << i;
  }
  for (let i = 8; i < 256; i += 1) {
    EXP_TABLE[i] = EXP_TABLE[i - 4] ^ EXP_TABLE[i - 5] ^ EXP_TABLE[i - 6] ^ EXP_TABLE[i - 8];
  }
  for (let i = 0; i < 255; i += 1) {
    LOG_TABLE[EXP_TABLE[i]] = i;
  }
  const _this = {};
  _this.glog = function(n) {
    if (n < 1) {
      throw "glog(" + n + ")";
    }
    return LOG_TABLE[n];
  };
  _this.gexp = function(n) {
    while (n < 0) {
      n += 255;
    }
    while (n >= 256) {
      n -= 255;
    }
    return EXP_TABLE[n];
  };
  return _this;
})();
var qrPolynomial = function(num, shift) {
  if (typeof num.length == "undefined") {
    throw num.length + "/" + shift;
  }
  const _num = (function() {
    let offset = 0;
    while (offset < num.length && num[offset] == 0) {
      offset += 1;
    }
    const _num2 = new Array(num.length - offset + shift);
    for (let i = 0; i < num.length - offset; i += 1) {
      _num2[i] = num[i + offset];
    }
    return _num2;
  })();
  const _this = {};
  _this.getAt = function(index) {
    return _num[index];
  };
  _this.getLength = function() {
    return _num.length;
  };
  _this.multiply = function(e) {
    const num2 = new Array(_this.getLength() + e.getLength() - 1);
    for (let i = 0; i < _this.getLength(); i += 1) {
      for (let j = 0; j < e.getLength(); j += 1) {
        num2[i + j] ^= QRMath.gexp(QRMath.glog(_this.getAt(i)) + QRMath.glog(e.getAt(j)));
      }
    }
    return qrPolynomial(num2, 0);
  };
  _this.mod = function(e) {
    if (_this.getLength() - e.getLength() < 0) {
      return _this;
    }
    const ratio = QRMath.glog(_this.getAt(0)) - QRMath.glog(e.getAt(0));
    const num2 = new Array(_this.getLength());
    for (let i = 0; i < _this.getLength(); i += 1) {
      num2[i] = _this.getAt(i);
    }
    for (let i = 0; i < e.getLength(); i += 1) {
      num2[i] ^= QRMath.gexp(QRMath.glog(e.getAt(i)) + ratio);
    }
    return qrPolynomial(num2, 0).mod(e);
  };
  return _this;
};
var QRRSBlock = (function() {
  const RS_BLOCK_TABLE = [
    // L
    // M
    // Q
    // H
    // 1
    [1, 26, 19],
    [1, 26, 16],
    [1, 26, 13],
    [1, 26, 9],
    // 2
    [1, 44, 34],
    [1, 44, 28],
    [1, 44, 22],
    [1, 44, 16],
    // 3
    [1, 70, 55],
    [1, 70, 44],
    [2, 35, 17],
    [2, 35, 13],
    // 4
    [1, 100, 80],
    [2, 50, 32],
    [2, 50, 24],
    [4, 25, 9],
    // 5
    [1, 134, 108],
    [2, 67, 43],
    [2, 33, 15, 2, 34, 16],
    [2, 33, 11, 2, 34, 12],
    // 6
    [2, 86, 68],
    [4, 43, 27],
    [4, 43, 19],
    [4, 43, 15],
    // 7
    [2, 98, 78],
    [4, 49, 31],
    [2, 32, 14, 4, 33, 15],
    [4, 39, 13, 1, 40, 14],
    // 8
    [2, 121, 97],
    [2, 60, 38, 2, 61, 39],
    [4, 40, 18, 2, 41, 19],
    [4, 40, 14, 2, 41, 15],
    // 9
    [2, 146, 116],
    [3, 58, 36, 2, 59, 37],
    [4, 36, 16, 4, 37, 17],
    [4, 36, 12, 4, 37, 13],
    // 10
    [2, 86, 68, 2, 87, 69],
    [4, 69, 43, 1, 70, 44],
    [6, 43, 19, 2, 44, 20],
    [6, 43, 15, 2, 44, 16],
    // 11
    [4, 101, 81],
    [1, 80, 50, 4, 81, 51],
    [4, 50, 22, 4, 51, 23],
    [3, 36, 12, 8, 37, 13],
    // 12
    [2, 116, 92, 2, 117, 93],
    [6, 58, 36, 2, 59, 37],
    [4, 46, 20, 6, 47, 21],
    [7, 42, 14, 4, 43, 15],
    // 13
    [4, 133, 107],
    [8, 59, 37, 1, 60, 38],
    [8, 44, 20, 4, 45, 21],
    [12, 33, 11, 4, 34, 12],
    // 14
    [3, 145, 115, 1, 146, 116],
    [4, 64, 40, 5, 65, 41],
    [11, 36, 16, 5, 37, 17],
    [11, 36, 12, 5, 37, 13],
    // 15
    [5, 109, 87, 1, 110, 88],
    [5, 65, 41, 5, 66, 42],
    [5, 54, 24, 7, 55, 25],
    [11, 36, 12, 7, 37, 13],
    // 16
    [5, 122, 98, 1, 123, 99],
    [7, 73, 45, 3, 74, 46],
    [15, 43, 19, 2, 44, 20],
    [3, 45, 15, 13, 46, 16],
    // 17
    [1, 135, 107, 5, 136, 108],
    [10, 74, 46, 1, 75, 47],
    [1, 50, 22, 15, 51, 23],
    [2, 42, 14, 17, 43, 15],
    // 18
    [5, 150, 120, 1, 151, 121],
    [9, 69, 43, 4, 70, 44],
    [17, 50, 22, 1, 51, 23],
    [2, 42, 14, 19, 43, 15],
    // 19
    [3, 141, 113, 4, 142, 114],
    [3, 70, 44, 11, 71, 45],
    [17, 47, 21, 4, 48, 22],
    [9, 39, 13, 16, 40, 14],
    // 20
    [3, 135, 107, 5, 136, 108],
    [3, 67, 41, 13, 68, 42],
    [15, 54, 24, 5, 55, 25],
    [15, 43, 15, 10, 44, 16],
    // 21
    [4, 144, 116, 4, 145, 117],
    [17, 68, 42],
    [17, 50, 22, 6, 51, 23],
    [19, 46, 16, 6, 47, 17],
    // 22
    [2, 139, 111, 7, 140, 112],
    [17, 74, 46],
    [7, 54, 24, 16, 55, 25],
    [34, 37, 13],
    // 23
    [4, 151, 121, 5, 152, 122],
    [4, 75, 47, 14, 76, 48],
    [11, 54, 24, 14, 55, 25],
    [16, 45, 15, 14, 46, 16],
    // 24
    [6, 147, 117, 4, 148, 118],
    [6, 73, 45, 14, 74, 46],
    [11, 54, 24, 16, 55, 25],
    [30, 46, 16, 2, 47, 17],
    // 25
    [8, 132, 106, 4, 133, 107],
    [8, 75, 47, 13, 76, 48],
    [7, 54, 24, 22, 55, 25],
    [22, 45, 15, 13, 46, 16],
    // 26
    [10, 142, 114, 2, 143, 115],
    [19, 74, 46, 4, 75, 47],
    [28, 50, 22, 6, 51, 23],
    [33, 46, 16, 4, 47, 17],
    // 27
    [8, 152, 122, 4, 153, 123],
    [22, 73, 45, 3, 74, 46],
    [8, 53, 23, 26, 54, 24],
    [12, 45, 15, 28, 46, 16],
    // 28
    [3, 147, 117, 10, 148, 118],
    [3, 73, 45, 23, 74, 46],
    [4, 54, 24, 31, 55, 25],
    [11, 45, 15, 31, 46, 16],
    // 29
    [7, 146, 116, 7, 147, 117],
    [21, 73, 45, 7, 74, 46],
    [1, 53, 23, 37, 54, 24],
    [19, 45, 15, 26, 46, 16],
    // 30
    [5, 145, 115, 10, 146, 116],
    [19, 75, 47, 10, 76, 48],
    [15, 54, 24, 25, 55, 25],
    [23, 45, 15, 25, 46, 16],
    // 31
    [13, 145, 115, 3, 146, 116],
    [2, 74, 46, 29, 75, 47],
    [42, 54, 24, 1, 55, 25],
    [23, 45, 15, 28, 46, 16],
    // 32
    [17, 145, 115],
    [10, 74, 46, 23, 75, 47],
    [10, 54, 24, 35, 55, 25],
    [19, 45, 15, 35, 46, 16],
    // 33
    [17, 145, 115, 1, 146, 116],
    [14, 74, 46, 21, 75, 47],
    [29, 54, 24, 19, 55, 25],
    [11, 45, 15, 46, 46, 16],
    // 34
    [13, 145, 115, 6, 146, 116],
    [14, 74, 46, 23, 75, 47],
    [44, 54, 24, 7, 55, 25],
    [59, 46, 16, 1, 47, 17],
    // 35
    [12, 151, 121, 7, 152, 122],
    [12, 75, 47, 26, 76, 48],
    [39, 54, 24, 14, 55, 25],
    [22, 45, 15, 41, 46, 16],
    // 36
    [6, 151, 121, 14, 152, 122],
    [6, 75, 47, 34, 76, 48],
    [46, 54, 24, 10, 55, 25],
    [2, 45, 15, 64, 46, 16],
    // 37
    [17, 152, 122, 4, 153, 123],
    [29, 74, 46, 14, 75, 47],
    [49, 54, 24, 10, 55, 25],
    [24, 45, 15, 46, 46, 16],
    // 38
    [4, 152, 122, 18, 153, 123],
    [13, 74, 46, 32, 75, 47],
    [48, 54, 24, 14, 55, 25],
    [42, 45, 15, 32, 46, 16],
    // 39
    [20, 147, 117, 4, 148, 118],
    [40, 75, 47, 7, 76, 48],
    [43, 54, 24, 22, 55, 25],
    [10, 45, 15, 67, 46, 16],
    // 40
    [19, 148, 118, 6, 149, 119],
    [18, 75, 47, 31, 76, 48],
    [34, 54, 24, 34, 55, 25],
    [20, 45, 15, 61, 46, 16]
  ];
  const qrRSBlock = function(totalCount, dataCount) {
    const _this2 = {};
    _this2.totalCount = totalCount;
    _this2.dataCount = dataCount;
    return _this2;
  };
  const _this = {};
  const getRsBlockTable = function(typeNumber, errorCorrectionLevel) {
    switch (errorCorrectionLevel) {
      case QRErrorCorrectionLevel.L:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 0];
      case QRErrorCorrectionLevel.M:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 1];
      case QRErrorCorrectionLevel.Q:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 2];
      case QRErrorCorrectionLevel.H:
        return RS_BLOCK_TABLE[(typeNumber - 1) * 4 + 3];
      default:
        return void 0;
    }
  };
  _this.getRSBlocks = function(typeNumber, errorCorrectionLevel) {
    const rsBlock = getRsBlockTable(typeNumber, errorCorrectionLevel);
    if (typeof rsBlock == "undefined") {
      throw "bad rs block @ typeNumber:" + typeNumber + "/errorCorrectionLevel:" + errorCorrectionLevel;
    }
    const length = rsBlock.length / 3;
    const list = [];
    for (let i = 0; i < length; i += 1) {
      const count = rsBlock[i * 3 + 0];
      const totalCount = rsBlock[i * 3 + 1];
      const dataCount = rsBlock[i * 3 + 2];
      for (let j = 0; j < count; j += 1) {
        list.push(qrRSBlock(totalCount, dataCount));
      }
    }
    return list;
  };
  return _this;
})();
var qrBitBuffer = function() {
  const _buffer = [];
  let _length = 0;
  const _this = {};
  _this.getBuffer = function() {
    return _buffer;
  };
  _this.getAt = function(index) {
    const bufIndex = Math.floor(index / 8);
    return (_buffer[bufIndex] >>> 7 - index % 8 & 1) == 1;
  };
  _this.put = function(num, length) {
    for (let i = 0; i < length; i += 1) {
      _this.putBit((num >>> length - i - 1 & 1) == 1);
    }
  };
  _this.getLengthInBits = function() {
    return _length;
  };
  _this.putBit = function(bit) {
    const bufIndex = Math.floor(_length / 8);
    if (_buffer.length <= bufIndex) {
      _buffer.push(0);
    }
    if (bit) {
      _buffer[bufIndex] |= 128 >>> _length % 8;
    }
    _length += 1;
  };
  return _this;
};
var qrNumber = function(data) {
  const _mode = QRMode.MODE_NUMBER;
  const _data = data;
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _data.length;
  };
  _this.write = function(buffer) {
    const data2 = _data;
    let i = 0;
    while (i + 2 < data2.length) {
      buffer.put(strToNum(data2.substring(i, i + 3)), 10);
      i += 3;
    }
    if (i < data2.length) {
      if (data2.length - i == 1) {
        buffer.put(strToNum(data2.substring(i, i + 1)), 4);
      } else if (data2.length - i == 2) {
        buffer.put(strToNum(data2.substring(i, i + 2)), 7);
      }
    }
  };
  const strToNum = function(s) {
    let num = 0;
    for (let i = 0; i < s.length; i += 1) {
      num = num * 10 + chatToNum(s.charAt(i));
    }
    return num;
  };
  const chatToNum = function(c) {
    if ("0" <= c && c <= "9") {
      return c.charCodeAt(0) - "0".charCodeAt(0);
    }
    throw "illegal char :" + c;
  };
  return _this;
};
var qrAlphaNum = function(data) {
  const _mode = QRMode.MODE_ALPHA_NUM;
  const _data = data;
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _data.length;
  };
  _this.write = function(buffer) {
    const s = _data;
    let i = 0;
    while (i + 1 < s.length) {
      buffer.put(
        getCode(s.charAt(i)) * 45 + getCode(s.charAt(i + 1)),
        11
      );
      i += 2;
    }
    if (i < s.length) {
      buffer.put(getCode(s.charAt(i)), 6);
    }
  };
  const getCode = function(c) {
    if ("0" <= c && c <= "9") {
      return c.charCodeAt(0) - "0".charCodeAt(0);
    } else if ("A" <= c && c <= "Z") {
      return c.charCodeAt(0) - "A".charCodeAt(0) + 10;
    } else {
      switch (c) {
        case " ":
          return 36;
        case "$":
          return 37;
        case "%":
          return 38;
        case "*":
          return 39;
        case "+":
          return 40;
        case "-":
          return 41;
        case ".":
          return 42;
        case "/":
          return 43;
        case ":":
          return 44;
        default:
          throw "illegal char :" + c;
      }
    }
  };
  return _this;
};
var qr8BitByte = function(data) {
  const _mode = QRMode.MODE_8BIT_BYTE;
  const _data = data;
  const _bytes = qrcode.stringToBytes(data);
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return _bytes.length;
  };
  _this.write = function(buffer) {
    for (let i = 0; i < _bytes.length; i += 1) {
      buffer.put(_bytes[i], 8);
    }
  };
  return _this;
};
var qrKanji = function(data) {
  const _mode = QRMode.MODE_KANJI;
  const _data = data;
  const stringToBytes2 = qrcode.stringToBytes;
  !(function(c, code) {
    const test = stringToBytes2(c);
    if (test.length != 2 || (test[0] << 8 | test[1]) != code) {
      throw "sjis not supported.";
    }
  })("友", 38726);
  const _bytes = stringToBytes2(data);
  const _this = {};
  _this.getMode = function() {
    return _mode;
  };
  _this.getLength = function(buffer) {
    return ~~(_bytes.length / 2);
  };
  _this.write = function(buffer) {
    const data2 = _bytes;
    let i = 0;
    while (i + 1 < data2.length) {
      let c = (255 & data2[i]) << 8 | 255 & data2[i + 1];
      if (33088 <= c && c <= 40956) {
        c -= 33088;
      } else if (57408 <= c && c <= 60351) {
        c -= 49472;
      } else {
        throw "illegal char at " + (i + 1) + "/" + c;
      }
      c = (c >>> 8 & 255) * 192 + (c & 255);
      buffer.put(c, 13);
      i += 2;
    }
    if (i < data2.length) {
      throw "illegal char at " + (i + 1);
    }
  };
  return _this;
};
var byteArrayOutputStream = function() {
  const _bytes = [];
  const _this = {};
  _this.writeByte = function(b) {
    _bytes.push(b & 255);
  };
  _this.writeShort = function(i) {
    _this.writeByte(i);
    _this.writeByte(i >>> 8);
  };
  _this.writeBytes = function(b, off, len) {
    off = off || 0;
    len = len || b.length;
    for (let i = 0; i < len; i += 1) {
      _this.writeByte(b[i + off]);
    }
  };
  _this.writeString = function(s) {
    for (let i = 0; i < s.length; i += 1) {
      _this.writeByte(s.charCodeAt(i));
    }
  };
  _this.toByteArray = function() {
    return _bytes;
  };
  _this.toString = function() {
    let s = "";
    s += "[";
    for (let i = 0; i < _bytes.length; i += 1) {
      if (i > 0) {
        s += ",";
      }
      s += _bytes[i];
    }
    s += "]";
    return s;
  };
  return _this;
};
var base64EncodeOutputStream = function() {
  let _buffer = 0;
  let _buflen = 0;
  let _length = 0;
  let _base64 = "";
  const _this = {};
  const writeEncoded = function(b) {
    _base64 += String.fromCharCode(encode(b & 63));
  };
  const encode = function(n) {
    if (n < 0) {
      throw "n:" + n;
    } else if (n < 26) {
      return 65 + n;
    } else if (n < 52) {
      return 97 + (n - 26);
    } else if (n < 62) {
      return 48 + (n - 52);
    } else if (n == 62) {
      return 43;
    } else if (n == 63) {
      return 47;
    } else {
      throw "n:" + n;
    }
  };
  _this.writeByte = function(n) {
    _buffer = _buffer << 8 | n & 255;
    _buflen += 8;
    _length += 1;
    while (_buflen >= 6) {
      writeEncoded(_buffer >>> _buflen - 6);
      _buflen -= 6;
    }
  };
  _this.flush = function() {
    if (_buflen > 0) {
      writeEncoded(_buffer << 6 - _buflen);
      _buffer = 0;
      _buflen = 0;
    }
    if (_length % 3 != 0) {
      const padlen = 3 - _length % 3;
      for (let i = 0; i < padlen; i += 1) {
        _base64 += "=";
      }
    }
  };
  _this.toString = function() {
    return _base64;
  };
  return _this;
};
var base64DecodeInputStream = function(str2) {
  const _str = str2;
  let _pos = 0;
  let _buffer = 0;
  let _buflen = 0;
  const _this = {};
  _this.read = function() {
    while (_buflen < 8) {
      if (_pos >= _str.length) {
        if (_buflen == 0) {
          return -1;
        }
        throw "unexpected end of file./" + _buflen;
      }
      const c = _str.charAt(_pos);
      _pos += 1;
      if (c == "=") {
        _buflen = 0;
        return -1;
      } else if (c.match(/^\s$/)) {
        continue;
      }
      _buffer = _buffer << 6 | decode(c.charCodeAt(0));
      _buflen += 6;
    }
    const n = _buffer >>> _buflen - 8 & 255;
    _buflen -= 8;
    return n;
  };
  const decode = function(c) {
    if (65 <= c && c <= 90) {
      return c - 65;
    } else if (97 <= c && c <= 122) {
      return c - 97 + 26;
    } else if (48 <= c && c <= 57) {
      return c - 48 + 52;
    } else if (c == 43) {
      return 62;
    } else if (c == 47) {
      return 63;
    } else {
      throw "c:" + c;
    }
  };
  return _this;
};
var gifImage = function(width, height) {
  const _width = width;
  const _height = height;
  const _data = new Array(width * height);
  const _this = {};
  _this.setPixel = function(x, y, pixel) {
    _data[y * _width + x] = pixel;
  };
  _this.write = function(out) {
    out.writeString("GIF87a");
    out.writeShort(_width);
    out.writeShort(_height);
    out.writeByte(128);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(0);
    out.writeByte(255);
    out.writeByte(255);
    out.writeByte(255);
    out.writeString(",");
    out.writeShort(0);
    out.writeShort(0);
    out.writeShort(_width);
    out.writeShort(_height);
    out.writeByte(0);
    const lzwMinCodeSize = 2;
    const raster = getLZWRaster(lzwMinCodeSize);
    out.writeByte(lzwMinCodeSize);
    let offset = 0;
    while (raster.length - offset > 255) {
      out.writeByte(255);
      out.writeBytes(raster, offset, 255);
      offset += 255;
    }
    out.writeByte(raster.length - offset);
    out.writeBytes(raster, offset, raster.length - offset);
    out.writeByte(0);
    out.writeString(";");
  };
  const bitOutputStream = function(out) {
    const _out = out;
    let _bitLength = 0;
    let _bitBuffer = 0;
    const _this2 = {};
    _this2.write = function(data, length) {
      if (data >>> length != 0) {
        throw "length over";
      }
      while (_bitLength + length >= 8) {
        _out.writeByte(255 & (data << _bitLength | _bitBuffer));
        length -= 8 - _bitLength;
        data >>>= 8 - _bitLength;
        _bitBuffer = 0;
        _bitLength = 0;
      }
      _bitBuffer = data << _bitLength | _bitBuffer;
      _bitLength = _bitLength + length;
    };
    _this2.flush = function() {
      if (_bitLength > 0) {
        _out.writeByte(_bitBuffer);
      }
    };
    return _this2;
  };
  const getLZWRaster = function(lzwMinCodeSize) {
    const clearCode = 1 << lzwMinCodeSize;
    const endCode = (1 << lzwMinCodeSize) + 1;
    let bitLength = lzwMinCodeSize + 1;
    const table = lzwTable();
    for (let i = 0; i < clearCode; i += 1) {
      table.add(String.fromCharCode(i));
    }
    table.add(String.fromCharCode(clearCode));
    table.add(String.fromCharCode(endCode));
    const byteOut = byteArrayOutputStream();
    const bitOut = bitOutputStream(byteOut);
    bitOut.write(clearCode, bitLength);
    let dataIndex = 0;
    let s = String.fromCharCode(_data[dataIndex]);
    dataIndex += 1;
    while (dataIndex < _data.length) {
      const c = String.fromCharCode(_data[dataIndex]);
      dataIndex += 1;
      if (table.contains(s + c)) {
        s = s + c;
      } else {
        bitOut.write(table.indexOf(s), bitLength);
        if (table.size() < 4095) {
          if (table.size() == 1 << bitLength) {
            bitLength += 1;
          }
          table.add(s + c);
        }
        s = c;
      }
    }
    bitOut.write(table.indexOf(s), bitLength);
    bitOut.write(endCode, bitLength);
    bitOut.flush();
    return byteOut.toByteArray();
  };
  const lzwTable = function() {
    const _map = {};
    let _size = 0;
    const _this2 = {};
    _this2.add = function(key) {
      if (_this2.contains(key)) {
        throw "dup key:" + key;
      }
      _map[key] = _size;
      _size += 1;
    };
    _this2.size = function() {
      return _size;
    };
    _this2.indexOf = function(key) {
      return _map[key];
    };
    _this2.contains = function(key) {
      return typeof _map[key] != "undefined";
    };
    return _this2;
  };
  return _this;
};
var createDataURL = function(width, height, getPixel) {
  const gif = gifImage(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      gif.setPixel(x, y, getPixel(x, y));
    }
  }
  const b = byteArrayOutputStream();
  gif.write(b);
  const base64 = base64EncodeOutputStream();
  const bytes = b.toByteArray();
  for (let i = 0; i < bytes.length; i += 1) {
    base64.writeByte(bytes[i]);
  }
  base64.flush();
  return "data:image/gif;base64," + base64;
};
var qrcode_default = qrcode;
var stringToBytes = qrcode.stringToBytes;

// jobidocs/src/qr.ts
function toUtf8Bytes(text2) {
  return Array.from(new TextEncoder().encode(text2)).map((b) => String.fromCharCode(b)).join("");
}
function qrMatrix(text2, ecc = "M") {
  const qr = qrcode_default(0, ecc);
  qr.addData(toUtf8Bytes(text2), "Byte");
  qr.make();
  return qr;
}
function qrDataUrl(text2, sizePx = 120, ecc = "M") {
  if (!text2) return "";
  try {
    const qr = qrMatrix(text2, ecc);
    const modules = qr.getModuleCount();
    const cell = Math.max(2, Math.round(sizePx / modules));
    return qr.createDataURL(cell, 0);
  } catch {
    return "";
  }
}

// jobidocs/core/fonts.ts
var ROBOTO_FONT_FACES = `
@font-face{font-family:'Roboto';font-style:normal;font-weight:400;font-display:block;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF}
@font-face{font-family:'Roboto';font-style:normal;font-weight:400;font-display:block;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD}
@font-face{font-family:'Roboto';font-style:normal;font-weight:700;font-display:block;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF}
@font-face{font-family:'Roboto';font-style:normal;font-weight:700;font-display:block;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD}
`;

// jobidocs/core/render.ts
function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function richText(raw) {
  const escaped = escapeHtml(raw).replace(/&lt;(\/?)(b|strong|i|em|u)&gt;/gi, "<$1$2>").replace(/&lt;br\s*\/?&gt;/gi, "<br>");
  const paragraphs = escaped.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length === 0) return "";
  return paragraphs.map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
var attr = escapeHtml;
function mm(n) {
  return `${Math.round(n * 100) / 100}mm`;
}
function sub(ctx, text2) {
  return ctx.placeholders ? substitutePlaceholders(text2) : substitute(text2, ctx.data);
}
function editable(ctx, target, raw, multiline = false) {
  if (!ctx.editor) return "";
  return ` data-edit="${attr(target)}" data-src="${attr(raw)}"${multiline ? ' data-multiline="1"' : ""}`;
}
function isBlockEmpty(ctx, block) {
  if (ctx.placeholders) return false;
  const d = ctx.data;
  switch (block.type) {
    case "fields":
      return block.rows.every((r) => isEmptyAfterSubstitution(r.value, d));
    case "items":
      return !(d.items && d.items.length > 0);
    case "text":
      return isEmptyAfterSubstitution(block.content, d);
    case "photos":
      return !(d.photos && d.photos.length > 0);
    case "warranty":
      return d.warranty?.months == null && d.warranty?.days == null && !d.warranty?.text && !d.warranty?.until;
    case "vatSummary":
      return d.totals?.total == null && itemsTotal(d) == null;
    case "payment":
      return !d.payment?.account && !d.payment?.iban;
    default:
      return false;
  }
}
function blockVisible(ctx, block) {
  const when = "when" in block ? block.when : void 0;
  if (when === "notEmpty" && isBlockEmpty(ctx, block)) return false;
  if (when === "hasItems" && !ctx.placeholders && !(ctx.data.items && ctx.data.items.length > 0)) return false;
  return true;
}
function tridniHodnota(hodnota, povolene, vychozi) {
  return typeof hodnota === "string" && povolene.includes(hodnota) ? hodnota : vychozi;
}
var TYPY_BLOKU = ["fields", "items", "text", "heading", "divider", "spacer", "columns", "signature", "photos", "warranty", "vatSummary", "payment"];
var TYPY_PRVKU_SLOTU = ["title", "brand", "logo", "stamp", "qr", "signature", "text", "contact", "pageNumber"];
var ZAROVNANI_TEXTU = ["left", "justify", "center"];
var ZAROVNANI_PODPISU = ["left", "center", "right"];
function wrap(_ctx, block, inner, extraClass = "") {
  const typ = tridniHodnota(block.type, TYPY_BLOKU, "text");
  return `<div class="blk blk-${typ}${extraClass ? " " + extraClass : ""}" data-block="${attr(block.id)}" data-type="${typ}">${inner}</div>`;
}
function blockTitle(ctx, block, title, fallback) {
  const raw = title ?? "";
  if (!raw.trim() && !fallback && !ctx.editor) return "";
  if (!raw.trim() && !fallback) return `<div class="block-title ph-title"${editable(ctx, `block:${block.id}:title`, "")}>Nadpis (nepovinný)</div>`;
  const text2 = raw.trim() ? sub(ctx, raw) : fallback;
  return `<div class="block-title"${editable(ctx, `block:${block.id}:title`, raw)}>${escapeHtml(text2)}</div>`;
}
function renderFields(ctx, block) {
  const layout = block.layout === "table" ? "table" : "grid";
  const rows = block.rows.filter((r) => ctx.editor || ctx.placeholders || r.hideEmpty === false || !isEmptyAfterSubstitution(r.value, ctx.data));
  if (rows.length === 0 && !ctx.editor) return "";
  const cells = rows.map((r) => {
    const empty = !ctx.placeholders && isEmptyAfterSubstitution(r.value, ctx.data);
    const value = empty ? "" : richText(sub(ctx, r.value));
    const valueHtml = value || (ctx.editor ? `<span class="ph">—</span>` : "");
    const plain = sub(ctx, r.value);
    const wide = layout === "grid" && (plain.length > 48 || plain.includes("\n")) ? " wide" : "";
    if (layout === "table") {
      return `<tr class="f-row${empty ? " empty" : ""}" data-row="${attr(r.id)}"><th${editable(ctx, `row:${r.id}:label`, r.label)}>${escapeHtml(sub(ctx, r.label))}</th><td${editable(ctx, `row:${r.id}:value`, r.value)}>${valueHtml}</td></tr>`;
    }
    return `<div class="f-cell${wide}${empty ? " empty" : ""}" data-row="${attr(r.id)}"><div class="f-label"${editable(ctx, `row:${r.id}:label`, r.label)}>${escapeHtml(sub(ctx, r.label))}</div><div class="f-value"${editable(ctx, `row:${r.id}:value`, r.value)}>${valueHtml}</div></div>`;
  }).join("");
  const body = layout === "table" ? `<table class="fields lines-${tridniHodnota(ctx.theme.tableLines, ["all", "rows", "none"], "rows")}"><tbody>${cells || `<tr><td class="ph" colspan="2">Tabulka bez řádků</td></tr>`}</tbody></table>` : `<div class="fgrid lines-${tridniHodnota(ctx.theme.tableLines, ["all", "rows", "none"], "rows")}">${cells || `<div class="ph">Tabulka bez řádků – přidejte řádek v panelu vpravo.</div>`}</div>`;
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title)}${body}`);
}
var ITEM_COL_LABELS = {
  name: "Položka",
  qty: "Množství",
  unit: "Jedn.",
  unitPrice: "Cena / jedn.",
  vatRate: "DPH",
  total: "Celkem"
};
function renderItems(ctx, block) {
  const items = ctx.data.items ?? [];
  const cols = block.columns.length ? block.columns : ["name", "total"];
  const numeric = (c) => c !== "name" && c !== "unit";
  const head = cols.map((c) => `<th class="${numeric(c) ? "num" : ""}">${ITEM_COL_LABELS[c] ?? c}</th>`).join("");
  const rows = items.map((it) => {
    const cells = cols.map((c) => {
      let v = "";
      switch (c) {
        case "name":
          v = escapeHtml(it.name) + (it.description ? `<div class="item-desc">${escapeHtml(it.description)}</div>` : "");
          break;
        case "qty":
          v = formatQty(it.qty ?? 1);
          break;
        case "unit":
          v = escapeHtml(it.unit ?? "ks");
          break;
        case "unitPrice":
          v = formatMoney(it.unitPrice ?? (it.total != null ? it.total / (it.qty || 1) : void 0), ctx.currency);
          break;
        case "vatRate":
          v = it.vatRate != null ? `${formatQty(it.vatRate)} %` : "";
          break;
        case "total":
          v = formatMoney(it.total ?? (it.unitPrice != null ? it.unitPrice * (it.qty ?? 1) : void 0), ctx.currency);
          break;
      }
      return `<td class="${numeric(c) ? "num" : ""}">${v}</td>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  }).join("");
  let foot = "";
  if (block.showTotal !== false) {
    const total = itemsTotal(ctx.data);
    const parts = [];
    const d = ctx.data.discount;
    const sleva = discountAmount(ctx.data);
    if (d && sleva != null) {
      const popis = d.type === "percentage" ? `Sleva ${formatQty(d.value)} %` : "Sleva";
      parts.push(`<tr class="discount"><td colspan="${Math.max(1, cols.length - 1)}">${popis}</td><td class="num">−${formatMoney(sleva, ctx.currency)}</td></tr>`);
    }
    if (total != null) parts.push(`<tr class="total"><td colspan="${Math.max(1, cols.length - 1)}">Celkem</td><td class="num">${formatMoney(total, ctx.currency)}</td></tr>`);
    if (parts.length) foot = `<tfoot>${parts.join("")}</tfoot>`;
  }
  if (!rows && !ctx.editor) return "";
  const body = rows || `<tr><td colspan="${cols.length}" class="ph">Žádné položky – při tisku se blok vynechá.</td></tr>`;
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title)}<table class="items"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`);
}
function renderText(ctx, block) {
  const content = richText(sub(ctx, block.content));
  const cls = `text ${block.size === "small" ? "small" : ""} ${tridniHodnota(block.align, ZAROVNANI_TEXTU, "left")} ${block.columns === 2 ? "cols2" : ""}`;
  const inner = content || (ctx.editor ? `<p class="ph">Prázdný text – klikněte a pište.</p>` : "");
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title)}<div class="${cls}"${editable(ctx, `block:${block.id}:content`, block.content, true)}>${inner}</div>`);
}
function jePodpisPrevzeti(docType, label, source) {
  if (source) return source === "intake";
  const l = label.toLowerCase();
  if (docType === "prijemka_reklamace") return /zákazník/.test(l) && !/servis|vyzved|vydán|vrácen/.test(l);
  if (docType !== "zakazkovy_list") return false;
  if (/vyzved|vydán|vrácen/.test(l)) return false;
  return /předání do opravy|předání do servisu|převzetí do opravy|příjem|přijetí|předal/.test(l);
}
function obsahPodpisuPrevzeti(ctx) {
  if (ctx.placeholders) return `<div class="sig-consent muted">⟨Podpis nebo elektronické odsouhlasení zákazníka⟩</div>`;
  const obr = ctx.data.intakeSignature;
  const text2 = consentText(ctx.data);
  const detail = consentDetailText(ctx.data);
  const img = obr ? `<div class="sig-img"><img src="${attr(obr)}" alt="Podpis zákazníka" data-hide-on-error></div>` : "";
  const souhlas = text2 ? `<div class="sig-consent">${escapeHtml(text2)}${detail ? `<div class="sig-consent-detail">${escapeHtml(detail)}</div>` : ""}</div>` : "";
  return img + souhlas;
}
function renderSignature(ctx, block) {
  const w = block.width ?? 55;
  const nad = jePodpisPrevzeti(ctx.template.docType, block.label, block.source) ? obsahPodpisuPrevzeti(ctx) : "";
  return wrap(ctx, block, `<div class="sig-row ${tridniHodnota(block.align, ZAROVNANI_PODPISU, "left")}"><div class="sig${nad ? " signed" : ""}" style="width:${mm(w)}">${nad}<div class="line"></div><div class="label"${editable(ctx, `block:${block.id}:label`, block.label)}>${escapeHtml(sub(ctx, block.label))}</div></div></div>`);
}
function renderWarranty(ctx, block) {
  const w = ctx.data.warranty;
  const parts = [];
  if (ctx.placeholders) {
    parts.push(`<p>Záruční doba činí ⟨Záruka (měsíce)⟩. Záruka do: ⟨Záruka do⟩</p>`);
  } else {
    if (w?.months != null || w?.days != null) parts.push(`<p>Záruční doba činí <b>${warrantyDurationText(w)}</b>${w.until ? `, platí do <b>${escapeHtml(formatDate(w.until))}</b>` : ""}.</p>`);
    else if (w?.until) parts.push(`<p>Záruka platí do <b>${escapeHtml(formatDate(w.until))}</b>.</p>`);
    if (w?.text) parts.push(richText(w.text));
  }
  if (!parts.length && !ctx.editor) return "";
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title, "Záruka")}<div class="text">${parts.join("") || `<p class="ph">Záruka – doplní se z dat zakázky.</p>`}</div>`);
}
function renderVatSummary(ctx, block) {
  const t = ctx.data.totals ?? {};
  const total = itemsTotal(ctx.data);
  const payer = t.vatPayer !== false;
  const rows = [];
  const rozpis = payer ? vatRozpis(ctx.data) : [];
  if (rozpis.length > 1) {
    for (const r of rozpis) {
      rows.push(`<tr><th>Základ daně ${formatQty(r.rate)} %</th><td class="num">${formatMoney(r.base, ctx.currency)}</td></tr>`);
      rows.push(`<tr><th>DPH ${formatQty(r.rate)} %</th><td class="num">${formatMoney(r.vat, ctx.currency)}</td></tr>`);
    }
    if (t.subtotal != null) rows.push(`<tr><th>Základ daně celkem</th><td class="num">${formatMoney(t.subtotal, ctx.currency)}</td></tr>`);
    if (t.vat != null) rows.push(`<tr><th>DPH celkem</th><td class="num">${formatMoney(t.vat, ctx.currency)}</td></tr>`);
  } else {
    const sazba = rozpis.length === 1 ? ` ${formatQty(rozpis[0].rate)} %` : "";
    if (payer && t.subtotal != null) rows.push(`<tr><th>Základ daně${sazba}</th><td class="num">${formatMoney(t.subtotal, ctx.currency)}</td></tr>`);
    if (payer && t.vat != null) rows.push(`<tr><th>DPH${sazba}</th><td class="num">${formatMoney(t.vat, ctx.currency)}</td></tr>`);
  }
  if (t.rounding) rows.push(`<tr><th>Zaokrouhlení</th><td class="num">${formatMoney(t.rounding, ctx.currency)}</td></tr>`);
  const uhrazeno = !!ctx.data.extra?.uhrazeno?.trim();
  if (total != null) {
    rows.push(`<tr class="total"><th>${uhrazeno ? "Celkem" : "Celkem k úhradě"}</th><td class="num">${formatMoney(total, ctx.currency)}</td></tr>`);
    if (uhrazeno) {
      const kdy = [ctx.data.extra?.uhrazenoDne, ctx.data.extra?.zpusobUhrady].map((x) => x?.trim()).filter(Boolean).join(" ");
      rows.push(`<tr><th>Uhrazeno${kdy ? ` ${escapeHtml(kdy)}` : ""}</th><td class="num">${formatMoney(total, ctx.currency)}</td></tr>`);
      rows.push(`<tr><th>Zbývá uhradit</th><td class="num">${formatMoney(0, ctx.currency)}</td></tr>`);
    }
  }
  if (!payer) rows.push(`<tr><td colspan="2" class="muted">Nejsme plátci DPH.</td></tr>`);
  if (!rows.length && !ctx.editor) return "";
  return wrap(ctx, block, `<table class="summary"><tbody>${rows.join("") || `<tr><td class="ph">Rekapitulace – doplní se z faktury.</td></tr>`}</tbody></table>`);
}
function renderPayment(ctx, block) {
  const p = ctx.data.payment ?? {};
  const rows = [];
  if (p.account) rows.push(`<tr><th>Číslo účtu</th><td>${escapeHtml(p.account)}</td></tr>`);
  if (p.iban) rows.push(`<tr><th>IBAN</th><td>${escapeHtml(p.iban)}</td></tr>`);
  if (p.swift) rows.push(`<tr><th>SWIFT</th><td>${escapeHtml(p.swift)}</td></tr>`);
  if (p.vs) rows.push(`<tr><th>Variabilní symbol</th><td>${escapeHtml(p.vs)}</td></tr>`);
  const total = itemsTotal(ctx.data);
  if (total != null) rows.push(`<tr><th>Částka</th><td>${formatMoney(total, ctx.currency)}</td></tr>`);
  const qr = block.showQr !== false && p.spayd ? qrDataUrl(p.spayd, 160, "M") : "";
  const qrHtml = qr ? `<div class="pay-qr"><img src="${qr}" alt="QR platba"><div class="muted">QR platba</div></div>` : ctx.editor && block.showQr !== false ? `<div class="pay-qr ph-box">QR platba</div>` : "";
  if (!rows.length && !ctx.editor) return "";
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title)}<div class="payment"><table class="fields lines-${tridniHodnota(ctx.theme.tableLines, ["all", "rows", "none"], "rows")}"><tbody>${rows.join("") || `<tr><td class="ph">Platební údaje – doplní se z faktury.</td></tr>`}</tbody></table>${qrHtml}</div>`);
}
function renderPhotosGrid(ctx, block) {
  const photos = ctx.data.photos ?? [];
  const imgs = photos.map((u) => `<img src="${attr(u)}" alt="Foto" data-hide-on-error>`).join("");
  if (!imgs && !ctx.editor) return "";
  return wrap(ctx, block, `${blockTitle(ctx, block, block.title, "Fotodokumentace")}<div class="photo-grid">${imgs || `<div class="ph-box">Fotky z Jobi</div>`}</div>`);
}
function renderBlock(ctx, block) {
  if (!blockVisible(ctx, block)) return "";
  switch (block.type) {
    case "fields":
      return renderFields(ctx, block);
    case "items":
      return renderItems(ctx, block);
    case "text":
      return renderText(ctx, block);
    case "heading":
      return wrap(ctx, block, `<h2 class="heading l${block.level === 1 ? 1 : 2}"${editable(ctx, `block:${block.id}:text`, block.text)}>${escapeHtml(sub(ctx, block.text)) || (ctx.editor ? `<span class="ph">Nadpis</span>` : "")}</h2>`);
    case "divider":
      return wrap(ctx, block, `<hr class="divider">`);
    case "spacer":
      return wrap(ctx, block, `<div class="spacer" style="height:${mm(block.height)}"></div>`);
    case "columns": {
      const l = block.left.map((b) => renderBlock(ctx, b)).join("");
      const r = block.right.map((b) => renderBlock(ctx, b)).join("");
      const ph = ctx.editor ? `<div class="ph-box col-empty">Prázdný sloupec</div>` : "";
      return wrap(ctx, block, `<div class="columns"><div class="col" data-col="left">${l || ph}</div><div class="col" data-col="right">${r || ph}</div></div>`);
    }
    case "signature":
      return renderSignature(ctx, block);
    case "photos":
      if (block.mode === "pages") {
        const n = ctx.data.photos?.length ?? 0;
        return ctx.editor ? wrap(ctx, block, `<div class="ph-note">Fotodokumentace: ${n ? `${n}× vlastní strana níže` : "žádné fotky, při tisku se vynechá"}</div>`) : "";
      }
      return renderPhotosGrid(ctx, block);
    case "warranty":
      return renderWarranty(ctx, block);
    case "vatSummary":
      return renderVatSummary(ctx, block);
    case "payment":
      return renderPayment(ctx, block);
  }
}
function renderSlotItem(ctx, item, titleOverride) {
  const typ = tridniHodnota(item.type, TYPY_PRVKU_SLOTU, "text");
  const wrapItem = (inner, cls = "") => `<div class="si si-${typ} ${cls}" data-slot-item="${attr(item.id)}" data-type="${typ}">${inner}</div>`;
  const d = ctx.data;
  switch (item.type) {
    case "title": {
      const kind = titleOverride ?? (d.title?.trim() || (item.text?.trim() ? sub(ctx, item.text) : DOC_TYPE_LABELS[ctx.template.docType]));
      const number = ctx.placeholders ? "⟨Číslo dokumentu⟩" : d.number ?? "";
      const dateRaw = d.dates?.issued ?? d.dates?.received;
      const date = ctx.placeholders ? "⟨Datum⟩" : dateRaw ? formatDate(dateRaw) : "";
      const showNumber = item.showNumber !== false && !titleOverride;
      const showDate = item.showDate === true && !titleOverride;
      return wrapItem(
        `<div class="doc-title ${item.style === "box" ? "boxed" : ""}${item.size && item.size !== "m" ? ` size-${item.size}` : ""}"><div class="doc-kind"${editable(ctx, `item:${item.id}:text`, item.text ?? "")}>${escapeHtml(kind)}</div>${showNumber && number ? `<div class="doc-number">${escapeHtml(number)}</div>` : ""}${showDate && date ? `<div class="doc-date">${escapeHtml(date)}</div>` : ""}</div>`
      );
    }
    case "brand": {
      const s = d.service;
      const name = s.name || (ctx.editor ? "Název servisu" : "");
      const line1 = [s.address, s.ico ? `IČO ${s.ico}` : void 0, s.dic ? `DIČ ${s.dic}` : void 0].filter(Boolean);
      const line2 = [s.phone, s.email, s.web].filter(Boolean);
      const line3 = s.registration?.trim();
      const contact = item.showContact !== false && (line1.length || line2.length || line3) ? `<div class="brand-contact">${line1.length ? `<div>${line1.map((x) => escapeHtml(x)).join(" · ")}</div>` : ""}${line2.length ? `<div>${line2.map((x) => escapeHtml(x)).join(" · ")}</div>` : ""}${line3 ? `<div>${escapeHtml(line3)}</div>` : ""}</div>` : "";
      return wrapItem(`<div class="brand-name">${escapeHtml(name)}</div>${contact}`);
    }
    case "logo": {
      const h = item.height ?? 14;
      if (ctx.brand.logoUrl) return wrapItem(`<div class="logo"><img src="${attr(ctx.brand.logoUrl)}" alt="Logo" style="height:${mm(h)}" data-hide-on-error></div>`);
      return ctx.editor ? wrapItem(`<div class="logo ph-box" style="height:${mm(h)};width:${mm(h * 2.6)}">Logo – nahrajte ve Značce</div>`) : "";
    }
    case "stamp": {
      const h = item.height ?? 20;
      const img = ctx.brand.stampUrl ? `<img src="${attr(ctx.brand.stampUrl)}" alt="Razítko" style="height:${mm(h)}" data-hide-on-error>` : ctx.editor ? `<div class="ph-box" style="height:${mm(h)};width:${mm(h * 2.2)}">Razítko – nahrajte ve Značce</div>` : `<div style="height:${mm(h)}"></div>`;
      const label = item.label ?? "Razítko a podpis";
      return wrapItem(`<div class="stamp"><div class="stamp-img">${img}</div><div class="line"><span${editable(ctx, `item:${item.id}:label`, label)}>${escapeHtml(sub(ctx, label))}</span></div></div>`);
    }
    case "qr": {
      const portal = item.source === "portal";
      const url = portal ? ctx.data.portalUrl ?? "" : ctx.brand.reviewUrl ?? "";
      const size = item.size ?? 22;
      const defaultText = portal ? "Stav zakázky sledujte online – načtěte QR kód." : ctx.brand.reviewText ?? "";
      const text2 = item.text?.trim() ? sub(ctx, item.text) : defaultText;
      if (!url) {
        const why = portal ? "Odkaz na stav zakázky doplní Jobi při tisku" : "Odkaz na hodnocení nastavte ve Značce";
        return ctx.editor ? wrapItem(`<div class="qr"><div class="ph-box" style="width:${mm(size)};height:${mm(size)}">QR</div><div class="muted">${why}</div></div>`) : "";
      }
      return wrapItem(`<div class="qr"><img src="${qrDataUrl(url, 200, "M")}" alt="QR" style="width:${mm(size)};height:${mm(size)}"><div class="qr-text"${editable(ctx, `item:${item.id}:text`, item.text ?? "")}>${escapeHtml(text2)}</div></div>`);
    }
    case "signature": {
      const w = item.width ?? 55;
      const nad = jePodpisPrevzeti(ctx.template.docType, item.label, item.source) ? obsahPodpisuPrevzeti(ctx) : "";
      return wrapItem(`<div class="sig${nad ? " signed" : ""}" style="width:${mm(w)}">${nad}<div class="line"></div><div class="label"${editable(ctx, `item:${item.id}:label`, item.label)}>${escapeHtml(sub(ctx, item.label))}</div></div>`);
    }
    case "text":
      return wrapItem(`<div class="text ${item.size === "small" ? "small" : ""}"${editable(ctx, `item:${item.id}:content`, item.content, true)}>${richText(sub(ctx, item.content)) || (ctx.editor ? `<p class="ph">Text – klikněte a pište</p>` : "")}</div>`);
    case "contact": {
      const s = d.service;
      const parts = [s.name, s.phone, s.email, s.web].filter(Boolean).map((x) => escapeHtml(x));
      return wrapItem(`<div class="contact">${parts.join(" · ")}</div>`);
    }
    case "pageNumber":
      return wrapItem(`<div class="page-number muted">Strana <span data-page-no></span> / <span data-page-total></span></div>`);
  }
}
function renderSlot(ctx, name, items, cls, titleOverride) {
  const inner = items.map((it) => renderSlotItem(ctx, it, titleOverride)).join("");
  const empty = !inner.trim();
  return `<div class="slot ${cls}${empty ? " empty" : ""}" data-slot="${name}">${inner}</div>`;
}
function renderHeader(ctx, titleOverride) {
  const s = ctx.template.slots;
  return `<header class="hdr">${renderSlot(ctx, "headerLeft", s.headerLeft, "h-left", titleOverride)}${renderSlot(ctx, "headerRight", s.headerRight, "h-right", titleOverride)}</header>`;
}
function renderBottom(ctx) {
  const s = ctx.template.slots;
  const any = s.bottomLeft.length + s.bottomCenter.length + s.bottomRight.length > 0;
  return `<footer class="bottom${any ? "" : " all-empty"}">${renderSlot(ctx, "bottomLeft", s.bottomLeft, "b-left")}${renderSlot(ctx, "bottomCenter", s.bottomCenter, "b-center")}${renderSlot(ctx, "bottomRight", s.bottomRight, "b-right")}</footer>`;
}
var FONTS = {
  roboto: `Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif`,
  inter: `Inter, "Helvetica Neue", Helvetica, Arial, sans-serif`,
  system: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
};
function css(t, theme, editor, browserPrint) {
  const m = t.page.margins;
  const style = theme.style;
  const accent = style === "plain" ? "#111111" : /^#[0-9a-fA-F]{3,8}$/.test(String(theme.accent ?? "")) ? theme.accent : "#111111";
  const styleCss = style === "modern" ? `
.hdr{padding-bottom:calc(3.5mm*var(--sp));border-bottom:0.7mm solid var(--accent)}
.doc-kind{color:var(--accent)}
.block-title{color:var(--accent);border-bottom:0.25mm solid var(--line)}
.items thead th{background:color-mix(in srgb,var(--accent) 9%,#fff);border-bottom:0.3mm solid var(--accent)}
.items tbody tr:nth-child(even) td{background:#fafbfc}
.bottom{border-top:0.25mm solid var(--line)}
.f-cell{border-bottom:0.2mm solid var(--line)}` : style === "plain" ? `
.hdr{padding-bottom:calc(3mm*var(--sp));border-bottom:0.4mm solid var(--text)}
.block-title{border-bottom:0.3mm solid var(--text)}
.items thead th{border-bottom:0.4mm solid var(--text)}
.f-cell{border-bottom:0.2mm solid var(--line)}
.bottom{border-top:0.3mm solid var(--text)}` : `
.hdr{padding-bottom:calc(3mm*var(--sp));border-bottom:0.4mm solid var(--accent)}
.doc-kind{color:var(--accent)}
.doc-title.boxed,.doc-title{border:0.4mm solid var(--accent);padding:2mm 4mm;display:inline-block;text-align:right}
.block-title{color:var(--accent)}
.fgrid{gap:1.2mm}
.f-cell{border:0.3mm solid var(--text);padding:1.4mm 2mm 1.2mm}
.items thead th{border:0.3mm solid var(--text);background:#f3f4f6}
.items td{border:0.3mm solid var(--text)}
.sig{border:0.3mm solid var(--text);padding:14mm 2mm 1.5mm;text-align:left}
.sig.signed{padding-top:2mm}
.sig .line{display:none}
.stamp{border:0.3mm solid var(--text);padding:2mm}
.stamp .line{border-top:none}
.bottom{border-top:none}`;
  return `
:root{--fs:${Number(t.page.fontSize) || 10}pt;--sp:1;--accent:${accent};--line:#d3d8dd;--text:#151a1f;--muted:#6b7480}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:${FONTS[theme.font] ?? FONTS.roboto};font-size:var(--fs);line-height:1.35;color:var(--text);background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:${browserPrint ? "0" : `${mm(m.top)} ${mm(m.right)} ${mm(m.bottom)} ${mm(m.left)}`}}
.page{width:210mm;min-height:${browserPrint ? "auto" : "296.6mm"};padding:${mm(m.top)} ${mm(m.right)} ${mm(m.bottom)} ${mm(m.left)};display:flex;flex-direction:column;position:relative;background:#fff;break-after:page;page-break-after:always}
/* :last-of-type, ne :last-child – za stránkami stojí v těle dokumentu ještě
   měřicí skript (viz fitScript níž), takže .page není posledním potomkem
   a reset zalomení by nikdy nesedl. Safari pak za poslední stránku přidá
   prázdný list; Chromium ho zahodí sám, proto se to projeví jen na iOS. */
.page:last-of-type{break-after:auto;page-break-after:auto}
${theme.color === "bw" ? "img{filter:grayscale(1)}" : ""}
.hdr{display:flex;justify-content:space-between;align-items:flex-end;gap:8mm;margin-bottom:calc(5mm*var(--sp))}
.slot{display:flex;flex-direction:column;gap:calc(2.5mm*var(--sp));min-width:0}
.slot.h-left{align-items:flex-start;flex:1 1 55%}
.slot.h-right{align-items:flex-end;text-align:right;flex:1 1 45%}
.body{flex:1 0 auto;display:flex;flex-direction:column;gap:calc(4.5mm*var(--sp))}
.bottom{margin-top:auto;padding-top:calc(6mm*var(--sp));display:grid;grid-template-columns:1fr 1fr 1fr;gap:6mm;align-items:end}
.bottom.all-empty{display:none}
.slot.b-left{align-items:flex-start}
.slot.b-center{align-items:center;text-align:center}
.slot.b-right{align-items:flex-end;text-align:right}
.doc-title{display:flex;flex-direction:column;align-items:flex-end}
.doc-kind{font-size:0.85em;font-weight:700;text-transform:uppercase;letter-spacing:0.12em}
.doc-title.size-s .doc-kind{font-size:0.7em}
.doc-title.size-l .doc-kind{font-size:1.3em;letter-spacing:0.08em}
.doc-title.size-xl .doc-kind{font-size:1.9em;letter-spacing:0.05em;line-height:1.1}
.doc-number{font-size:2.3em;font-weight:800;line-height:1.05;letter-spacing:-0.01em;font-variant-numeric:tabular-nums}
.doc-date{font-size:0.85em;color:var(--muted);margin-top:0.6mm}
.brand-name{font-weight:800;font-size:1.55em;letter-spacing:-0.01em;line-height:1.1}
.brand-contact{font-size:0.85em;color:var(--muted);line-height:1.35;margin-top:0.8mm}
.logo img{display:block}
.block-title{font-size:0.78em;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;padding-bottom:1mm;margin-bottom:calc(2.2mm*var(--sp))}
.fgrid{display:grid;grid-template-columns:1fr 1fr;gap:calc(2mm*var(--sp)) 6mm}
.f-cell{padding-bottom:calc(1.2mm*var(--sp));min-width:0}
.fgrid.lines-none .f-cell{border:0 !important;padding-bottom:calc(0.6mm*var(--sp))}
.fgrid.lines-all{gap:1.2mm}
.fgrid.lines-all .f-cell{border:0.25mm solid var(--line) !important;padding:1.3mm 2mm 1.1mm}
.f-cell.wide{grid-column:1/-1}
.f-label{font-size:0.74em;text-transform:uppercase;letter-spacing:0.06em;color:var(--muted);line-height:1.2;margin-bottom:0.5mm}
.f-value{line-height:1.3;overflow-wrap:anywhere}
.f-value p{margin:0}
table.fields{width:100%;border-collapse:collapse}
.fields th{width:34%;text-align:left;font-weight:700;padding:calc(1.4mm*var(--sp)) 2mm;vertical-align:top}
.fields td{padding:calc(1.4mm*var(--sp)) 2mm;vertical-align:top}
.fields td p{margin:0}
.fields.lines-rows th,.fields.lines-rows td{border-bottom:0.2mm solid var(--line)}
.fields.lines-all th,.fields.lines-all td{border:0.2mm solid var(--line)}
.fields.lines-none th,.fields.lines-none td{padding:calc(0.8mm*var(--sp)) 2mm 0 0}
.text p{margin:0 0 0.8em}
.text p:last-child{margin-bottom:0}
.text.small{font-size:0.76em;line-height:1.3;color:#2b3138}
.text.justify{text-align:justify}
.text.center{text-align:center}
.text.cols2{column-count:2;column-gap:6mm}
.text.cols2 p{break-inside:avoid}
h2.heading{margin:0;font-weight:700;font-size:1.4em;line-height:1.2}
h2.heading.l1{font-size:1.9em}
hr.divider{border:0;border-top:0.25mm solid var(--line);margin:0;width:100%}
.columns{display:grid;grid-template-columns:1fr 1fr;gap:6mm}
.columns .col{display:flex;flex-direction:column;gap:calc(4mm*var(--sp));min-width:0}
.sig-row{display:flex}
.sig-row.center{justify-content:center}
.sig-row.right{justify-content:flex-end}
.sig{display:inline-block;text-align:center}
.sig .line{border-top:0.35mm solid var(--text);margin-bottom:1mm}
.sig .label{font-size:0.82em;color:var(--muted)}
.sig .sig-img{height:14mm;display:flex;align-items:flex-end;justify-content:center;margin-bottom:0.5mm}
.sig .sig-img img{max-height:14mm;max-width:100%;object-fit:contain}
.sig .sig-consent{font-size:0.72em;line-height:1.3;text-align:left;margin-bottom:1mm;overflow-wrap:anywhere}
.sig .sig-consent-detail{font-size:0.88em;color:var(--muted)}
table.items{width:100%;border-collapse:collapse}
.items th{text-align:left;font-weight:700;padding:calc(1.6mm*var(--sp)) 2mm;font-size:0.85em;text-transform:uppercase;letter-spacing:0.05em}
.items td{padding:calc(1.6mm*var(--sp)) 2mm;border-bottom:0.2mm solid var(--line);vertical-align:top}
.items .num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.items tfoot td{border-bottom:0;background:none}
.items tfoot .total td{font-weight:800;border-top:0.4mm solid var(--text);font-size:1.05em}
.item-desc{font-size:0.85em;color:var(--muted)}
table.summary{border-collapse:collapse;margin-left:auto;min-width:70mm}
.summary th{text-align:left;font-weight:400;padding:1.2mm 6mm 1.2mm 0}
.summary td{padding:1.2mm 0;text-align:right;font-variant-numeric:tabular-nums}
.summary .total th,.summary .total td{font-weight:800;border-top:0.4mm solid var(--text);font-size:1.15em}
.payment{display:flex;gap:6mm;align-items:flex-start}
.payment table{flex:1}
.pay-qr{text-align:center;font-size:0.8em}
.pay-qr img{width:32mm;height:32mm;display:block}
.stamp{display:inline-block;text-align:center;min-width:48mm}
.stamp-img{display:flex;align-items:flex-end;justify-content:center;min-height:6mm}
.stamp img{display:block;margin:0 auto}
.stamp .line{border-top:0.35mm solid var(--text);margin-top:1mm;padding-top:1mm;font-size:0.82em;color:var(--muted)}
.qr{display:flex;align-items:center;gap:3mm;text-align:left}
.qr img{display:block}
.qr-text{font-size:0.85em;max-width:40mm;color:var(--muted)}
.contact{font-size:0.78em;color:var(--muted)}
.muted{color:var(--muted);font-size:0.9em}
.photo-page .photo{flex:1 1 auto;display:flex;align-items:center;justify-content:center;min-height:0;margin-top:4mm}
.photo-page .photo img{width:100%;max-height:230mm;object-fit:contain}
.photo-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}
.photo-grid img{width:100%;height:45mm;object-fit:cover}
${styleCss}
${editor ? EDITOR_CSS : ""}
@media print{body{background:#fff;padding:0}.page{box-shadow:none;margin:0}}
/* Řádek tabulky, podpisy a menší bloky se přes hranici listu nedělí – platí
   pro tisk z JobiDocs, serverové PDF i tisk z prohlížeče. */
.items tbody tr,.bottom,.sig-row,.blk-fields,.blk-columns,.blk-vatSummary,.blk-payment{break-inside:avoid;page-break-inside:avoid}
${browserPrint ? "" : `/* Tisk z JobiDocs a serverové PDF (Chromium): okraje papíru drží @page, ne
   výplň .page. Výplň platí jen pro první list – dlouhý doklad, který přeteče
   na další list, na něm jinak začíná i končí u hrany papíru. Na obrazovce
   (náhled, editor, měření) zůstává výplň, aby náhled vypadal jako papír. */
@media print{.page{width:auto;padding:0;min-height:${mm(Math.max(0, 296.6 - (Number(m.top) || 0) - (Number(m.bottom) || 0)))}}}`}
${browserPrint ? `/* Tisk z prohlížeče: papír řídí prohlížeč a Safari na iOS nechá na obsah
   jen ~249 mm z A4. Co se přes tu hranici nevejde, se rozřízne – proto:
   - fotka na výšku smí mít nejvýš 190 mm (s hlavičkou a okraji je to ~223 mm),
     jinak každá fotostránka vyrobí druhý, skoro prázdný list;
   - řádek tabulky, podpisový blok a menší bloky se přes hranici stránky
     nedělí, ale jdou celé na další list.
   Musí být AŽ ZA ostatními pravidly – přebíjí .photo-page .photo img výš. */
.photo-page .photo img{max-height:190mm}` : ""}
`;
}
var EDITOR_CSS = `
body{background:#e6eaee;padding:8mm 0}
.page{box-shadow:0 2px 14px rgba(0,0,0,.18);margin:0 auto 8mm}
.ph,.ph-note,.ph-title{color:#8a94a0;font-style:italic}
.ph-title{font-style:italic;text-transform:none;letter-spacing:0;color:#9aa4ae;border-bottom-color:transparent}
.ph-box{display:flex;align-items:center;justify-content:center;border:0.4mm dashed #b5bec7;border-radius:1mm;color:#8a94a0;font-size:0.75em;padding:1mm;text-align:center}
.ph-note{border:0.4mm dashed #b5bec7;border-radius:1mm;padding:2mm 3mm;font-size:0.9em}
.col-empty{min-height:12mm}
.slot.empty{min-height:12mm;border:0.4mm dashed #c4ccd4;border-radius:1mm;justify-content:center;align-items:center;position:relative}
.slot.empty::after{display:block;font-size:0.7em;color:#9aa4ae;content:"+ prvek";font-style:italic}
.slot.empty:hover{border-color:#2563eb;background:rgba(37,99,235,.04)}
.bottom.all-empty{display:grid}
[data-block],[data-slot-item]{position:relative;cursor:pointer;border-radius:0.8mm;outline:0.35mm solid transparent;outline-offset:1.2mm;transition:outline-color .12s}
[data-block]:hover,[data-slot-item]:hover{outline-color:rgba(37,99,235,.35)}
.selected{outline-color:#2563eb !important}
[data-edit]{cursor:text;border-radius:0.5mm}
[data-edit]:hover{background:rgba(37,99,235,.06)}
[data-edit][contenteditable="true"]{outline:0.35mm solid #2563eb;outline-offset:0.8mm;background:#fff;cursor:text;min-width:8mm;min-height:1em}
.var{display:inline-block;background:#e0ecff;color:#1e40af;border-radius:0.8mm;padding:0 1.2mm;margin:0 0.3mm;font-size:0.92em;line-height:1.3;white-space:nowrap;font-style:normal;user-select:all}
.dragging{opacity:.4}
.drop-target{outline:0.5mm dashed #2563eb !important;outline-offset:1mm;background:rgba(37,99,235,.06)}
.drop-before{box-shadow:0 -0.8mm 0 0 #2563eb}
.drop-after{box-shadow:0 0.8mm 0 0 #2563eb}
.ins{height:0;position:relative;margin:calc(-2.25mm*var(--sp)) 0}
.ins::before{content:"";position:absolute;left:0;right:0;top:-3mm;height:6mm}
.ins .ins-btn{position:absolute;left:50%;top:0;transform:translate(-50%,-50%);width:6mm;height:6mm;border-radius:50%;background:#2563eb;color:#fff;font-size:4mm;line-height:6mm;text-align:center;font-weight:700;opacity:0;transition:opacity .12s;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25);z-index:5;font-style:normal}
.ins::after{content:"";position:absolute;left:0;right:0;top:0;border-top:0.35mm dashed #2563eb;opacity:0;transition:opacity .12s}
.ins:hover .ins-btn,.ins:hover::after{opacity:1}
.etb{position:absolute;z-index:20;display:flex;gap:0.5mm;background:#1f2937;border-radius:1.5mm;padding:0.8mm;box-shadow:0 2px 8px rgba(0,0,0,.3);font-style:normal}
.etb button{border:0;background:transparent;color:#fff;width:6mm;height:6mm;border-radius:1mm;font-size:3.4mm;line-height:6mm;cursor:pointer;padding:0;font-family:inherit}
.etb button:hover{background:rgba(255,255,255,.18)}
.etb .grip{display:inline-block;color:#fff;width:6mm;height:6mm;border-radius:1mm;font-size:3.4mm;line-height:6mm;text-align:center;cursor:grab;user-select:none;-webkit-user-select:none}
.etb .grip:hover{background:rgba(255,255,255,.18)}
.etb button.danger:hover{background:#dc2626}
.etb .sep{width:0.3mm;background:rgba(255,255,255,.25);margin:1mm 0.5mm}
.etb.edit{background:#2563eb}
.rtb{position:absolute;right:-1mm;top:0;transform:translateY(-100%);z-index:19;display:none;gap:0.3mm;background:#374151;border-radius:1.2mm;padding:0.5mm}
.rtb button{border:0;background:transparent;color:#fff;width:5mm;height:5mm;border-radius:0.8mm;font-size:3mm;line-height:5mm;cursor:pointer;padding:0}
.rtb button:hover{background:rgba(255,255,255,.2)}
.f-cell:hover>.rtb,.f-row:hover .rtb{display:flex}
.f-cell,.f-row th{position:relative}
`;
var FIT_SKRIPT = `
(function(){
  var root=document.documentElement,FIT=root.getAttribute('data-fit-mode')==='onePage',base=parseFloat(root.getAttribute('data-font-base')||'10')||10,done=false;
  function hide(i){if(i&&i.hasAttribute&&i.hasAttribute('data-hide-on-error'))i.style.display='none';}
  document.addEventListener('error',function(e){hide(e.target);},true);
  [].forEach.call(document.images,function(i){if(i.complete&&!i.naturalWidth)hide(i);});
  function px(mmv){var d=document.createElement('div');d.style.cssText='position:absolute;visibility:hidden;height:'+mmv+'mm;width:1px;top:0;left:0';document.body.appendChild(d);var h=d.getBoundingClientRect().height;d.remove();return h;}
  function main(){return document.querySelector('.page[data-main]');}
  function overflow(){var p=main();if(!p)return 0;return p.getBoundingClientRect().height-px(296.6);}
  function apply(fs,sp){root.style.setProperty('--fs',fs+'pt');root.style.setProperty('--sp',String(sp));}
  function finish(pages,fs,over){if(done)return;done=true;root.dataset.fit='done';root.dataset.pages=String(pages);root.dataset.fontSize=String(fs);root.dataset.overflow=over?'1':'0';try{if(window.parent&&window.parent!==window)window.parent.postMessage({source:'jobidocs-doc',type:'fit',pages:pages,fontSize:fs,overflow:!!over},'*');}catch(e){}}
  function run(){
    try{
      var steps=[[base,1],[base-0.5,1],[base-0.5,0.85],[base-1,0.85],[base-1,0.7],[base-1.5,0.7],[base-2,0.6],[base-2.5,0.5]];
      var chosen=steps[0];apply(chosen[0],chosen[1]);
      if(FIT){for(var i=0;i<steps.length;i++){apply(steps[i][0],steps[i][1]);chosen=steps[i];if(overflow()<=0.5)break;}}
      var over=overflow();var pages=document.querySelectorAll('.page').length;
      var extra=0;
      if(over>0.5){var mp=main(),cs=getComputedStyle(mp),pad=(parseFloat(cs.paddingTop)||0)+(parseFloat(cs.paddingBottom)||0),list=px(296.6)-pad;extra=list>1?Math.max(1,Math.ceil((mp.getBoundingClientRect().height-pad-0.5)/list)-1):1;}
      pages+=extra;
      var tots=document.querySelectorAll('[data-page-total]');
      var n=0;
      document.querySelectorAll('.page').forEach(function(p){n+=1+(p.hasAttribute('data-main')?extra:0);p.querySelectorAll('[data-page-no]').forEach(function(e){e.textContent=String(n)});});
      for(var j=0;j<tots.length;j++)tots[j].textContent=String(pages);
      finish(pages,chosen[0],over>0.5);
    }catch(e){finish(1,base,false);}
  }
  window.addEventListener('error',function(){finish(1,base,false);});
  function ready(){var imgs=[].slice.call(document.images).filter(function(i){return !i.complete});var ps=imgs.map(function(i){return new Promise(function(r){i.onload=i.onerror=r})});var f=(document.fonts&&document.fonts.ready)?document.fonts.ready:Promise.resolve();return Promise.all(ps.concat([f]));}
  var t=setTimeout(run,3000);
  ready().then(function(){clearTimeout(t);run();},function(){clearTimeout(t);run();});
})();
`;
function variableLabelsJson() {
  const o = {};
  for (const v of VARIABLES) o[v.key] = v.label;
  return JSON.stringify(o);
}
var EDITOR_SKRIPT = `
(function(){
  var VARS=${variableLabelsJson()};
  var selected=null,editing=null,editOrig='',dragging=null,savedRange=null,toolbar=null,dragOff=[];
  function post(m){m.source='jobidocs-doc';try{window.parent.postMessage(m,'*');}catch(e){}}
  function q(sel){return document.querySelector(sel);}
  function all(sel){return [].slice.call(document.querySelectorAll(sel));}
  function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}

  // ---- výběr + plovoucí lišta ----
  function clearSel(){all('.selected').forEach(function(x){x.classList.remove('selected')});if(toolbar){toolbar.remove();toolbar=null;}selected=null;}
  function select(el,notify){if(editing&&editing!==el&&!el.contains(editing))finishEdit(true);clearSel();if(!el)return;selected=el;el.classList.add('selected');showToolbar(el);if(notify){var k=el.hasAttribute('data-block')?'block':el.hasAttribute('data-slot-item')?'slotItem':'slot';post({type:'select',kind:k,id:el.getAttribute('data-block')||el.getAttribute('data-slot-item')||el.getAttribute('data-slot')});}}
  function btn(label,title,cls,fn){var b=document.createElement('button');b.type='button';b.textContent=label;b.title=title;if(cls)b.className=cls;b.addEventListener('mousedown',function(e){e.preventDefault();e.stopPropagation();});b.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();fn();});return b;}
  function showToolbar(el){if(toolbar)toolbar.remove();toolbar=document.createElement('div');toolbar.className='etb';var isBlock=el.hasAttribute('data-block'),isItem=el.hasAttribute('data-slot-item'),isSlot=el.hasAttribute('data-slot');
    if(isBlock||isItem){var g=document.createElement('span');g.className='grip';g.textContent='⋮⋮';g.title='Táhnout';g.setAttribute('role','button');g.draggable=true;g.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();});g.addEventListener('dragstart',function(e){e.stopPropagation();if(editing){e.preventDefault();return;}startDrag(el,e);});g.addEventListener('dragend',endDrag);toolbar.appendChild(g);}
    if(isBlock){toolbar.appendChild(btn('↑','Posunout výš','',function(){post({type:'moveBy',id:el.getAttribute('data-block'),delta:-1});}));toolbar.appendChild(btn('↓','Posunout níž','',function(){post({type:'moveBy',id:el.getAttribute('data-block'),delta:1});}));toolbar.appendChild(btn('⧉','Duplikovat','',function(){post({type:'duplicate',id:el.getAttribute('data-block')});}));}
    if(isSlot){toolbar.appendChild(btn('+','Přidat prvek','',function(){post({type:'addSlotItem',slot:el.getAttribute('data-slot')});}));}
    if(isBlock||isItem){toolbar.appendChild(btn('⚙','Vlastnosti','',function(){post({type:'properties'});}));var s=document.createElement('span');s.className='sep';toolbar.appendChild(s);toolbar.appendChild(btn('✕','Odebrat','danger',function(){post({type:'delete'});}));}
    el.appendChild(toolbar);positionToolbar(el);}
  function positionToolbar(el){if(!toolbar)return;var r=el.getBoundingClientRect();toolbar.style.right='0';toolbar.style.top='0';toolbar.style.transform='translateY(calc(-100% - 1.5mm))';if(r.top<40){toolbar.style.top='';toolbar.style.bottom='0';toolbar.style.transform='translateY(calc(100% + 1.5mm))';}}

  // ---- úpravy textu v dokumentu ----
  function chipify(src){var out='',re=/\\{\\{\\s*([\\w.]+)\\s*\\}\\}/g,last=0,m;while((m=re.exec(src))){out+=esc(src.slice(last,m.index)).replace(/\\n/g,'<br>');out+='<span class="var" contenteditable="false" data-var="'+esc(m[1])+'">'+esc(VARS[m[1]]||m[1])+'</span>';last=m.index+m[0].length;}out+=esc(src.slice(last)).replace(/\\n/g,'<br>');return out;}
  function serialize(el){var out='';function walk(n){for(var i=0;i<n.childNodes.length;i++){var c=n.childNodes[i];if(c.nodeType===3){out+=c.nodeValue;}else if(c.nodeType===1){var tag=c.tagName;if(c.classList.contains('var')){out+='{{'+c.getAttribute('data-var')+'}}';}else if(tag==='BR'){out+='\\n';}else if(tag==='DIV'||tag==='P'){if(out&&!/\\n$/.test(out))out+='\\n';walk(c);if(!/\\n$/.test(out))out+='\\n';}else{walk(c);}}}}walk(el);return out.replace(/\\u00a0/g,' ').replace(/\\n+$/,'');}
  function dragOffFor(el){var a=el;while(a&&a!==document.body){if(a.getAttribute&&a.getAttribute('draggable')==='true'){a.setAttribute('draggable','false');dragOff.push(a);}a=a.parentElement;}}
  function dragOn(){dragOff.forEach(function(a){a.setAttribute('draggable','true')});dragOff=[];}
  function startEdit(el){if(editing===el)return;if(editing)finishEdit(true);editing=el;dragOffFor(el);editOrig=el.innerHTML;el.innerHTML=chipify(el.getAttribute('data-src')||'')||'';el.setAttribute('contenteditable','true');el.setAttribute('spellcheck','false');el.focus();var sel=window.getSelection(),range=document.createRange();range.selectNodeContents(el);range.collapse(false);sel.removeAllRanges();sel.addRange(range);var owner=el.closest('[data-block],[data-slot-item]');if(owner&&owner!==selected)select(owner,true);if(toolbar){toolbar.classList.add('edit');var vb=btn('{ }','Vložit údaj (proměnnou)','',function(){saveRange();post({type:'pickVariable'});});vb.style.width='auto';vb.style.padding='0 1.5mm';vb.textContent='＋ údaj';toolbar.insertBefore(vb,toolbar.firstChild);}}
  function finishEdit(commit){if(!editing)return;var el=editing;editing=null;dragOn();var value=serialize(el);el.removeAttribute('contenteditable');if(commit&&value!==(el.getAttribute('data-src')||'')){el.setAttribute('data-src',value);post({type:'edit',target:el.getAttribute('data-edit'),value:value});}else{el.innerHTML=editOrig;}if(toolbar)toolbar.classList.remove('edit');}
  function saveRange(){var s=window.getSelection();if(s&&s.rangeCount>0&&editing&&editing.contains(s.getRangeAt(0).startContainer))savedRange=s.getRangeAt(0).cloneRange();}
  function insertVariable(key,label){if(!editing)return;editing.focus();var s=window.getSelection();if(savedRange){s.removeAllRanges();s.addRange(savedRange);}var r=s.rangeCount?s.getRangeAt(0):null;if(!r){r=document.createRange();r.selectNodeContents(editing);r.collapse(false);}r.deleteContents();var chip=document.createElement('span');chip.className='var';chip.setAttribute('contenteditable','false');chip.setAttribute('data-var',key);chip.textContent=label||VARS[key]||key;r.insertNode(chip);var sp=document.createTextNode(' ');chip.parentNode.insertBefore(sp,chip.nextSibling);r.setStartAfter(sp);r.collapse(true);s.removeAllRanges();s.addRange(r);}
  document.addEventListener('selectionchange',saveRange);
  document.addEventListener('paste',function(e){if(!editing)return;e.preventDefault();var t=(e.clipboardData||window.clipboardData).getData('text/plain');document.execCommand('insertText',false,t);});
  document.addEventListener('focusout',function(e){if(editing&&e.target===editing)setTimeout(function(){if(editing===e.target&&document.activeElement!==e.target)finishEdit(true);},0);});

  // ---- klikání ----
  document.addEventListener('mousedown',function(e){if(editing&&!editing.contains(e.target)&&!(toolbar&&toolbar.contains(e.target)))finishEdit(true);});
  document.addEventListener('click',function(e){
    if(toolbar&&toolbar.contains(e.target))return;
    var ins=e.target.closest('.ins');if(ins){e.preventDefault();post({type:'insertBlock',index:Number(ins.getAttribute('data-insert'))});return;}
    var ed=e.target.closest('[data-edit]');
    var owner=e.target.closest('[data-block],[data-slot-item]');
    if(ed&&editing===ed)return;
    if(ed&&owner){if(selected===owner||e.detail>=2){e.preventDefault();select(owner,true);startEdit(ed);return;}}
    if(owner){e.preventDefault();select(owner,true);return;}
    var slot=e.target.closest('[data-slot]');if(slot){e.preventDefault();select(slot,true);if(slot.classList.contains('empty'))post({type:'addSlotItem',slot:slot.getAttribute('data-slot')});return;}
    clearSel();post({type:'select',kind:'none'});
  });
  document.addEventListener('dblclick',function(e){var ed=e.target.closest('[data-edit]');if(ed&&editing!==ed){e.preventDefault();var owner=ed.closest('[data-block],[data-slot-item]');if(owner)select(owner,true);startEdit(ed);}});

  // ---- klávesy ----
  document.addEventListener('keydown',function(e){
    var meta=e.metaKey||e.ctrlKey;
    if(editing){if(e.key==='Escape'){e.preventDefault();finishEdit(false);return;}var multi=editing.hasAttribute('data-multiline');if(e.key==='Enter'&&(!multi||meta)){e.preventDefault();finishEdit(true);return;}if(meta&&e.key.toLowerCase()==='z'){e.preventDefault();}return;}
    if(meta&&e.key.toLowerCase()==='z'){e.preventDefault();post({type:e.shiftKey?'redo':'undo'});return;}
    if(meta&&e.key.toLowerCase()==='d'&&selected&&selected.hasAttribute('data-block')){e.preventDefault();post({type:'duplicate',id:selected.getAttribute('data-block')});return;}
    if(e.key==='Escape'){clearSel();post({type:'select',kind:'none'});return;}
    if((e.key==='Delete'||e.key==='Backspace')&&selected&&!selected.hasAttribute('data-slot')){e.preventDefault();post({type:'delete'});return;}
    if(e.key==='Enter'&&selected){var ed=selected.querySelector('[data-edit]');if(ed){e.preventDefault();startEdit(ed);}}
  });

  // ---- řádky tabulky údajů ----
  all('.f-cell,.f-row').forEach(function(cell){var id=cell.getAttribute('data-row');var tb=document.createElement('div');tb.className='rtb';tb.appendChild(btn('↑','Řádek výš','',function(){post({type:'rowMove',id:id,delta:-1});}));tb.appendChild(btn('↓','Řádek níž','',function(){post({type:'rowMove',id:id,delta:1});}));tb.appendChild(btn('+','Přidat řádek pod','',function(){post({type:'rowAdd',afterId:id});}));tb.appendChild(btn('✕','Odebrat řádek','',function(){post({type:'rowDelete',id:id});}));(cell.tagName==='TR'?cell.querySelector('th'):cell).appendChild(tb);});

  // ---- přetahování ----
  function startDrag(el,e){dragging={kind:el.hasAttribute('data-slot-item')?'slotItem':'block',id:el.getAttribute('data-slot-item')||el.getAttribute('data-block'),el:el};el.classList.add('dragging');try{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragging.id);e.dataTransfer.setDragImage(el,10,10);}catch(x){}}
  function clearDrop(){all('.drop-target,.drop-before,.drop-after').forEach(function(x){x.classList.remove('drop-target');x.classList.remove('drop-before');x.classList.remove('drop-after');});}
  function endDrag(){if(dragging&&dragging.el)dragging.el.classList.remove('dragging');clearDrop();dragging=null;}
  document.addEventListener('drop',function(e){if(dragging)e.preventDefault();});
  var body=q('.body[data-main]');
  all('[data-block],[data-slot-item]').forEach(function(el){var isSlot=el.hasAttribute('data-slot-item');var isTop=!isSlot&&body&&el.parentElement===body;if(!isSlot&&!isTop)return;el.setAttribute('draggable','true');el.addEventListener('dragstart',function(e){if(editing){e.preventDefault();return;}startDrag(el,e);e.stopPropagation();});el.addEventListener('dragend',endDrag);});
  all('[data-slot]').forEach(function(slot){slot.addEventListener('dragover',function(e){if(!dragging||dragging.kind!=='slotItem')return;e.preventDefault();e.dataTransfer.dropEffect='move';clearDrop();slot.classList.add('drop-target');});slot.addEventListener('dragleave',function(){slot.classList.remove('drop-target');});slot.addEventListener('drop',function(e){if(!dragging||dragging.kind!=='slotItem')return;e.preventDefault();var items=all('[data-slot-item]').filter(function(i){return i.parentElement===slot});var idx=items.length;for(var i=0;i<items.length;i++){var r=items[i].getBoundingClientRect();if(e.clientY<r.top+r.height/2){idx=i;break;}}post({type:'moveSlotItem',id:dragging.id,toSlot:slot.getAttribute('data-slot'),index:idx});clearDrop();});});
  if(body){body.addEventListener('dragover',function(e){if(!dragging||dragging.kind!=='block')return;e.preventDefault();e.dataTransfer.dropEffect='move';clearDrop();var t=e.target.closest('[data-block]');while(t&&t.parentElement!==body)t=t.parentElement.closest('[data-block]');if(t){var r=t.getBoundingClientRect();t.classList.add(e.clientY<r.top+r.height/2?'drop-before':'drop-after');}else body.classList.add('drop-target');});
    body.addEventListener('drop',function(e){if(!dragging||dragging.kind!=='block')return;e.preventDefault();var blocks=[].slice.call(body.children).filter(function(c){return c.hasAttribute('data-block')});var idx=blocks.length;for(var i=0;i<blocks.length;i++){var r=blocks[i].getBoundingClientRect();if(e.clientY<r.top+r.height/2){idx=i;break;}}post({type:'moveBlock',id:dragging.id,toIndex:idx});clearDrop();});}

  // ---- zprávy od editoru ----
  window.addEventListener('message',function(e){var m=e.data||{};
    if(m.type==='jobidocs:select'){var el=null;if(m.kind==='block')el=q('[data-block="'+m.id+'"]');if(m.kind==='slotItem')el=q('[data-slot-item="'+m.id+'"]');if(m.kind==='slot')el=q('[data-slot="'+m.id+'"]');if(el){if(selected!==el)select(el,false);if(m.scroll)el.scrollIntoView({block:'nearest',behavior:'smooth'});}else{clearSel();}}
    if(m.type==='jobidocs:insertVariable')insertVariable(m.key,m.label);
    if(m.type==='jobidocs:edit'&&m.kind&&m.id){var owner=m.kind==='block'?q('[data-block="'+m.id+'"]'):q('[data-slot-item="'+m.id+'"]');var ed=owner&&owner.querySelector('[data-edit]');if(ed){select(owner,false);startEdit(ed);}}
  });
  window.addEventListener('resize',function(){if(selected)positionToolbar(selected);});
  post({type:'ready'});
})();
`;
function renderDocument(input) {
  const { template, data, brand, theme, options } = input;
  const editor = options.mode === "editor";
  const ctx = {
    data,
    brand,
    theme,
    template,
    editor,
    placeholders: editor && options.showPlaceholders === true,
    currency: bezpecnaMena(data.totals?.currency)
  };
  const rendered = template.blocks.map((b) => renderBlock(ctx, b));
  let bodyHtml;
  if (editor) {
    const ins = (i) => `<div class="ins" data-insert="${i}"><span class="ins-btn" title="Vložit blok sem">+</span></div>`;
    const parts = [ins(0)];
    rendered.forEach((html, i) => {
      if (html) parts.push(html, ins(i + 1));
    });
    bodyHtml = parts.join("");
  } else {
    bodyHtml = rendered.join("");
  }
  const mainPage = `<section class="page" data-main data-page="1">${renderHeader(ctx)}<main class="body" data-main>${bodyHtml}</main>${renderBottom(ctx)}</section>`;
  const photoBlock = template.blocks.find((b) => b.type === "photos" && b.mode === "pages");
  let photoPages = "";
  if (photoBlock && data.photos && data.photos.length > 0 && blockVisible(ctx, photoBlock)) {
    const n = data.photos.length;
    photoPages = data.photos.map((url, i) => {
      const title = `${photoBlock.title?.trim() ? sub(ctx, photoBlock.title) : "Fotodokumentace"} ${i + 1}/${n}`;
      return `<section class="page photo-page" data-page="${i + 2}">${renderHeader(ctx, title)}<div class="photo"><img src="${attr(url)}" alt="Foto ${i + 1}" data-hide-on-error></div></section>`;
    }).join("");
  }
  const fontLink = theme.font === "roboto" ? `<style>${ROBOTO_FONT_FACES}</style>` : theme.font === "inter" ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700;800&display=swap">` : "";
  return `<!DOCTYPE html>
<html lang="cs" data-fit-mode="${template.page.fit === "onePage" ? "onePage" : "auto"}" data-font-base="${Number(template.page.fontSize) || 10}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(data.title?.trim() || DOC_TYPE_LABELS[template.docType])}${data.number ? " " + escapeHtml(data.number) : ""}</title>
${fontLink}
<style>${css(template, theme, editor, options.browserPrint === true)}</style>
</head>
<body class="${editor ? "mode-editor" : "mode-print"} style-${tridniHodnota(theme.style, ["modern", "plain", "form"], "modern")}">
${mainPage}${photoPages}
<script>${FIT_SKRIPT}</script>
${editor ? `<script>${EDITOR_SKRIPT}</script>` : ""}
</body>
</html>`;
}

// jobidocs/core/migrate.ts
var V1_SECTION_KEYS = {
  zakazkovy_list: "ticketList",
  zarucni_list: "warrantyCertificate",
  diagnosticky_protokol: "diagnosticProtocol",
  prijemka_reklamace: "prijemkaReklamace",
  vydejka_reklamace: "vydejkaReklamace",
  faktura: "faktura",
  smlouva_zapujcka: "smlouvaZapujcka"
};
var str = (v) => typeof v === "string" && v.trim() ? v.trim() : void 0;
var isHex = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
function isV2(raw) {
  return !!raw && typeof raw === "object" && raw.schemaVersion === 2 && typeof raw.templates === "object";
}
function documentsFromConfig(config) {
  if (!config || typeof config !== "object") return defaultDocuments();
  const c = config;
  if (isV2(c.v2)) return c.v2;
  if (isV2(c)) return c;
  return migrateV1Config(c);
}
function migrateV1Config(v1) {
  const docs = defaultDocuments();
  docs.brand = {
    logoUrl: str(v1.logoUrl),
    stampUrl: str(v1.stampUrl),
    letterheadPdfUrl: str(v1.letterheadPdfUrl),
    reviewUrl: v1.reviewUrlType === "google" && str(v1.googlePlaceId) ? `https://search.google.com/local/writereview?placeid=${str(v1.googlePlaceId)}` : str(v1.reviewUrl),
    reviewText: str(v1.reviewText) ?? docs.brand.reviewText
  };
  docs.theme = {
    ...DEFAULT_THEME,
    color: v1.colorMode === "bw" ? "bw" : "color",
    accent: isHex(v1.designAccentColor) ? v1.designAccentColor : DEFAULT_THEME.accent
  };
  const hasAnyV1Doc = Object.values(V1_SECTION_KEYS).some((k) => v1[k] && typeof v1[k] === "object");
  if (!hasAnyV1Doc) return docs;
  for (const docType of Object.keys(V1_SECTION_KEYS)) {
    const old = v1[V1_SECTION_KEYS[docType]];
    if (!old || typeof old !== "object") continue;
    const t = defaultTemplate(docType);
    let changed = false;
    const legal = str(old.legalText);
    if (legal) {
      const target = t.blocks.find((b) => b.type === "text" && b.size === "small" && b.content.length > 80);
      if (target) {
        target.content = legal;
        changed = true;
      }
    }
    const custom = old.customBlocks ?? {};
    const order = Array.isArray(old.sectionOrder) ? old.sectionOrder : Object.keys(custom).map((k) => `custom-${k}`);
    for (const key of order) {
      if (!key.startsWith("custom-")) continue;
      const blk = custom[key.slice(7)];
      if (!blk) continue;
      const content = str(blk.content);
      if (blk.type === "heading" && content) {
        t.blocks.push({ id: newId(), type: "heading", text: content, level: 2 });
        changed = true;
      } else if ((blk.type === "text" || blk.type == null) && content) {
        t.blocks.push({ id: newId(), type: "text", title: blk.showHeading === false ? void 0 : str(blk.headingText), content: plainFromV1Rich(content), size: "normal" });
        changed = true;
      }
    }
    const qrFlag = {
      zakazkovy_list: v1.qrOnTicketList,
      zarucni_list: v1.qrOnWarranty,
      diagnosticky_protokol: v1.qrOnDiagnostic,
      prijemka_reklamace: v1.qrOnPrijemka,
      vydejka_reklamace: v1.qrOnVydejka,
      faktura: false,
      smlouva_zapujcka: false
    };
    if (docs.brand.reviewUrl && qrFlag[docType] === true) {
      t.slots.bottomCenter.push({ id: newId("s"), type: "qr", size: 22 });
      changed = true;
    }
    if (changed) docs.templates[docType] = t;
  }
  return docs;
}
function plainFromV1Rich(html) {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
export {
  documentsFromConfig,
  normalizeDocuments,
  renderDocument,
  templateFor
};
