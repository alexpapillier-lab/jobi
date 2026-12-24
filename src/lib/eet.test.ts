import { describe, expect, it } from "vitest";
import {
  EET_URL,
  RE_POK,
  formatCasCz,
  formatCastka,
  jednotkaVypadaPlatne,
  kanonickeBody,
  maSeEvidovat,
  povahaChyby,
  rozeberOdpoved,
  sestavZpravu,
  zkontrolujData,
  type EetData,
} from "../../supabase/functions/_shared/eet.ts";
import { hlavniKlic, rozsifruj, zasifruj } from "../../supabase/functions/_shared/eetSifra.ts";
import {
  certifikatSedi,
  odesliTrzbu,
  TEXT_CHYBI_CERTIFIKAT,
  TEXT_CHYBI_JEDNOTKA,
  TEXT_PRODUKCE_ZAKAZANA,
  type TrzbaKOdeslani,
  type Zavislosti,
} from "../../supabase/functions/_shared/eetOdeslani.ts";

const b64 = (u: ArrayBuffer | Uint8Array) => Buffer.from(u instanceof Uint8Array ? u : new Uint8Array(u)).toString("base64");

async function novyKlic() {
  const par = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", par.privateKey);
  return { par, pkcs8B64: b64(pkcs8) };
}

const DATA: EetData = {
  eicPopl: "CZ00000019",
  idJednotky: "11",
  idPokl: "JOBI-1A2B3C4D",
  poradCis: "2027/15",
  datTrzby: "2027-01-09T16:45:36+01:00",
  celkTrzba: "1250.00",
};

const POTVRZENI = (pok: string, varovani = "") => `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>
<eet:Odpoved xmlns:eet="http://fs.gov.cz/eet/schema/v4">
<eet:Hlavicka uuid_zpravy="b3a09b52-7c87-4014-a496-4c7a53cf9125" dat_prij="2027-01-09T16:45:37+01:00"/>
<eet:Potvrzeni pok="${pok}" test="true"/>${varovani}
</eet:Odpoved></soapenv:Body></soapenv:Envelope>`;
const CHYBA = (kod: number) => `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
<Odpoved xmlns="http://fs.gov.cz/eet/schema/v4"><Hlavicka dat_odmit="2027-01-09T16:45:37+01:00"/>
<Chyba kod="${kod}" test="true">Chyba
  zpracovani</Chyba></Odpoved></S:Body></S:Envelope>`;
const POK = "9f4d95ca-3709-4f5e-bbc7-986a62bc2ad9-ff";

describe("EET – formát dat", () => {
  it("částka má vždy dvě desetinná místa a nikdy -0.00", () => {
    expect(formatCastka(1250)).toBe("1250.00");
    expect(formatCastka(249.5)).toBe("249.50");
    expect(formatCastka(-300)).toBe("-300.00");
    expect(formatCastka(0.1 + 0.2)).toBe("0.30");
    expect(formatCastka(-0)).toBe("0.00");
    expect(formatCastka(-0.001)).toBe("0.00");
  });

  it("čas je v české zóně s posunem (zima +01:00, léto +02:00) – stejně jako SQL eet_cas", () => {
    expect(formatCasCz(new Date("2027-01-09T15:45:36.700Z"))).toBe("2027-01-09T16:45:36+01:00");
    expect(formatCasCz(new Date("2027-06-09T03:25:28Z"))).toBe("2027-06-09T05:25:28+02:00");
    // Přechod na letní čas 28. 3. 2027 ve 2:00 SEČ.
    expect(formatCasCz(new Date("2027-03-28T00:59:59Z"))).toBe("2027-03-28T01:59:59+01:00");
    expect(formatCasCz(new Date("2027-03-28T01:00:00Z"))).toBe("2027-03-28T03:00:00+02:00");
  });

  it("kontrola dat hlídá EIČ, pořadové číslo, pokladní zařízení a částku", () => {
    expect(zkontrolujData(DATA)).toEqual([]);
    expect(zkontrolujData({ ...DATA, eicPopl: "12345678" }).length).toBe(1);
    expect(zkontrolujData({ ...DATA, poradCis: "x".repeat(26) }).length).toBe(1);
    expect(zkontrolujData({ ...DATA, idPokl: "x".repeat(21) }).length).toBe(1);
    expect(zkontrolujData({ ...DATA, celkTrzba: "-0.00" }).length).toBe(1);
    expect(zkontrolujData({ ...DATA, celkTrzba: "12.5" }).length).toBe(1);
  });

  it("číslo jednotky má aspoň 2 číslice a končí 1–4 (jinak EET hlásí varování 6)", () => {
    expect(jednotkaVypadaPlatne("11")).toBe(true);
    expect(jednotkaVypadaPlatne("1234")).toBe(true);
    expect(jednotkaVypadaPlatne("5")).toBe(false);
    expect(jednotkaVypadaPlatne("15")).toBe(false);
  });

  it("Body je kanonické: atributy podle abecedy, prázdné elementy rozepsané", () => {
    const body = kanonickeBody({ uuidZpravy: "b3a09b52-7c87-4014-a496-4c7a53cf9125", datOdesl: DATA.datTrzby, prvniZaslani: false }, DATA, "B-1");
    expect(body).toContain('<eet:Hlavicka dat_odesl="2027-01-09T16:45:36+01:00" prvni_zaslani="false" uuid_zpravy="b3a09b52-7c87-4014-a496-4c7a53cf9125"></eet:Hlavicka>');
    expect(body).toContain('<eet:Data celk_trzba="1250.00" dat_trzby="2027-01-09T16:45:36+01:00" eic_popl="CZ00000019" id_jednotky="11" id_pokl="JOBI-1A2B3C4D" porad_cis="2027/15"></eet:Data>');
    expect(body).not.toMatch(/\/>/);
  });
});

