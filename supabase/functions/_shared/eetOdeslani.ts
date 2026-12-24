/**
 * Odeslání jedné tržby z fronty eet_trzby (bez Deno API – testuje se ve vitestu
 * a proti Playgroundu skriptem, v edge funkci eet se jen dosadí závislosti).
 *
 * Nikdy nevyhazuje: vždy vrátí výsledek k zápisu přes eet_zapis_vysledek.
 *  - „odmitnuto“ = Jobi zprávu vůbec neodeslalo a bez zásahu to nepůjde
 *    (chybí jednotka, certifikát…) → tržba čeká na opravu.
 *  - „odlozeno“ = Jobi zprávu neodeslalo, ale zkusí to samo znovu (produkce
 *    ještě není povolená, výpadek při načtení certifikátu).
 *  - „preskoceno“ = těsně před odesláním se ukázalo, že tržbu už nedrží tento
 *    běh (zámek vypršel, tržba zrušená, Data se změnila) – nic se nezapisuje.
 *  - jinak se zpráva odeslala (nebo mohla odejít – timeout) a příští pokus
 *    půjde s prvni_zaslani=false, novým UUID a stejnými Daty. Že mohla
 *    odejít, se zapíše už PŘED odesláním (predOdeslanim → eet_odesilam).
 */
import {
  EET_URL,
  EET_TIMEOUT_MS,
  formatCasCz,
  formatCastka,
  importujKlic,
  base64NaBajty,
  noveUuid,
  odeslatZpravu,
  povahaChyby,
  sestavZpravu,
  textChyby,
  zkontrolujData,
  type EetData,
  type EetProstredi,
  type EetVarovani,
  eicProZobrazeni,
} from "./eet.ts";
import type { EetTajemstvi } from "./eetSifra.ts";

export type TrzbaKOdeslani = {
  id: string;
  nastaveni_id: string;
  prostredi: EetProstredi;
  eic: string;
  id_jednotky: string | null;
  id_pokl: string;
  porad_cis: string;
  dat_trzby: string;
  celk_trzba: number | string;
  prvni_odeslano_at: string | null;
  /** Identita zámku z eet_vezmi_k_odeslani. */
  zamek_id?: string | null;
};

export type CertifikatProOdeslani = {
  tajemstvi: EetTajemstvi;
  cn: string | null;
  platnyDo: Date | null;
};

export type VysledekTrzby = {
  uuidZpravy: string;
  prvniZaslani: boolean;
  vysledek: "potvrzeno" | "chyba" | "timeout" | "sit" | "neznama_odpoved" | "odmitnuto" | "odlozeno" | "preskoceno";
  kod: number | null;
  text: string | null;
  pok: string | null;
  test: boolean | null;
  varovani: EetVarovani[] | null;
  http: number | null;
  transakce: string | null;
  ms: number | null;
};

export type Zavislosti = {
  /** Rozšifrovaný certifikát nastavení, null = žádný nahraný. Smí vyhodit (poškozená šifra). */
  nactiCertifikat: (nastaveniId: string) => Promise<CertifikatProOdeslani | null>;
  /** Do produkční EET jen s výslovným povolením (tajemství EET_PRODUKCE=povolena). */
  produkcePovolena: boolean;
  /**
   * Těsně před odesláním (zpráva je sestavená): zapíše, že zpráva může odejít,
   * a ověří, že tržbu pořád drží tento běh se stejnými Daty. false = neodesílat.
   * Smí vyhodit (výpadek databáze) – pak se neodesílá a zkusí se později.
   */
  predOdeslanim?: (t: TrzbaKOdeslani, data: EetData) => Promise<boolean>;
  fetch?: typeof fetch;
  ted?: () => Date;
  url?: Partial<Record<EetProstredi, string>>;
  timeoutMs?: number;
};

/**
 * Veřejné testovací EIČ Playgroundu (certifikáty z dokumentace „Přístupové
 * a provozní informace – Playground“, sdílené všemi vývojáři). Ostrý certifikát
 * z DIS+ Playground nepřijímá, takže zkušební provoz servisu běží pod jedním
 * z nich: na Playgroundu Jobi pošle tržbu pod EIČ certifikátu, ne pod EIČ firmy.
 * V produkci platí vždy přísně CN certifikátu = EIČ firmy.
 */
export const TESTOVACI_EIC: ReadonlySet<string> = new Set(["CZ00000019", "CZ683555118", "CZ8551015704"]);

