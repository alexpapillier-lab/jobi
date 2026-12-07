import qrcode from "https://esm.sh/qrcode-generator@2.0.4";
import { escapeHtml } from "./html.ts";
import { formatujCastku, formatujDatum } from "./penize.ts";
import { buildSpayd } from "./spayd.ts";

/**
 * Faktura za předplatné Jobi jako HTML (pro PDF přes Cloudflare) a QR platba.
 * Používá edge funkce jobi-faktury; údaje jsou zmrazené v řádku jobi_faktury.
 */

export type Adresa = { nazev?: string; ulice?: string; mesto?: string; psc?: string; ico?: string; dic?: string; rejstrik?: string; platceDph?: boolean };
export type PolozkaFaktury = { poradi: number; druh: string; nazev: string; popis: string | null; mnozstvi: number; jednotka: string; cena_jednotkova: number; castka: number; dph_rezim: string };
export type Faktura = {
  id: string; cislo: string; vs: string; service_id: string | null; obdobi: string; mesicu?: number; popis: string; castka: number;
  odberatel: Adresa; dodavatel: Adresa; ucet: string; email: string | null;
  vystaveno: string; splatnost: string; stav: string; odeslano_at: string | null;
  /** predplatne | doplatek | jednorazova | opravna (starší řádky bez druhu = předplatné). */
  druh?: string; uhrazeno?: number; start_po_uhrade?: boolean;
  /** Řádky faktury (jobi_faktury_polozky); bez nich se tiskne jeden řádek z popisu. */
  polozky?: PolozkaFaktury[];
  /** Číslo opravované faktury u opravného dokladu. */
  opravuje_cislo?: string | null;
};

/** Kolik zbývá zaplatit (částečná úhrada, kredit). */
export function zbyvaZaplatit(f: Pick<Faktura, "castka" | "uhrazeno" | "druh" | "stav">): number {
  if (f.druh === "opravna" || f.stav === "stornovana") return 0;
  return Math.max(0, Math.round((Number(f.castka) - Number(f.uhrazeno ?? 0)) * 100) / 100);
}

export function nadpisFaktury(f: Pick<Faktura, "druh">): string {
  return f.druh === "opravna" ? "Opravný doklad" : "Faktura";
}

export function podnadpisFaktury(f: Pick<Faktura, "druh" | "opravuje_cislo">): string {
  switch (f.druh) {
    case "opravna": return `Oprava faktury ${f.opravuje_cislo ?? ""}`.trim();
    case "jednorazova": return "Služby Jobi";
    case "doplatek": return "Doplatek předplatného Jobi";
    default: return "Předplatné aplikace Jobi";
  }
}

function utf8(text: string): string {
  return Array.from(new TextEncoder().encode(text)).map((b) => String.fromCharCode(b)).join("");
}

export function qrKod(data: string) {
  const qr = qrcode(0, "M");
  qr.addData(utf8(data), "Byte");
  qr.make();
  return qr;
}

export function spaydFaktury(f: Faktura): string | null {
  const castka = zbyvaZaplatit(f);
  if (castka <= 0) return null;
  return buildSpayd({ bankAccount: f.ucet, iban: /^[A-Z]{2}\d/.test(f.ucet.replace(/\s/g, "")) ? f.ucet : null, amount: castka, vs: f.vs, currency: "CZK", message: `Faktura ${f.cislo}` });
}

function mnozstviText(p: PolozkaFaktury): string {
  const n = Number(p.mnozstvi);
  return `${Number.isInteger(n) ? n : n.toLocaleString("cs-CZ")} ${p.jednotka || "ks"}`;
}

export const kc = (n: number) => formatujCastku(Number(n) || 0, "CZK");

function adresaHtml(a: Adresa, sDic: boolean): string {
  const r = [
    `<div class="jm">${escapeHtml(a.nazev ?? "")}</div>`,
    a.ulice ? `<div>${escapeHtml(a.ulice)}</div>` : "",
    a.psc || a.mesto ? `<div>${escapeHtml([a.psc, a.mesto].filter(Boolean).join(" "))}</div>` : "",
    a.ico ? `<div>IČO: ${escapeHtml(a.ico)}</div>` : "",
    sDic && a.dic ? `<div>DIČ: ${escapeHtml(a.dic)}</div>` : "",
  ];
  return r.join("");
}