describe("EET – podpis zprávy", () => {
  it("digest odpovídá Body a podpis SignedInfo jde ověřit veřejným klíčem", async () => {
    const { par } = await novyKlic();
    const xml = await sestavZpravu(
      { uuidZpravy: "b3a09b52-7c87-4014-a496-4c7a53cf9125", datOdesl: DATA.datTrzby, prvniZaslani: true },
      DATA,
      { certDerB64: "AAAA", klic: par.privateKey },
    );
    const body = /<soap:Body[\s\S]*<\/soap:Body>/.exec(xml)![0];
    const signedInfo = /<ds:SignedInfo[\s\S]*<\/ds:SignedInfo>/.exec(xml)![0];
    const digest = /<ds:DigestValue>([^<]+)<\/ds:DigestValue>/.exec(xml)![1];
    const podpis = /<ds:SignatureValue>([^<]+)<\/ds:SignatureValue>/.exec(xml)![1];
    expect(b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)))).toBe(digest);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", par.publicKey, Buffer.from(podpis, "base64"), new TextEncoder().encode(signedInfo));
    expect(ok).toBe(true);
    expect(xml).toContain('<wsse:BinarySecurityToken');
    expect(new TextEncoder().encode(xml).length).toBeLessThan(12 * 1024);
  });

  it("chybná data zprávu vůbec nesestaví", async () => {
    const { par } = await novyKlic();
    await expect(sestavZpravu({ uuidZpravy: "b3a09b52-7c87-4014-a496-4c7a53cf9125", datOdesl: DATA.datTrzby, prvniZaslani: true }, { ...DATA, eicPopl: "X" }, { certDerB64: "AAAA", klic: par.privateKey }))
      .rejects.toThrow();
  });
});

describe("EET – odpověď", () => {
  it("potvrzení s POK, testovací příznak a varování (libovolné prefixy)", () => {
    const o = rozeberOdpoved(POTVRZENI(POK, '<eet:Varovani kod_varov="6">id_jednotky neodpovida formatem</eet:Varovani>'));
    expect(o).toMatchObject({ typ: "potvrzeni", pok: POK, test: true, uuidZpravy: "b3a09b52-7c87-4014-a496-4c7a53cf9125" });
    expect(o?.varovani).toEqual([{ kod: 6, text: "id_jednotky neodpovida formatem" }]);
    expect(RE_POK.test(POK)).toBe(true);
  });

  it("chyba s kódem, výchozí jmenný prostor", () => {
    expect(rozeberOdpoved(CHYBA(4))).toMatchObject({ typ: "chyba", kod: 4, text: "Chyba zpracovani", test: true });
  });

  it("neznámý tvar (HTML, SOAP Fault, POK ve špatném tvaru) = null", () => {
    expect(rozeberOdpoved("<html>502 Bad Gateway</html>")).toBeNull();
    expect(rozeberOdpoved(POTVRZENI("neplatny"))).toBeNull();
  });

  it("povaha chyby: záporné znovu, kladné oprava, 0 ověřovací mód", () => {
    expect(povahaChyby(-1)).toBe("znovu");
    expect(povahaChyby(4)).toBe("oprava");
    expect(povahaChyby(0)).toBe("overeno");
  });
});