/** Smí se certifikát s tímto CN použít pro firmu s EIČ v daném prostředí? */
export function certifikatSedi(cn: string, eic: string | null, prostredi: EetProstredi): boolean {
  if (!eic || cn === eic) return true;
  return prostredi === "playground" && TESTOVACI_EIC.has(cn);
}

/**
 * Co s EIČ při nahrání certifikátu:
 *   – EIČ sedí → beze změny,
 *   – EIČ ještě není vyplněné → vezme se z certifikátu (CN), ale jen když CN
 *     odpovídá IČO firmy (CZ + IČO, právnická osoba). Jinak – jiné číslo, firma
 *     bez IČO, fyzická osoba (CZ + rodné číslo) – až po výslovném potvrzení,
 *     aby se omylem neuložil certifikát jiného poplatníka,
 *   – EIČ je jiné → odmítnout; přepíše se jen na výslovné přání,
 *   – veřejný testovací certifikát na Playgroundu → EIČ firmy se nemění
 *     (jeho CN je sdílené testovací EIČ, ne EIČ firmy).
 * eic v odpovědi = nová hodnota k uložení, null = neměnit.
 * duvod: "nesedi" = vyplněné EIČ je jiné, "potvrdit" = EIČ chybí a certifikát neodpovídá IČO firmy.
 */
export function eicPoNahrani(
  cn: string,
  eic: string | null,
  prostredi: EetProstredi,
  volby: { potvrzeno?: boolean; icoFirmy?: string | null } = {},
): { ok: true; eic: string | null } | { ok: false; duvod: "nesedi" | "potvrdit" } {
  if (TESTOVACI_EIC.has(cn)) return prostredi === "playground" || !eic || eic === cn ? { ok: true, eic: null } : { ok: false, duvod: "nesedi" };
  if (eic === cn) return { ok: true, eic: null };
  if (volby.potvrzeno) return { ok: true, eic: cn };
  if (eic) return { ok: false, duvod: "nesedi" };
  const ico = String(volby.icoFirmy ?? "").replace(/\D/g, "");
  return ico.length === 8 && cn === `CZ${ico}` ? { ok: true, eic: cn } : { ok: false, duvod: "potvrdit" };
}

export const TEXT_PRODUKCE_ZAKAZANA = "Odesílání do ostré EET zatím není v Jobi zapnuté – tržba počká.";
export const TEXT_PLAYGROUND_JEN_TESTOVACI = "Zkušební prostředí přijímá jen testovací certifikát – s ostrým certifikátem se do zapnutí ostré evidence nic neposílá.";
export const TEXT_CHYBI_JEDNOTKA = "Chybí číslo evidenční jednotky – doplňte ho v Nastavení → EET.";
export const TEXT_CHYBI_CERTIFIKAT = "Chybí certifikát EET – nahrajte ho v Nastavení → EET.";

