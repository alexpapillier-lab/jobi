/**
 * Ukázková data pro vývoj a vizuální kontrolu (stovky servisů, dlužníci,
 * prázdno, selhání). Zapíná se jen ve vývojovém serveru adresou
 * `…/servisadmin.html?demo=300#/…` (hodnoty: počet servisů, `prazdno`,
 * `chyba`). V produkčním buildu je funkce vypnutá a data se nikdy nepoužijí.
 */
import type { PlatbaServisu } from "../lib/platbyServisu";
import { obdobiZData } from "../lib/platbyServisu";
import type { AdminData } from "./data";

const JMENA = ["Mobil servis", "Opravna u nádraží", "FixIT", "Servis Novák", "iDoktor", "Kolo centrum", "PC klinika", "Šicí stroje Dvořák", "Hodinářství Čas", "Elektro Kučera", "TechPoint", "Rychloservis"];
const MESTA = ["Praha", "Brno", "Plzeň", "Ostrava", "Olomouc", "Liberec", "Zlín", "Jihlava", "Pardubice", "Tábor"];

function nahoda(seed: number) { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; }
const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

/**
 * Vygenerovaná data se na minutu podrží: demoData() volá víc modulů (seznam,
 * detail, analytika, finance) a při ?demo=1000 stojí jedno sestavení ~0,2 s
 * (desítky tisíc ukázkových zakázek). Nikdo je nemění, jen čte.
 */
let mezipamet: { volba: string; cas: number; data: AdminData } | null = null;

export function demoData(): AdminData | null {
  if (!import.meta.env.DEV) return null;
  const volba = new URLSearchParams(window.location.search).get("demo");
  if (!volba) return null;
  if (mezipamet && mezipamet.volba === volba && Date.now() - mezipamet.cas < 60_000) return mezipamet.data;
  const data = sestavDemo(volba);
  mezipamet = { volba, cas: Date.now(), data };
  return data;
}

function sestavDemo(volba: string): AdminData {
  const ted = new Date();
  const zaklad: AdminData = { servisy: [], naroky: [], platby: [], chyby: [], sms: { kolize: [], neprirazene: [] }, fakturace: [], zakazky: { radky: [], dni: 60, uplne: true }, pobocek: {}, selhalo: {}, nacteno: ted, nacitam: false };
  if (volba === "prazdno") return zaklad;
  if (volba === "chyba") return { ...zaklad, fakturace: null, zakazky: null, sms: null, selhalo: { "Platby": "Síť je nedostupná", "Aktivita servisů": "Síť je nedostupná", "Tarify a fakturační údaje": "Síť je nedostupná" } };

  const n = Math.max(1, Math.min(2000, Number(volba) || 12));
  const r = nahoda(n);
  const den = 86_400_000;
  const iso = (dniZpet: number) => new Date(ted.getTime() - dniZpet * den).toISOString();
  for (let i = 1; i <= n; i++) {
    const id = uuid(i);
    const nazev = `${JMENA[i % JMENA.length]} ${MESTA[Math.floor(r() * MESTA.length)]}${i > 60 ? ` ${i}` : ""}`;
    // Typy: 0 běžný, 1 dlužník, 2 zkušební, 3 nový bez aktivity, 4 interní, 5 testovací, 6 s chybami, 7 klesající, 8 vypnutý, 9 k ověření
    const typ = i <= 10 ? i - 1 : [0, 0, 0, 0, 0, 1, 2, 3, 6, 7, 0, 9, 4, 8, 0, 0][Math.floor(r() * 16)];
    const plati = [0, 1, 6, 7, 9].includes(typ);
    const cena = [490, 990, 1490, 2490][Math.floor(r() * 4)];
    zaklad.servisy.push({ service_id: id, service_name: nazev, active: typ !== 8, member_count: 1 + Math.floor(r() * 9), role: "admin" });
    zaklad.naroky.push({ service_id: id, module: "access", active: true, valid_until: typ === 2 ? iso(-(2 + Math.floor(r() * 12))) : null, zdroj: typ === 2 ? "zkusebni" : "rucne" });
    for (const m of ["sms", "invoices", "tym", "branches"]) if (r() > 0.5) zaklad.naroky.push({ service_id: id, module: m, active: true, valid_until: null, zdroj: "faktura" });
    zaklad.fakturace!.push({ serviceId: id, tarif: plati ? ["starter", "business", "enterprise"][Math.floor(r() * 3)] : null, rezim: typ === 4 ? "interni" : typ === 5 ? "testovaci" : "standard", firma: typ === 6 ? { ico: null } : { ulice: "Hlavní 1", mesto: "Praha", ico: "12345678", email: "info@example.cz" }, fakturacniEmail: null, zkusebniDo: null });
    const platba: PlatbaServisu = {
      serviceId: id, nazev, aktivniServis: typ !== 8, cenaMesicne: plati ? cena : 0, denPlatby: typ === 1 ? Math.max(1, ted.getDate() - 9) : typ === 9 ? Math.max(1, ted.getDate() - 1) : 28, aktivni: plati,
      poznamka: null, maNastaveni: plati, obdobi: obdobiZData(ted), zaplacenoAt: plati && typ !== 1 && typ !== 9 && r() > 0.35 ? iso(3) : null, zaplacenoCastka: null, posledniObdobi: null, vs: null, nahlasenoAt: typ === 9 ? iso(1) : null,
    };
    if (platba.zaplacenoAt) platba.zaplacenoCastka = cena;
    zaklad.platby.push(platba);
    const ted30 = typ === 3 || typ === 8 ? 0 : typ === 7 ? 3 : 4 + Math.floor(r() * 60);
    const pred30 = typ === 3 ? 0 : typ === 7 ? 40 : Math.max(0, ted30 + Math.floor((r() - 0.5) * 20));
    for (let k = 0; k < ted30; k++) zaklad.zakazky!.radky.push({ service_id: id, created_at: iso(r() * 30) });
    for (let k = 0; k < pred30; k++) zaklad.zakazky!.radky.push({ service_id: id, created_at: iso(30 + r() * 29) });
    if (typ === 6) for (let k = 0; k < 5 + Math.floor(r() * 20); k++) zaklad.chyby.push({ service_id: id, service_name: nazev, code: ["edge.sms_send_failed", "ui.ulozeni_selhalo", "tisk.sablona"][k % 3], message: "Ukázková hláška chyby", app_version: ["2.14.0", "2.13.2"][k % 2], platform: ["web", "macos"][k % 2], created_at: iso(r() * 0.9) });
  }
  zaklad.sms = { kolize: [], neprirazene: n > 5 ? [{}, {}] : [] };
  return zaklad;
}