describe("EET – co se eviduje (zrcadlo SQL eet_ma_evidovat)", () => {
  const p = { smer: "prijem" as const, druh: "zakazka", zpusob: "cash" as const };
  it("hotovost a karta ano, převod jen na provozovně", () => {
    expect(maSeEvidovat(p)).toBe(true);
    expect(maSeEvidovat({ ...p, zpusob: "card" })).toBe(true);
    expect(maSeEvidovat({ ...p, zpusob: "transfer" })).toBe(false);
    expect(maSeEvidovat({ ...p, zpusob: "transfer", eetEvidovat: true })).toBe(true);
  });
  it("ruční vyřazení, výdaje, vklady a převody mezi pokladnami ne", () => {
    expect(maSeEvidovat({ ...p, eetEvidovat: false })).toBe(false);
    expect(maSeEvidovat({ ...p, smer: "vydej" })).toBe(false);
    expect(maSeEvidovat({ ...p, druh: "vklad" })).toBe(false);
    expect(maSeEvidovat({ ...p, druh: "prevod" })).toBe(false);
  });
  it("dýško jen podle nastavení firmy", () => {
    const d = { ...p, druh: "prijem", kategorie: "Dýško" };
    expect(maSeEvidovat(d)).toBe(false);
    expect(maSeEvidovat(d, { dyskoEvidovat: true })).toBe(true);
    // Kontrola: volba „převod na provozovně“ z okna platby se přenáší i na dýško –
    // dýško zaměstnanců se tím do evidence firmy dostat nesmí.
    expect(maSeEvidovat({ ...d, zpusob: "transfer", eetEvidovat: true })).toBe(false);
    expect(maSeEvidovat({ ...d, zpusob: "transfer", eetEvidovat: true }, { dyskoEvidovat: true })).toBe(true);
  });
});

describe("EET – šifrování certifikátu", () => {
  const hlavni = new Uint8Array(32).map((_, i) => i + 1);
  const obsah = { klic: "a2xpYw==", cert: "Y2VydA==" };

  it("projde tam a zpět jen se stejným klíčem a stejným nastavením", async () => {
    const sifra = await zasifruj(hlavni, "nastaveni-1", obsah);
    expect(sifra).not.toContain(obsah.klic);
    await expect(rozsifruj(hlavni, "nastaveni-1", sifra)).resolves.toEqual(obsah);
    await expect(rozsifruj(hlavni, "nastaveni-2", sifra)).rejects.toThrow(/rozšifrovat/);
    await expect(rozsifruj(new Uint8Array(32), "nastaveni-1", sifra)).rejects.toThrow(/rozšifrovat/);
  });

  it("dvě šifry téhož obsahu se liší (náhodné IV)", async () => {
    expect(await zasifruj(hlavni, "n", obsah)).not.toBe(await zasifruj(hlavni, "n", obsah));
  });

  it("chybějící nebo krátký hlavní klíč je chyba, ne slabá šifra", () => {
    expect(() => hlavniKlic(undefined)).toThrow(/Chybí/);
    expect(() => hlavniKlic(Buffer.alloc(16).toString("base64"))).toThrow(/32/);
    expect(hlavniKlic(Buffer.alloc(32, 7).toString("base64")).length).toBe(32);
  });
});