export function htmlFaktury(f: Faktura): string {
  const spayd = spaydFaktury(f);
  const polozky: PolozkaFaktury[] = f.polozky?.length
    ? [...f.polozky].sort((a, b) => a.poradi - b.poradi)
    : [{ poradi: 1, druh: f.druh ?? "predplatne", nazev: f.popis, popis: null, mnozstvi: 1, jednotka: "ks", cena_jednotkova: Number(f.castka), castka: Number(f.castka), dph_rezim: "neplatce" }];
  const viceSloupcu = polozky.some((p) => Number(p.mnozstvi) !== 1);
  const uhrazeno = Number(f.uhrazeno ?? 0);
  const zbyva = zbyvaZaplatit(f);
  const opravna = f.druh === "opravna";
  const qrSvg = spayd ? qrKod(spayd).createSvgTag({ cellSize: 3, margin: 0, scalable: true }) : "";
  const d = f.dodavatel;
  return `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><title>${escapeHtml(nadpisFaktury(f))} ${escapeHtml(f.cislo)}</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; font-size: 11pt; margin: 0; }
  h1 { font-size: 20pt; margin: 0 0 2mm; }
  .sub { color: #64748b; font-size: 10pt; }
  .hlava { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 5mm; margin-bottom: 7mm; }
  .strany { display: flex; gap: 10mm; margin-bottom: 8mm; }
  .strana { flex: 1; line-height: 1.5; }
  .strana h2 { font-size: 9pt; text-transform: uppercase; letter-spacing: .06em; color: #64748b; margin: 0 0 2mm; }
  .jm { font-weight: 700; font-size: 12pt; }
  .pozn { color: #475569; font-size: 9.5pt; margin-top: 2mm; }
  .udaje { display: grid; grid-template-columns: auto 1fr auto 1fr; gap: 1.5mm 6mm; margin-bottom: 8mm; font-size: 10.5pt; }
  .udaje .k { color: #64748b; }
  .udaje .v { font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 6mm; }
  th { text-align: left; font-size: 9pt; text-transform: uppercase; letter-spacing: .06em; color: #64748b; border-bottom: 1px solid #cbd5e1; padding: 2mm 0; }
  td { padding: 3mm 0; border-bottom: 1px solid #e2e8f0; }
  .r { text-align: right; }
  .celkem { display: flex; justify-content: space-between; align-items: center; background: #f1f5f9; border-radius: 3mm; padding: 4mm 5mm; font-size: 13pt; font-weight: 700; margin-bottom: 8mm; }
  .platba { display: flex; gap: 8mm; align-items: center; }
  .qr { width: 34mm; height: 34mm; }
  .qr svg { width: 100%; height: 100%; display: block; }
  .qrpopis { font-size: 9.5pt; color: #475569; line-height: 1.5; }
  .ppopis { color: #64748b; font-size: 9.5pt; margin-top: 1mm; }
  .souhrn { margin: -3mm 0 8mm auto; width: 70mm; font-size: 10.5pt; }
  .souhrn div { display: flex; justify-content: space-between; padding: 1mm 0; }
  .pata { margin-top: 12mm; color: #64748b; font-size: 9pt; border-top: 1px solid #e2e8f0; padding-top: 3mm; }
</style></head><body>
<div class="hlava">
  <div><h1>${escapeHtml(nadpisFaktury(f))} ${escapeHtml(f.cislo)}</h1><div class="sub">${escapeHtml(podnadpisFaktury(f))}</div></div>
  <div class="sub r">Nejsem plátce DPH</div>
</div>
<div class="strany">
  <div class="strana"><h2>Dodavatel</h2>${adresaHtml(d, false)}<div class="pozn">${escapeHtml(d.rejstrik ?? "")}<br>Nejsem plátce DPH.</div></div>
  <div class="strana"><h2>Odběratel</h2>${adresaHtml(f.odberatel, true)}</div>
</div>
<div class="udaje">
  <div class="k">Datum vystavení</div><div class="v">${escapeHtml(formatujDatum(f.vystaveno))}</div>
  <div class="k">Způsob platby</div><div class="v">Převodem</div>
  <div class="k">Datum splatnosti</div><div class="v">${escapeHtml(formatujDatum(f.splatnost))}</div>
  <div class="k">Číslo účtu</div><div class="v">${escapeHtml(f.ucet)}</div>
  <div class="k"></div><div></div>
  <div class="k">Variabilní symbol</div><div class="v">${escapeHtml(f.vs)}</div>
</div>
<table>
  <thead><tr><th>Položka</th>${viceSloupcu ? `<th class="r">Množství</th><th class="r">Cena za jednotku</th>` : ""}<th class="r">Částka</th></tr></thead>
  <tbody>${polozky.map((p) => `<tr><td>${escapeHtml(p.nazev)}${p.popis ? `<div class="ppopis">${escapeHtml(p.popis)}</div>` : ""}</td>${viceSloupcu ? `<td class="r">${escapeHtml(mnozstviText(p))}</td><td class="r">${escapeHtml(kc(p.cena_jednotkova))}</td>` : ""}<td class="r">${escapeHtml(kc(p.castka))}</td></tr>`).join("")}</tbody>
</table>
${!opravna && uhrazeno > 0 ? `<div class="souhrn"><div><span>Celkem</span><span>${escapeHtml(kc(f.castka))}</span></div><div><span>Uhrazeno</span><span>−${escapeHtml(kc(uhrazeno))}</span></div></div>` : ""}
<div class="celkem"><span>${opravna ? "Celkem k vrácení / započtení" : zbyva > 0 ? "Celkem k úhradě" : "Uhrazeno"}</span><span>${escapeHtml(kc(opravna ? Math.abs(Number(f.castka)) : zbyva > 0 ? zbyva : f.castka))}</span></div>
${qrSvg ? `<div class="platba"><div class="qr">${qrSvg}</div><div class="qrpopis"><b>QR Platba</b><br>Načtěte kód v aplikaci banky – vyplní účet, částku i variabilní symbol.</div></div>` : ""}
<div class="pata">Dodavatel není plátcem DPH.</div>
</body></html>`;
}

