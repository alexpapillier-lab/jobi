/**
 * Automatická faktura – složení faktury pro SQL funkce faktura_auto_vytvor
 * a faktura_auto_souhrn_vytvor (migrace 20270122100000_automaticka_faktura.sql).
 *
 * Čistá logika bez Deno API (testy src/lib/fakturyAutomaticky.test.ts). Edge
 * funkce faktury-automaticky jen načte řádky z databáze a zavolá tohle.
 *
 * Nic se tu nepočítá znovu:
 *   - položky, ceny, sleva: `polozkyFakturyZeZakazky` / `sestavPolozky`
 *     (fakturaZeZakazky.ts) – tentýž kód jako „Vystavit fakturu“ v aplikaci,
 *   - součty a ceny řádků: `soucty` / `polozkyDoDb` (fakturyApi.ts → invoiceMath),
 *   - dodavatel: `udajeDodavatele` (firma servisu → pobočka → firma zakázky),
 *     stejně jako API na faktury a editor.
 * Pravidla (přeskočit storno, reklamaci, 0 Kč, souhrnného zákazníka, zakázku
 * s fakturou) hlídá SQL funkce pod zámkem zakázky, ne tenhle soubor.
 */
import type { FirmaProDoklad, PolozkaProDoklad } from "./fakturaDokument.ts";
import {
  dnesVPraze,
  polozkyDoDb,
  pridejDny,
  sloupceDodavatele,
  soucty,
  udajeDodavatele,
  type RadekFirmy,
  type RadekPobocky,
} from "./fakturyApi.ts";
import {
  duzp,
  normalizujIco,
  polozkyFakturyZeZakazky,
  poznamkaSouhrnuText,
  sestavPolozky,
  vazbyZVyberu,
  vychoziVyber,
  vyberKandidaty,
  zakazkaZRadkuS,
  type DateRange,
  type JmenoTechnika,
  type Kandidat,
  type NastaveniDph,
  type RadekZakazky,
} from "./fakturaZeZakazky.ts";

/** Splatnost nové faktury, když ji servis v nastavení nezměnil (dnes + 14 dní). */
export const SPLATNOST_DNI = 14;

/** Řádek zakázky pro automatickou fakturu (SLOUPCE_ZAKAZKY + kontakt zákazníka). */
export type ZakazkaProFakturu = RadekZakazky & {
  service_id: string;
  customer_email?: string | null;
  customer_phone?: string | null;
  customer_address_street?: string | null;
  customer_address_city?: string | null;
  customer_address_zip?: string | null;
};

/** Sloupce `tickets`, které automatická faktura čte. */
export const SLOUPCE_ZAKAZKY_FAKTURY =
  "id, service_id, code, status, created_at, updated_at, completed_at, customer_id, customer_name, customer_company, customer_ico, customer_email, customer_phone, customer_address_street, customer_address_city, customer_address_zip, title, device_label, device_brand, device_model, performed_repairs, discount_type, discount_value, branch_id, firma_id";

/** Karta zákazníka (customers) – doplní, co na zakázce chybí (DIČ, adresa). */
export type KartaZakaznika = {
  id: string;
  name?: string | null;
  company?: string | null;
  ico?: string | null;
  dic?: string | null;
  email?: string | null;
  phone?: string | null;
  address_street?: string | null;
  address_city?: string | null;
  address_zip?: string | null;
  souhrnna_faktura_mesicne?: boolean | null;
};

export const SLOUPCE_ZAKAZNIKA =
  "id, name, company, ico, dic, email, phone, address_street, address_city, address_zip, souhrnna_faktura_mesicne";

/** Nastavení servisu potřebné k faktuře. */
export type KontextFaktury = {
  dph: NastaveniDph;
  /** service_settings.config.companyData */
  firmaServisu: FirmaProDoklad;
  pobocka: RadekPobocky | null;
  firma: RadekFirmy | null;
  jmenoTechnika: JmenoTechnika;
  /** Dnešek YYYY-MM-DD v Praze. */
  dnes?: string;
  /** Výchozí splatnost servisu ve dnech; bez ní SPLATNOST_DNI. */
  splatnostDni?: number;
};