describe("EET – odeslání tržby z fronty", () => {
  const TRZBA: TrzbaKOdeslani = {
    id: "t1",
    nastaveni_id: "n1",
    prostredi: "playground",
    eic: "CZ00000019",
    id_jednotky: "11",
    id_pokl: "JOBI-1A2B3C4D",
    porad_cis: "2027/15",
    dat_trzby: "2027-01-09T16:45:36+01:00",
    celk_trzba: "1250.00",
    prvni_odeslano_at: null,
  };

  async function zavislosti(odpoved: string | Error, navic: Partial<Zavislosti> = {}) {
    const { pkcs8B64 } = await novyKlic();
    const volani: Array<{ url: string; telo: string }> = [];
    const f = (async (url: string, init?: RequestInit) => {
      volani.push({ url: String(url), telo: String(init?.body) });
      if (odpoved instanceof Error) throw odpoved;
      // Server vrací UUID zprávy, na kterou odpovídá.
      const uuid = /uuid_zpravy="([^"]+)"/.exec(String(init?.body))?.[1] ?? "";
      return new Response(odpoved.replace("b3a09b52-7c87-4014-a496-4c7a53cf9125", uuid), { status: 200 });
    }) as unknown as typeof fetch;
    const z: Zavislosti = {
      produkcePovolena: false,
      fetch: f,
      ted: () => new Date("2027-01-09T15:46:00Z"),
      nactiCertifikat: async () => ({ tajemstvi: { klic: pkcs8B64, cert: "AAAA" }, cn: "CZ00000019", platnyDo: new Date("2027-05-14T00:00:00Z") }),
      ...navic,
    };
    return { z, volani };
  }

  it("potvrzení → POK; první zaslání na Playground", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    const v = await odesliTrzbu(TRZBA, z);
    expect(v).toMatchObject({ vysledek: "potvrzeno", pok: POK, test: true, prvniZaslani: true });
    expect(volani).toHaveLength(1);
    expect(volani[0].url).toBe(EET_URL.playground);
    expect(volani[0].telo).toContain('prvni_zaslani="true"');
  });

  it("opakování po odeslání: prvni_zaslani=false, nové UUID, stejná Data", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    const v1 = await odesliTrzbu(TRZBA, z);
    const v2 = await odesliTrzbu({ ...TRZBA, prvni_odeslano_at: "2027-01-09T15:45:40Z" }, z);
    expect(v2.prvniZaslani).toBe(false);
    expect(v2.uuidZpravy).not.toBe(v1.uuidZpravy);
    expect(volani[1].telo).toContain('prvni_zaslani="false"');
    const data = (t: string) => /<eet:Data [^>]*>/.exec(t)![0];
    expect(data(volani[1].telo)).toBe(data(volani[0].telo));
  });

  it("produkce bez povolení nic neodešle a tržba počká (odloženo, ne chyba k ruční opravě)", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    const v = await odesliTrzbu({ ...TRZBA, prostredi: "produkce" }, z);
    expect(v).toMatchObject({ vysledek: "odlozeno", text: TEXT_PRODUKCE_ZAKAZANA });
    expect(volani).toHaveLength(0);
  });

  it("výpadek při načtení certifikátu = odloženo (zkusí se samo), chybějící certifikát = odmítnuto", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => { throw new Error("výpadek"); } })).vysledek).toBe("odlozeno");
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => null })).vysledek).toBe("odmitnuto");
    expect(volani).toHaveLength(0);
  });

  it("před odesláním se tržba označí (eet_odesilam) a bez souhlasu se neodešle", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    const poradi: string[] = [];
    const f = z.fetch!;
    const zz: Zavislosti = {
      ...z,
      fetch: (async (u: string, i?: RequestInit) => { poradi.push("fetch"); return f(u, i); }) as unknown as typeof fetch,
      predOdeslanim: async (t, d) => { poradi.push(`znacka:${t.id}:${d.celkTrzba}`); return true; },
    };
    expect((await odesliTrzbu(TRZBA, zz)).vysledek).toBe("potvrzeno");
    expect(poradi).toEqual(["znacka:t1:1250.00", "fetch"]);
    const v = await odesliTrzbu(TRZBA, { ...z, predOdeslanim: async () => false });
    expect(v.vysledek).toBe("preskoceno");
    const v2 = await odesliTrzbu(TRZBA, { ...z, predOdeslanim: async () => { throw new Error("db"); } });
    expect(v2.vysledek).toBe("odlozeno");
    expect(volani).toHaveLength(1);
  });

  it("odpověď k jiné zprávě se nebere jako potvrzení", async () => {
    const { z } = await zavislosti(POTVRZENI(POK));
    const cizi = (async () => new Response(POTVRZENI(POK), { status: 200 })) as unknown as typeof fetch;
    expect((await odesliTrzbu(TRZBA, { ...z, fetch: cizi })).vysledek).toBe("neznama_odpoved");
  });

  it("produkce s povolením jde na produkční adresu", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK), { produkcePovolena: true });
    await odesliTrzbu({ ...TRZBA, prostredi: "produkce" }, z);
    expect(volani[0].url).toBe(EET_URL.produkce);
  });

  it("bez jednotky, bez certifikátu, s cizím nebo propadlým certifikátem se neodesílá", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    expect((await odesliTrzbu({ ...TRZBA, id_jednotky: null }, z)).text).toBe(TEXT_CHYBI_JEDNOTKA);
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => null })).text).toBe(TEXT_CHYBI_CERTIFIKAT);
    const cert = await z.nactiCertifikat("n1");
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => ({ ...cert!, cn: "CZ12345678" }) })).text).toMatch(/patří CZ12345678/);
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => ({ ...cert!, platnyDo: new Date("2027-01-01") }) })).text).toMatch(/vypršel/);
    expect((await odesliTrzbu(TRZBA, { ...z, nactiCertifikat: async () => { throw new Error("Certifikát EET nejde rozšifrovat."); } })).text).toMatch(/rozšifrovat/);
    expect(volani).toHaveLength(0);
  });

  it("zkušební provoz: testovací certifikát jen na Playgroundu, tržba jde pod jeho EIČ", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK), { produkcePovolena: true });
    const cert = await z.nactiCertifikat("n1");
    const kontrola: string[] = [];
    const testovaci = { ...z, nactiCertifikat: async () => ({ ...cert!, cn: "CZ683555118" }), predOdeslanim: async (_t: unknown, d: { eicPopl: string }) => { kontrola.push(d.eicPopl); return true; } };
    const firmy = { ...TRZBA, eic: "CZ12345679" };
    expect((await odesliTrzbu(firmy, testovaci)).vysledek).toBe("potvrzeno");
    expect(volani[0].telo).toContain('eic_popl="CZ683555118"');
    expect(volani[0].telo).not.toContain("CZ12345679");
    // eet_odesilam porovnává uložená Data tržby → dostane EIČ firmy, ne testovací.
    expect(kontrola).toEqual(["CZ12345679"]);
    expect((await odesliTrzbu({ ...firmy, prostredi: "produkce" }, testovaci)).text).toMatch(/patří CZ••••••118, tržba je za CZ12345679/);
    expect(volani).toHaveLength(1);
    expect(certifikatSedi("CZ00000019", "CZ12345679", "playground")).toBe(true);
    expect(certifikatSedi("CZ00000019", "CZ12345679", "produkce")).toBe(false);
    expect(certifikatSedi("CZ12345678", "CZ12345679", "playground")).toBe(false);
  });

  it("chyba EET: kód a lidský text; kód 0 mimo ověřovací mód se nebere jako úspěch", async () => {
    const { z } = await zavislosti(CHYBA(4));
    expect(await odesliTrzbu(TRZBA, z)).toMatchObject({ vysledek: "chyba", kod: 4 });
    const { z: z0 } = await zavislosti(CHYBA(0));
    expect(await odesliTrzbu(TRZBA, z0)).toMatchObject({ vysledek: "chyba", kod: 8 });
    const { z: zm } = await zavislosti(CHYBA(-1));
    expect(await odesliTrzbu(TRZBA, zm)).toMatchObject({ vysledek: "chyba", kod: -1 });
  });

  it("výpadek sítě a neznámá odpověď jsou dočasné chyby", async () => {
    const { z } = await zavislosti(new Error("connection reset"));
    expect((await odesliTrzbu(TRZBA, z)).vysledek).toBe("sit");
    const { z: z2 } = await zavislosti("<html>503</html>");
    expect((await odesliTrzbu(TRZBA, z2)).vysledek).toBe("neznama_odpoved");
  });

  it("záporná tržba (storno) se pošle se znaménkem", async () => {
    const { z, volani } = await zavislosti(POTVRZENI(POK));
    await odesliTrzbu({ ...TRZBA, celk_trzba: -300 }, z);
    expect(volani[0].telo).toContain('celk_trzba="-300.00"');
  });
});