export async function odesliTrzbu(t: TrzbaKOdeslani, z: Zavislosti): Promise<VysledekTrzby> {
  const ted = z.ted ?? (() => new Date());
  const uuidZpravy = noveUuid();
  const prvniZaslani = !t.prvni_odeslano_at;
  const vysledek = (v: Partial<VysledekTrzby> & Pick<VysledekTrzby, "vysledek">): VysledekTrzby => ({
    uuidZpravy, prvniZaslani, kod: null, text: null, pok: null, test: null, varovani: null, http: null, transakce: null, ms: null, ...v,
  });
  const odmitnuto = (text: string) => vysledek({ vysledek: "odmitnuto", text });
  const odlozeno = (text: string) => vysledek({ vysledek: "odlozeno", text });

  if (t.prostredi !== "playground" && t.prostredi !== "produkce") return odmitnuto("Neznámé prostředí EET.");
  // Tržba nesmí zůstat viset: až se produkce povolí, odejde sama.
  if (t.prostredi === "produkce" && !z.produkcePovolena) return odlozeno(TEXT_PRODUKCE_ZAKAZANA);
  if (!t.id_jednotky) return odmitnuto(TEXT_CHYBI_JEDNOTKA);

  const data: EetData = {
    eicPopl: t.eic,
    idJednotky: t.id_jednotky,
    idPokl: t.id_pokl,
    poradCis: t.porad_cis,
    datTrzby: t.dat_trzby,
    celkTrzba: formatCastka(Number(t.celk_trzba)),
  };
  const chyby = zkontrolujData(data);
  if (chyby.length) return odmitnuto(chyby.join(" "));

  let cert: CertifikatProOdeslani | null;
  try {
    cert = await z.nactiCertifikat(t.nastaveni_id);
  } catch (e) {
    // Výpadek databáze, chybějící tajemství… – oprava nepotřebuje obsluhu, zkusí se znovu.
    return odlozeno(e instanceof Error ? e.message : "Certifikát EET nejde načíst.");
  }
  if (!cert) return odmitnuto(TEXT_CHYBI_CERTIFIKAT);
  if (cert.cn && !certifikatSedi(cert.cn, t.eic, t.prostredi)) {
    // Text jde do eet_trzby.chyba_text a eet_pokusy – EIČ fyzické osoby (rodné číslo) jen zkráceně.
    return odmitnuto(`Certifikát EET patří ${eicProZobrazeni(cert.cn)}, tržba je za ${eicProZobrazeni(t.eic)} – nahrajte certifikát této firmy.`);
  }
  // Pojistka: zkušební prostředí přijímá jen veřejné testovací certifikáty. Ostrý
  // certifikát se tam neposílá (tržba by skončila chybou, kterou obsluha nevyřeší).
  // Databáze takové tržby vůbec nezakládá (eet_jen_pripraveno); tohle kryje souběh.
  if (t.prostredi === "playground" && cert.cn && !TESTOVACI_EIC.has(cert.cn)) return odlozeno(TEXT_PLAYGROUND_JEN_TESTOVACI);
  // Zkušební provoz s veřejným testovacím certifikátem: EIČ firmy na Playground nejde.
  // Jen ve zprávě – kontrola před odesláním (predOdeslanim) dál porovnává uložená Data tržby.
  const zprava: EetData = cert.cn && cert.cn !== t.eic ? { ...data, eicPopl: cert.cn } : data;
  if (cert.platnyDo && cert.platnyDo.getTime() < ted().getTime()) {
    return odmitnuto(`Certifikát EET vypršel ${cert.platnyDo.toISOString().slice(0, 10)} – nahrajte nový z DIS+.`);
  }

  let xml: string;
  try {
    const klic = await importujKlic(base64NaBajty(cert.tajemstvi.klic));
    xml = await sestavZpravu({ uuidZpravy, datOdesl: formatCasCz(ted()), prvniZaslani }, zprava, { certDerB64: cert.tajemstvi.cert, klic });
  } catch (e) {
    return odmitnuto(`Zprávu EET nejde sestavit: ${e instanceof Error ? e.message : String(e)} (certifikát?)`);
  }

  if (z.predOdeslanim) {
    let smi = false;
    try {
      smi = await z.predOdeslanim(t, data);
    } catch {
      return odlozeno("Tržbu se nepodařilo označit k odeslání – zkusí se znovu.");
    }
    if (!smi) return vysledek({ vysledek: "preskoceno", text: "Tržbu mezitím převzal jiný běh nebo byla zrušena." });
  }

  const url = z.url?.[t.prostredi] ?? EET_URL[t.prostredi];
  const r = await odeslatZpravu(url, xml, z.timeoutMs ?? EET_TIMEOUT_MS, z.fetch ?? fetch);
  if (!r.ok) {
    return vysledek({ vysledek: r.duvod, text: r.detail, http: r.http, transakce: r.transakce, ms: r.ms });
  }
  const o = r.odpoved;
  // Odpověď musí patřit k této zprávě (jinak nevíme, co se zaevidovalo).
  if (o.uuidZpravy && o.uuidZpravy.toLowerCase() !== uuidZpravy.toLowerCase()) {
    return vysledek({ vysledek: "neznama_odpoved", text: "Odpověď EET patří k jiné zprávě.", http: r.http, transakce: r.transakce, ms: r.ms });
  }
  const spolecne = { http: r.http, transakce: r.transakce, ms: r.ms, test: o.test, varovani: o.varovani.length ? o.varovani : null };
  if (o.typ === "potvrzeni") return vysledek({ vysledek: "potvrzeno", pok: o.pok, ...spolecne });
  // Kód 0 = ověřovací mód – fronta ho neposílá; kdyby přišel, tržba evidovaná není.
  const kod = povahaChyby(o.kod) === "overeno" ? 8 : o.kod;
  return vysledek({ vysledek: "chyba", kod, text: textChyby(o.kod, o.text), ...spolecne });
}