export type Odberatel = {
  customer_name: string | null;
  customer_ico: string | null;
  customer_dic: string | null;
  customer_address: string | null;
  customer_email: string | null;
  customer_phone: string | null;
};

const t = (v: string | null | undefined): string | null => {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s ? s : null;
};

/** Údaje odběratele, které jsou přímo na zakázce. */
export type OdberatelNaZakazce = Pick<
  ZakazkaProFakturu,
  "customer_name" | "customer_company" | "customer_ico" | "customer_email" | "customer_phone" | "customer_address_street" | "customer_address_city" | "customer_address_zip"
>;

/**
 * Odběratel ze zakázky – stejně pro automatickou i ruční fakturu z detailu
 * zakázky (adresa „ulice, město, PSČ“). Co zakázka nemá, doplní karta
 * zákazníka (DIČ ze zakázky není vůbec).
 *
 * S IČO je odběratelem firma, ne kontaktní osoba – jméno člověka s IČO firmy
 * na daňovém dokladu nesedí. Karta s jiným IČO, než má zakázka, je jiný
 * subjekt: její firma ani DIČ se nepoužijí.
 */
export function odberatelZeZakazky(z: OdberatelNaZakazce, karta: KartaZakaznika | null): Odberatel {
  const icoZakazky = normalizujIco(z.customer_ico);
  const icoKarty = normalizujIco(karta?.ico);
  const kartaSedi = !icoZakazky || icoZakazky === icoKarty;
  const ico = icoZakazky ?? icoKarty;
  const firma = ico ? t(z.customer_company) ?? (kartaSedi ? t(karta?.company) : null) : null;
  const adresaZakazky = [z.customer_address_street, z.customer_address_city, z.customer_address_zip].map(t).filter(Boolean).join(", ");
  const adresaKarty = karta ? [karta.address_street, karta.address_city, karta.address_zip].map(t).filter(Boolean).join(", ") : "";
  return {
    customer_name: firma ?? t(z.customer_name) ?? t(z.customer_company) ?? t(karta?.name) ?? t(karta?.company),
    customer_ico: ico,
    customer_dic: kartaSedi ? t(karta?.dic) : null,
    customer_address: adresaZakazky || adresaKarty || null,
    customer_email: t(z.customer_email) ?? t(karta?.email),
    customer_phone: t(z.customer_phone) ?? t(karta?.phone),
  };
}

/** Odběratel souhrnné faktury – z karty zákazníka (firma má přednost před jménem). */
export function odberatelZKarty(k: KartaZakaznika): Odberatel {
  return {
    customer_name: t(k.company) ?? t(k.name),
    customer_ico: normalizujIco(k.ico),
    customer_dic: t(k.dic),
    customer_address: [k.address_street, k.address_city, k.address_zip].map(t).filter(Boolean).join(", ") || null,
    customer_email: t(k.email),
    customer_phone: t(k.phone),
  };
}

export type SlozenaFaktura = {
  faktura: Record<string, string | number | null>;
  polozky: PolozkaProDoklad[];
  total: number;
};

function hlavicka(odberatel: Odberatel, k: KontextFaktury, polozky: ReturnType<typeof polozkyDoDb>, items: Parameters<typeof soucty>[0], plneni?: Date | string | null): SlozenaFaktura {
  const dnes = k.dnes ?? dnesVPraze();
  const s = soucty(items, "CZK");
  return {
    faktura: {
      ...odberatel,
      ...sloupceDodavatele(udajeDodavatele(k.firmaServisu, k.pobocka, k.firma)),
      issue_date: dnes,
      due_date: pridejDny(dnes, k.splatnostDni ?? SPLATNOST_DNI),
      // Plnění skončilo vydáním zakázky / koncem období, ne dnem, kdy doklad vznikl.
      taxable_date: duzp(plneni, dnes),
      subtotal: s.subtotal,
      vat_amount: s.vat_amount,
      total: s.total,
      rounding: s.rounding,
    },
    polozky,
    total: s.total,
  };
}