describe("varování o neevidovaných platbách (firma bez nastavené EET)", () => {
  it("skloňuje počet plateb", async () => {
    const { pocetPlateb } = await import("./eet");
    expect([1, 2, 4, 5, 12].map(pocetPlateb)).toEqual(["1 platba", "2 platby", "4 platby", "5 plateb", "12 plateb"]);
  });

  it("jmenuje poplatníka: firma, pobočka s vlastním IČO, hlavní firma", async () => {
    const { nazevPoplatnika } = await import("./eet");
    const firmy = [{ id: "f1", nazev: "Jablečná opravna s.r.o." }];
    const pobocky = [{ id: "b1", name: "Brno", companyName: "Brněnská opravna s.r.o." }, { id: "b2", name: "Plzeň", companyName: "" }];
    expect(nazevPoplatnika({ firmaId: "f1", branchId: null }, firmy, pobocky)).toBe("Jablečná opravna s.r.o.");
    expect(nazevPoplatnika({ firmaId: null, branchId: "b1" }, firmy, pobocky)).toBe("Brněnská opravna s.r.o. (pobočka Brno)");
    expect(nazevPoplatnika({ firmaId: null, branchId: "b2" }, firmy, pobocky)).toBe("Plzeň (pobočka Plzeň)");
    expect(nazevPoplatnika({ firmaId: null, branchId: null }, firmy, pobocky)).toBe("hlavní firma");
    // Firma nebo pobočka, kterou klient nezná (archiv, nenačteno), pořád dostane srozumitelný název.
    expect(nazevPoplatnika({ firmaId: "x", branchId: null }, firmy, pobocky)).toBe("další firma servisu");
    expect(nazevPoplatnika({ firmaId: null, branchId: "x" }, firmy, pobocky)).toBe("pobočka s vlastním IČO");
  });
});

describe("jeden poplatník (IČO) = jedna karta EET", () => {
  it("pobočka se shodným IČO není samostatný poplatník", async () => {
    const { samostatnyPoplatnik } = await import("./eet");
    const firmy = ["22222222", null, ""];
    expect(samostatnyPoplatnik("111 11 111", "11111111", firmy)).toBe(false); // IČO hlavní firmy, jinak zapsané
    expect(samostatnyPoplatnik("22222222", "11111111", firmy)).toBe(false); // IČO firmy servisu
    expect(samostatnyPoplatnik("33333333", "11111111", firmy)).toBe(true); // vlastní IČO, které nikdo jiný nemá
    expect(samostatnyPoplatnik("", "11111111", firmy)).toBe(false); // pobočka bez IČO
    expect(samostatnyPoplatnik("33333333", "", [])).toBe(true); // hlavní firma bez IČO se s ničím neshoduje
  });
});