/** Faktura za jednu zakázku – položky stejné jako ruční „Vystavit fakturu“. */
export function slozFakturuZakazky(z: ZakazkaProFakturu, karta: KartaZakaznika | null, k: KontextFaktury): SlozenaFaktura {
  const zakazka = zakazkaZRadkuS(z, k.jmenoTechnika);
  const items = polozkyFakturyZeZakazky(zakazka, k.dph);
  return hlavicka(odberatelZeZakazky(z, karta), k, polozkyDoDb(items), items, z.completed_at);
}

export type SouhrnFirmy = {
  firmaId: string | null;
  kandidati: Kandidat[];
  slozena: SlozenaFaktura;
  vazby: { ticket_id: string; castka: number }[];
};

/**
 * Souhrnné faktury zákazníka za měsíc – jedna na firmu (IČO) zakázek.
 * Zakázky za 0 Kč se nezahrnují (stejně jako výchozí zaškrtnutí v dialogu),
 * vyfakturované a storno vybírá `vyberKandidaty` stejně jako dialog.
 */
export function slozSouhrnyZakaznika(
  zakazky: ZakazkaProFakturu[],
  karta: KartaZakaznika,
  volby: {
    obdobi: DateRange;
    popisObdobi: string;
    jeKoncovy: (status: string) => boolean;
    jeStorno: (status: string) => boolean;
    vyfakturovano: ReadonlyMap<string, string>;
    kontext: (firmaId: string | null) => KontextFaktury;
  },
): SouhrnFirmy[] {
  const prvni = volby.kontext(null);
  const { kandidati } = vyberKandidaty(zakazky.map((z) => zakazkaZRadkuS(z, prvni.jmenoTechnika)), {
    zakaznik: { id: karta.id, ico: karta.ico ?? null },
    obdobi: volby.obdobi,
    jeKoncovy: volby.jeKoncovy,
    jeStorno: volby.jeStorno,
    vyfakturovano: volby.vyfakturovano,
  });
  const vybrane = vychoziVyber(kandidati);
  const podleFirmy = new Map<string | null, Kandidat[]>();
  for (const kd of kandidati) {
    if (!vybrane.has(kd.zakazka.id)) continue;
    const klic = kd.zakazka.firmaId ?? null;
    podleFirmy.set(klic, [...(podleFirmy.get(klic) ?? []), kd]);
  }
  const out: SouhrnFirmy[] = [];
  for (const [firmaId, skupina] of podleFirmy) {
    const k = volby.kontext(firmaId);
    const items = sestavPolozky(skupina, k.dph, false);
    const slozena = hlavicka(odberatelZKarty(karta), k, polozkyDoDb(items), items, volby.obdobi.end);
    slozena.faktura.notes = poznamkaSouhrnuText(volby.popisObdobi, skupina.length);
    out.push({ firmaId, kandidati: skupina, slozena, vazby: vazbyZVyberu(skupina) });
  }
  return out;
}

/** DPH servisu → nastavení pro položky (neplátce má sazbu 0). Stejně jako sazbaProNovouPolozku. */
export function dphServisu(s: { vat_payer?: boolean | null; default_vat_rate?: number | string | null; prices_include_vat?: boolean | null } | null): NastaveniDph {
  const platce = s?.vat_payer ?? true;
  const sazba = Number(s?.default_vat_rate ?? 21);
  return { sazba: platce ? (Number.isFinite(sazba) ? sazba : 21) : 0, cenySDph: s?.prices_include_vat ?? true };
}

/** Jméno technika na faktuře: bez jména u práce majitele aplikace (jako technikPrace v aplikaci). */
export function jmenoTechnikaS(rootOwnerId: string | null | undefined): JmenoTechnika {
  const root = (rootOwnerId ?? "").trim().toLowerCase();
  return (r) => {
    const jmeno = r.technik?.trim();
    if (!jmeno) return null;
    if (root && (r.technikUserId ?? "").trim().toLowerCase() === root) return null;
    return jmeno;
  };
}