describe("EIČ z certifikátu", () => {
  it("prázdné EIČ se doplní jen z certifikátu, který odpovídá IČO firmy", async () => {
    const { eicPoNahrani } = await import("../../supabase/functions/_shared/eetOdeslani.ts");
    expect(eicPoNahrani("CZ12345678", null, "playground", { icoFirmy: "123 45 678" })).toEqual({ ok: true, eic: "CZ12345678" });
    expect(eicPoNahrani("CZ12345678", null, "produkce", { icoFirmy: "12345678" })).toEqual({ ok: true, eic: "CZ12345678" });
    // jiné číslo, firma bez IČO, fyzická osoba (CZ + rodné číslo) → až po potvrzení
    expect(eicPoNahrani("CZ12345678", null, "playground", { icoFirmy: "87654321" })).toEqual({ ok: false, duvod: "potvrdit" });
    expect(eicPoNahrani("CZ12345678", null, "playground")).toEqual({ ok: false, duvod: "potvrdit" });
    expect(eicPoNahrani("CZ0000000019", null, "playground", { icoFirmy: "12345678" })).toEqual({ ok: false, duvod: "potvrdit" });
    expect(eicPoNahrani("CZ0000000019", null, "playground", { icoFirmy: "12345678", potvrzeno: true })).toEqual({ ok: true, eic: "CZ0000000019" });
  });

  it("vyplněné EIČ: shodné zůstane, jiné se bez souhlasu nepřepíše", async () => {
    const { eicPoNahrani } = await import("../../supabase/functions/_shared/eetOdeslani.ts");
    expect(eicPoNahrani("CZ12345678", "CZ12345678", "produkce")).toEqual({ ok: true, eic: null });
    expect(eicPoNahrani("CZ12345678", "CZ87654321", "playground", { icoFirmy: "12345678" })).toEqual({ ok: false, duvod: "nesedi" });
    expect(eicPoNahrani("CZ12345678", "CZ87654321", "produkce", { potvrzeno: true })).toEqual({ ok: true, eic: "CZ12345678" });
  });

  it("veřejný testovací certifikát EIČ firmy nemění a v ostrém provozu k cizímu EIČ nejde", async () => {
    const { eicPoNahrani } = await import("../../supabase/functions/_shared/eetOdeslani.ts");
    expect(eicPoNahrani("CZ00000019", null, "playground")).toEqual({ ok: true, eic: null });
    expect(eicPoNahrani("CZ00000019", "CZ12345678", "playground")).toEqual({ ok: true, eic: null });
    expect(eicPoNahrani("CZ00000019", "CZ12345678", "playground", { potvrzeno: true })).toEqual({ ok: true, eic: null });
    expect(eicPoNahrani("CZ00000019", "CZ12345678", "produkce")).toEqual({ ok: false, duvod: "nesedi" });
    expect(eicPoNahrani("CZ00000019", "CZ12345678", "produkce", { potvrzeno: true })).toEqual({ ok: false, duvod: "nesedi" });
  });

  it("delší EIČ (fyzická osoba) se v hláškách ukazuje jen koncem", async () => {
    const { eicProZobrazeni } = await import("./eet");
    expect(eicProZobrazeni("CZ12345678")).toBe("CZ12345678");
    expect(eicProZobrazeni("cz 0000000019")).toBe("CZ•••••••019");
    expect(eicProZobrazeni("CZ000000019")).toBe("CZ••••••019");
    expect(eicProZobrazeni(null)).toBe("");
  });
});

describe("přehled EET po firmách", () => {
  const zaklad = { id: "n1", firmaId: null, branchId: null, rezim: "jobi" as const, prostredi: "playground" as const, eic: "CZ12345678", aktivniOd: null, externiNazev: null, dyskoEvidovat: true, certCn: null, certPlatnyOd: null, certPlatnyDo: null, certNahranAt: null };
  const ted = new Date("2026-12-23T10:00:00Z");

  it("nic nenastaveno: chybí certifikát i provozovna", async () => {
    const { krokyEet } = await import("./eet");
    expect(krokyEet(zaklad, [], 0, ted).map((k) => [k.klic, k.hotovo, k.text])).toEqual([
      ["certifikat", false, "není nahraný"], ["provozovna", false, "chybí číslo"], ["zkouska", false, "zatím žádná"], ["ostry", false, "zatím zkušební"],
    ]);
  });

  it("zkouška na Playgroundu a pak ostrý provoz", async () => {
    const { krokyEet } = await import("./eet");
    const n = { ...zaklad, certCn: "CZ12345678", certPlatnyDo: "2029-12-01T00:00:00Z" };
    const j = [{ nastaveniId: "n1", branchId: null, idJednotky: "11" }, { nastaveniId: "jine", branchId: null, idJednotky: "99" }];
    const k = krokyEet(n, j, 2, ted);
    expect(k.map((x) => x.hotovo)).toEqual([true, true, true, false]);
    expect(k[1].text).toBe("11");
    expect(k[2].text).toBe("prošla (2×)");
    expect(krokyEet({ ...n, prostredi: "produkce" }, j, 0, ted).map((x) => x.hotovo)).toEqual([true, true, true, true]);
  });

  it("vypršelý certifikát a testovací certifikát v ostrém provozu nejsou hotovo", async () => {
    const { krokyEet } = await import("./eet");
    expect(krokyEet({ ...zaklad, certCn: "CZ12345678", certPlatnyDo: "2026-12-01T00:00:00Z" }, [], 0, ted)[0]).toMatchObject({ hotovo: false, text: "vypršel" });
    expect(krokyEet({ ...zaklad, prostredi: "produkce", certCn: "CZ00000019", certPlatnyDo: "2029-12-01T00:00:00Z" }, [], 0, ted)[3]).toMatchObject({ hotovo: false, text: "chybí certifikát firmy" });
  });
});

describe("připraveno na ostrý provoz (ostrý certifikát ve zkušebním režimu)", () => {
  const zaklad = { id: "n1", firmaId: null, branchId: null, rezim: "jobi" as const, prostredi: "playground" as const, eic: "CZ12345678", aktivniOd: null, externiNazev: null, dyskoEvidovat: true, certCn: "CZ12345678", certPlatnyOd: null, certPlatnyDo: "2029-12-01T00:00:00Z", certNahranAt: null };
  const ted = new Date("2026-12-24T10:00:00Z");

  it("pozná jen zkušební režim s ostrým certifikátem", async () => {
    const { pripravenoNaOstry } = await import("./eet");
    expect(pripravenoNaOstry(zaklad)).toBe(true);
    expect(pripravenoNaOstry({ ...zaklad, certCn: "CZ00000019" })).toBe(false); // testovací certifikát = zkušební provoz
    expect(pripravenoNaOstry({ ...zaklad, certCn: null })).toBe(false);
    expect(pripravenoNaOstry({ ...zaklad, prostredi: "produkce" })).toBe(false);
    expect(pripravenoNaOstry({ ...zaklad, rezim: "vypnuto" })).toBe(false);
  });

  it("přehled: zkušební platba není potřeba, ostrý provoz čeká na zapnutí", async () => {
    const { krokyEet } = await import("./eet");
    const k = krokyEet(zaklad, [{ nastaveniId: "n1", branchId: null, idJednotky: "11" }], 0, ted);
    expect(k[2]).toMatchObject({ klic: "zkouska", nepotrebny: true, hotovo: false, text: "není potřeba" });
    expect(k[3]).toMatchObject({ klic: "ostry", hotovo: false, text: "připraveno, čeká na zapnutí" });
    // dřívější zkušební platby (před ostrým certifikátem) se dál počítají jako prošlá zkouška
    expect(krokyEet(zaklad, [], 23, ted)[2]).toMatchObject({ hotovo: true, text: "prošla (23×)" });
    // testovací certifikát: zkouška se dál čeká
    expect(krokyEet({ ...zaklad, certCn: "CZ00000019" }, [], 0, ted)[2]).toMatchObject({ hotovo: false, text: "zatím žádná" });
  });

  it("ostrý certifikát se na zkušební prostředí neposílá", async () => {
    const { odesliTrzbu, TEXT_PLAYGROUND_JEN_TESTOVACI } = await import("../../supabase/functions/_shared/eetOdeslani.ts");
    let volano = 0;
    const v = await odesliTrzbu(
      { id: "t1", nastaveni_id: "n1", service_id: "s1", prostredi: "playground", eic: "CZ12345678", id_jednotky: "11", id_pokl: "P1", porad_cis: "2026/1", dat_trzby: "2026-12-24T10:00:00+01:00", celk_trzba: 100, druh: "trzba", prvni_odeslano_at: null } as never,
      { nactiCertifikat: async () => ({ klic: "x", cert: "y", cn: "CZ12345678" }) as never, fetch: (async () => { volano++; return new Response(""); }) as never, produkcePovolena: false } as never,
    );
    expect(v).toMatchObject({ vysledek: "odlozeno", text: TEXT_PLAYGROUND_JEN_TESTOVACI });
    expect(volano).toBe(0);
  });
});

describe("zapnutí ostré evidence", () => {
  const zaklad = { id: "n1", firmaId: null, branchId: null, rezim: "jobi" as const, prostredi: "playground" as const, eic: "CZ12345678", aktivniOd: null, externiNazev: null, dyskoEvidovat: true, certCn: "CZ12345678", certPlatnyOd: null, certPlatnyDo: "2029-12-01T00:00:00Z", certNahranAt: null, ostryOd: null as string | null };
  const jednotky = [{ nastaveniId: "n1", branchId: null, idJednotky: "11" }];
  const ted = new Date("2026-12-24T10:00:00Z");

  it("půlnoc pražského času nezávisle na pásmu zařízení", async () => {
    const { pulnocPraha } = await import("./eet");
    expect(pulnocPraha("2027-01-01")).toBe("2026-12-31T23:00:00.000Z"); // zimní čas
    expect(pulnocPraha("2027-07-01")).toBe("2027-06-30T22:00:00.000Z"); // letní čas
    expect(pulnocPraha("2027-03-28")).toBe("2027-03-27T23:00:00.000Z"); // den přechodu na letní čas začíná ještě v zimním
    expect(pulnocPraha("2027-03-29")).toBe("2027-03-28T22:00:00.000Z");
    expect(pulnocPraha("2027-10-31")).toBe("2027-10-30T22:00:00.000Z"); // den přechodu zpět začíná v letním
    expect(pulnocPraha("2027-11-01")).toBe("2027-10-31T23:00:00.000Z");
    expect(pulnocPraha("2027-02-30")).toBeNull();
    expect(pulnocPraha("1. 1. 2027")).toBeNull();
    expect(pulnocPraha("")).toBeNull();
  });

  it("čas zapnutí se píše v pražském čase", async () => {
    const { casZapnuti } = await import("./eet");
    expect(casZapnuti("2026-12-31T23:00:00.000Z").replace(/\u00a0/g, " ")).toBe("1. 1. 2027 v 0:00");
  });

  it("překážky zapnutí odpovídají serveru", async () => {
    const { ostraPrekazka } = await import("./eet");
    expect(ostraPrekazka(zaklad, jednotky, null, ted)).toBeNull();
    expect(ostraPrekazka(zaklad, [], null, ted)).toBe("Chybí číslo provozovny.");
    expect(ostraPrekazka(zaklad, [{ nastaveniId: "jine", branchId: null, idJednotky: "11" }], null, ted)).toBe("Chybí číslo provozovny.");
    expect(ostraPrekazka({ ...zaklad, certCn: "CZ00000019" }, jednotky, null, ted)).toMatch(/testovací certifikát/);
    expect(ostraPrekazka({ ...zaklad, certCn: null }, jednotky, null, ted)).toBe("Chybí certifikát.");
    expect(ostraPrekazka({ ...zaklad, eic: "CZ87654321" }, jednotky, null, ted)).toMatch(/jinému EIČ/);
    expect(ostraPrekazka({ ...zaklad, certPlatnyDo: "2026-12-24T09:00:00Z" }, jednotky, null, ted)).toMatch(/vypršel/);
    // certifikát musí platit i v naplánovaném čase zapnutí
    expect(ostraPrekazka({ ...zaklad, certPlatnyDo: "2026-12-31T12:00:00Z" }, jednotky, null, ted)).toBeNull();
    expect(ostraPrekazka({ ...zaklad, certPlatnyDo: "2026-12-31T12:00:00Z" }, jednotky, new Date("2026-12-31T23:00:00Z"), ted)).toMatch(/vyprší dřív/);
    expect(ostraPrekazka({ ...zaklad, prostredi: "produkce" }, jednotky, null, ted)).toBe("Ostrá evidence už běží.");
    expect(ostraPrekazka({ ...zaklad, rezim: "externi" }, jednotky, null, ted)).toMatch(/neeviduje/);
  });

  it("ostrá evidence bez certifikátu firmy to říká jasně", async () => {
    const { coChybi, krokyEet, pripravenoNaOstry, ostraBezCertifikatu } = await import("./eet");
    expect(ostraBezCertifikatu({ ...zaklad, prostredi: "produkce", certCn: null })).toBe(true);
    expect(ostraBezCertifikatu({ ...zaklad, prostredi: "produkce", certCn: "CZ00000019" })).toBe(true);
    expect(ostraBezCertifikatu({ ...zaklad, prostredi: "produkce" })).toBe(false);
    expect(ostraBezCertifikatu({ ...zaklad, certCn: null })).toBe(false); // zkušební režim: tržba čeká jako dřív
    const ostry = { ...zaklad, prostredi: "produkce" as const, ostryOd: "2026-12-23T23:00:00.000Z" };
    // certifikát mezi naplánováním a zapnutím někdo smazal
    const bez = { ...ostry, certCn: null, certPlatnyDo: null };
    expect(coChybi(bez, jednotky, ted)).toEqual(["certifikát"]);
    expect(krokyEet(bez, jednotky, 0, ted)[0]).toMatchObject({ hotovo: false, text: "není nahraný" });
    expect(krokyEet(bez, jednotky, 0, ted)[3].hotovo).toBe(false);
    expect(pripravenoNaOstry(bez)).toBe(false);
    // … nebo nahradil testovacím
    const test = { ...ostry, certCn: "CZ00000019" };
    expect(coChybi(test, jednotky, ted)[0]).toMatch(/^certifikát pro /);
    expect(krokyEet(test, jednotky, 0, ted)[3]).toMatchObject({ hotovo: false, text: "chybí certifikát firmy" });
  });

  it("naplánované zapnutí je vidět v přehledu", async () => {
    const { krokyEet, naplanovanaOstra } = await import("./eet");
    const plan = { ...zaklad, ostryOd: "2026-12-31T23:00:00.000Z" };
    expect(naplanovanaOstra(plan)).toBe(true);
    expect(naplanovanaOstra(zaklad)).toBe(false);
    expect(naplanovanaOstra({ ...plan, prostredi: "produkce" })).toBe(false);
    const k = krokyEet(plan, jednotky, 0, ted);
    expect(k[3].hotovo).toBe(false);
    expect(k[3].text.replace(/\u00a0/g, " ")).toBe("zapne se 1. 1. 2027 v 0:00");
    expect(krokyEet({ ...plan, prostredi: "produkce" }, jednotky, 0, ted)[3]).toMatchObject({ hotovo: true, text: "zapnutý" });
  });
});
