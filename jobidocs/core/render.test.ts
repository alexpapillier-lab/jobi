import { describe, expect, it } from "vitest";
import { DOC_TYPES, themeWithStyle, THEME_PRESETS, defaultTemplate, renderDocument, sampleData, DEFAULT_BRAND, DEFAULT_THEME, variablesToDocumentData, migrateV1Config, substitute, isEmptyAfterSubstitution, formatMoney, formatDate, monthsText } from "./index.js";

describe("zápis v rejstříku firmy dokladu", () => {
  const zapis = "zapsaná v obchodním rejstříku vedeném Krajským soudem v Plzni, oddíl C, vložka 1";
  it("tiskne se v hlavičce zakázkového listu i v tabulce dodavatele na faktuře", () => {
    for (const druh of ["zakazkovy_list", "faktura"] as const) {
      const data = sampleData(druh);
      const html = renderDocument({ template: defaultTemplate(druh), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const }, data: { ...data, service: { ...data.service, registration: zapis } } });
      expect(html, druh).toContain(zapis);
    }
  });
  it("bez zápisu se nic navíc netiskne", () => {
    const html = renderDocument({ template: defaultTemplate("faktura"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const }, data: sampleData("faktura") });
    expect(html).not.toContain(">Zápis<");
  });
});

describe("podpis a elektronické odsouhlasení při převzetí", () => {
  const args = { template: defaultTemplate("zakazkovy_list"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const } };
  const consent = { id: "ABC123", signedAt: "2026-10-13T12:32:00Z", method: "checkbox", source: "servis.example.cz", ip: "203.0.113.7", termsVersion: "v3" };

  it("bez obrázku vytiskne text odsouhlasení s ID, časem v Praze a formulářem, IP malým písmem", () => {
    const html = renderDocument({ ...args, data: { ...sampleData("zakazkovy_list"), consent } });
    expect(html).toContain("Elektronicky odsouhlaseno 13. 10. 2026 14:32 · ID ABC123 · formulář servis.example.cz");
    expect(html).toMatch(/sig-consent-detail">IP 203\.0\.113\.7 · podmínky v3</);
    // Jen v kolonce převzetí, ne u vyzvednutí z opravy.
    expect(html.match(/Elektronicky odsouhlaseno/g)).toHaveLength(1);
  });

  it("s obrázkem podpisu vytiskne obrázek nad čarou", () => {
    const podpis = "data:image/png;base64,iVBORw0KGgo=";
    const html = renderDocument({ ...args, data: { ...sampleData("zakazkovy_list"), intakeSignature: podpis } });
    expect(html).toContain(`<img src="${podpis}" alt="Podpis zákazníka"`);
    expect(html).not.toContain("Elektronicky odsouhlaseno");
  });

  it("bez podpisu i souhlasu zůstane prázdná kolonka", () => {
    const html = renderDocument({ ...args, data: sampleData("zakazkovy_list") });
    expect(html).not.toContain(`class="sig-consent"`);
    expect(html).not.toContain("Podpis zákazníka");
  });

  it("starší šablona bez volby source: kolonka se pozná podle popisku", () => {
    const tpl = defaultTemplate("zakazkovy_list");
    const bezVolby = { ...tpl, slots: { ...tpl.slots, bottomLeft: [{ id: "s1", type: "signature" as const, label: "Zákazník – předání do opravy", width: 55 }] } };
    const html = renderDocument({ ...args, template: bezVolby, data: { ...sampleData("zakazkovy_list"), consent } });
    expect(html).toContain("ID ABC123");
    // Výslovné „none“ kolonku nechá prázdnou.
    const prazdna = { ...tpl, slots: { ...tpl.slots, bottomLeft: [{ id: "s1", type: "signature" as const, label: "Zákazník – předání do opravy", source: "none" as const }] } };
    expect(renderDocument({ ...args, template: prazdna, data: { ...sampleData("zakazkovy_list"), consent } })).not.toContain("ID ABC123");
  });

  it("příjemka reklamace: souhlas v kolonce zákazníka, i ve starší šabloně bez volby", () => {
    const rk = { ...args, template: defaultTemplate("prijemka_reklamace") };
    const html = renderDocument({ ...rk, data: { ...sampleData("prijemka_reklamace"), consent } });
    expect(html.match(/Elektronicky odsouhlaseno/g)).toHaveLength(1);
    const tpl = defaultTemplate("prijemka_reklamace");
    const stara = { ...tpl, slots: { ...tpl.slots, bottomLeft: [{ id: "s1", type: "signature" as const, label: "Zákazník", width: 55 }] } };
    const stary = renderDocument({ ...rk, template: stara, data: { ...sampleData("prijemka_reklamace"), consent } });
    expect(stary.match(/Elektronicky odsouhlaseno/g)).toHaveLength(1);
  });

  it("proměnné consent.* jdou použít v libovolném textu", () => {
    const data = { ...sampleData("zakazkovy_list"), consent: { ...consent, method: "sms_code" } };
    expect(substitute("{{consent.text}}", data)).toBe("Elektronicky odsouhlaseno 13. 10. 2026 14:32 · ID ABC123 · formulář servis.example.cz");
    expect(substitute("{{consent.method}} / {{consent.signedAt}} / {{consent.id}}", data)).toBe("kódem z SMS / 13. 10. 2026 14:32 / ABC123");
    expect(substitute("{{consent.text}}", sampleData("zakazkovy_list"))).toBe("");
    expect(substitute("{{consent.text}}", { ...data, consent: { ...consent, source: "formulář Jobi" } })).toContain("· formulář Jobi");
    // Ukázková data v editoru odsouhlasení mají (dlouhá varianta).
    expect(substitute("{{consent.id}}", sampleData("zakazkovy_list", "long"))).toBe("ABC123");
  });
});

describe("render", () => {
  for (const docType of DOC_TYPES) {
    it(`vyrenderuje ${docType} s krátkými i dlouhými daty`, () => {
      for (const kind of ["short", "long", "empty"] as const) {
        const html = renderDocument({ template: defaultTemplate(docType), data: sampleData(docType, kind), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
        expect(html).toContain('<section class="page" data-main');
        expect(html).not.toContain("{{");
        // Tisk nikdy neobsahuje zástupné prvky editoru.
        expect(html).not.toContain("ph-box");
        expect(html).not.toContain("Sem lze přetáhnout");
      }
    });
  }

  it("smlouva o zápůjčce má výchozí šablonu a proměnné náhradního zařízení", () => {
    const data = sampleData("smlouva_zapujcka");
    const html = renderDocument({ template: defaultTemplate("smlouva_zapujcka"), data, brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(html).toContain("Smlouva o zápůjčce");
    expect(html).toContain("iPhone SE 2020");
    // Formát měny odděluje tisíce nezlomitelnou mezerou.
    expect(html).toMatch(/2\u00a0000,00/);
    expect(substitute("{{loaner.deposit}}", { ...data, loaner: { ...data.loaner, deposit: 0 } })).toBe("bez kauce");
    expect(substitute("{{loaner.name}}", sampleData("zakazkovy_list"))).toBe("");
  });

  it("kontrola po opravě: shrnutí a řádky, bez kontroly prázdné", () => {
    const data = { ...sampleData("diagnosticky_protokol"), checklist: { title: "Telefon", items: [
      { text: "Displej", status: "ok" as const },
      { text: "Tlačítka", status: "fail" as const, note: "vibrace slabší" },
      { text: "Kamera", status: null },
    ] } };
    expect(substitute("{{checklist.summary}}", data)).toBe("Ověřeno 2 z 3, 1 s chybou");
    expect(substitute("{{checklist.list}}", data)).toBe("✓ Displej\n✗ Tlačítka – vibrace slabší\n– Kamera");
    expect(substitute("{{checklist.summary}}", sampleData("diagnosticky_protokol"))).toBe("");
  });

  it("nadpis z dat přebíjí název typu i text v šabloně", () => {
    const tpl = defaultTemplate("faktura");
    const args = { template: tpl, brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const } };
    const bezNadpisu = renderDocument({ ...args, data: sampleData("faktura", "short") });
    expect(bezNadpisu).toContain('<div class="doc-kind">Faktura</div>');
    const dobropis = renderDocument({ ...args, data: { ...sampleData("faktura", "short"), title: "Dobropis" } });
    expect(dobropis).toContain('<div class="doc-kind">Dobropis</div>');
    expect(dobropis).toContain("<title>Dobropis");
  });

  it("velikost názvu dokumentu: třída na nadpisu, výchozí beze změny", () => {
    const tpl = defaultTemplate("zakazkovy_list");
    const args = { brand: DEFAULT_BRAND, theme: DEFAULT_THEME, data: sampleData("zakazkovy_list"), options: { mode: "print" as const } };
    const sNazvem = (size?: "s" | "m" | "l" | "xl") => ({
      ...tpl,
      slots: Object.fromEntries(Object.entries(tpl.slots).map(([k, v]) => [k, (v ?? []).map((it) => (it.type === "title" ? { ...it, size } : it))])),
    }) as typeof tpl;
    expect(JSON.stringify(tpl)).toContain('"type":"title"');
    expect(renderDocument({ ...args, template: sNazvem() })).not.toMatch(/class="doc-title[^"]*size-/);
    expect(renderDocument({ ...args, template: sNazvem("m") })).not.toMatch(/class="doc-title[^"]*size-/);
    expect(renderDocument({ ...args, template: sNazvem("xl") })).toMatch(/class="doc-title[^"]*size-xl"/);
    expect(renderDocument({ ...args, template: sNazvem("l") })).toContain(".doc-title.size-l .doc-kind{font-size:1.3em");
  });

  it("prázdná data skryjí řádky bez hodnot a bloky s when=notEmpty", () => {
    const html = renderDocument({ template: defaultTemplate("zarucni_list"), data: sampleData("zarucni_list", "empty"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(html).not.toContain("Provedená oprava");
    expect(html).not.toContain("Zakázka dokončena");
  });

  it("fotky jdou na vlastní strany se stejnou hlavičkou", () => {
    const html = renderDocument({ template: defaultTemplate("diagnosticky_protokol"), data: sampleData("diagnosticky_protokol", "long"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(html.match(/class="page photo-page"/g)?.length).toBe(3);
    expect(html).toContain("Fotodokumentace 1/3");
  });

  it("editor ukazuje zástupné prvky, tisk ne", () => {
    const t = defaultTemplate("zarucni_list");
    const args = { template: t, data: sampleData("zarucni_list", "short"), brand: {}, theme: DEFAULT_THEME };
    expect(renderDocument({ ...args, options: { mode: "editor" } })).toContain("Razítko – nahrajte ve Značce");
    expect(renderDocument({ ...args, options: { mode: "print" } })).not.toContain("nahrajte ve Značce");
  });

  it("QR „stav zakázky online“ se tiskne jen s odkazem z Jobi", () => {
    const tpl = defaultTemplate("zakazkovy_list");
    tpl.slots.headerRight = [...tpl.slots.headerRight, { id: "qr-portal", type: "qr", source: "portal", size: 20 }];
    const withUrl = renderDocument({ template: tpl, data: { ...sampleData("zakazkovy_list", "short"), portalUrl: "https://appjobi.com/z/?t=abc" }, brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(withUrl).toContain("Stav zakázky sledujte online");
    expect(withUrl).toContain('alt="QR"');
    const withoutUrl = renderDocument({ template: tpl, data: { ...sampleData("zakazkovy_list", "short"), portalUrl: undefined }, brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(withoutUrl).not.toContain("Stav zakázky sledujte online");
    expect(withoutUrl).not.toContain("ph-box");
    expect(substitute("Sledujte: {{portalUrl}}", { ...sampleData("zakazkovy_list", "short"), portalUrl: "https://appjobi.com/z/?t=abc" })).toContain("https://appjobi.com/z/?t=abc");
  });

  it("escapuje HTML z dat", () => {
    const data = sampleData("zakazkovy_list", "short");
    data.device!.issue = "<script>alert(1)</script>";
    const html = renderDocument({ template: defaultTemplate("zakazkovy_list"), data, brand: {}, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("proměnné", () => {
  const data = sampleData("zakazkovy_list", "short");
  it("dosadí nové i staré názvy", () => {
    expect(substitute("{{number}} / {{ticket_code}}", data)).toBe("IRPAZ2601527 / IRPAZ2601527");
    expect(substitute("{{customer_name}}", data)).toBe("Jan Novák");
  });
  it("pozná prázdný řádek", () => {
    expect(isEmptyAfterSubstitution("Tel.: {{customer.phone}}", { service: {} })).toBe(true);
    expect(isEmptyAfterSubstitution("Tel.: {{customer.phone}}", data)).toBe(false);
    expect(isEmptyAfterSubstitution("Pevný text", { service: {} })).toBe(false);
  });
  it("záruka a Find My z příjmu se píší slovy; neuvedené zůstane prázdné", () => {
    const dlouha = sampleData("zakazkovy_list", "long");
    expect(substitute("{{device.warranty}} · {{device.purchaseDate}} · {{device.purchaseProof}} · {{device.findMy}}", dlouha)).toBe("Záruční oprava · 12. 3. 2025 · Účtenka Alza č. 2025-0312 · vypnuto");
    expect(substitute("{{device.warranty}}|{{device.purchaseDate}}|{{device.findMy}}", data)).toBe("Pozáruční oprava||vypnuto");
    const nevypnuto = { ...data, device: { ...data.device, findMyOff: false, warrantyClaim: undefined } };
    expect(substitute("{{device.findMy}}|{{device.warranty}}", nevypnuto)).toBe("NEVYPNUTO|");
    expect(isEmptyAfterSubstitution("Záruka: {{device.warranty}}", { service: {} })).toBe(true);
  });
  it("záruka na opravu ze zakázky; bez data zůstane prázdná", () => {
    expect(substitute("Záruka na opravu do {{ticket.warrantyUntil}}", sampleData("zarucni_list"))).toBe("Záruka na opravu do 3. 9. 2028");
    expect(substitute("{{ticket.warrantyUntil}}", { service: {} })).toBe("");
    expect(isEmptyAfterSubstitution("Záruka do: {{ticket.warrantyUntil}}", { service: {}, ticket: {} })).toBe(true);
  });
  it("formátuje", () => {
    expect(formatDate("2026-09-01")).toBe("1. 9. 2026");
    expect(formatDate("1.9.2026")).toBe("1.9.2026");
    expect(formatMoney(1890).replace(/\s/g, " ")).toBe("1 890,00 Kč");
    expect(monthsText(1)).toBe("1 měsíc");
    expect(monthsText(3)).toBe("3 měsíce");
    expect(monthsText(12)).toBe("12 měsíců");
  });
});

describe("migrace", () => {
  it("v1 variables → DocumentData", () => {
    const d = variablesToDocumentData(
      {
        ticket_code: "Z1",
        customer_name: "Jan",
        repair_items: JSON.stringify([{ name: "Displej", price: "3 490 Kč", quantity: 1, total: "3 490 Kč" }]),
        total_price: "3 490 Kč",
        photo_urls: JSON.stringify(["https://x/1.jpg"]),
      },
      { name: "Servis", ico: "123" },
      "zakazkovy_list"
    );
    expect(d.number).toBe("Z1");
    expect(d.items?.[0].total).toBe(3490);
    expect(d.totals?.total).toBe(3490);
    expect(d.photos).toEqual(["https://x/1.jpg"]);
    expect(d.service.name).toBe("Servis");
  });
  it("v1 config → v2 značka a právní text", () => {
    const docs = migrateV1Config({
      logoUrl: "https://x/logo.png",
      colorMode: "bw",
      ticketList: { legalText: "Můj právní text.", customBlocks: { a: { type: "text", content: "Ahoj" } }, sectionOrder: ["service", "custom-a"] },
    });
    expect(docs.brand.logoUrl).toBe("https://x/logo.png");
    expect(docs.theme.color).toBe("bw");
    const t = docs.templates.zakazkovy_list!;
    expect(JSON.stringify(t.blocks)).toContain("Můj právní text.");
    expect(JSON.stringify(t.blocks)).toContain("Ahoj");
  });

  // Regrese: na iOS z tisku vyjížděl prázdný list navíc.
  //
  // .page má page-break-after:always a reset dělá pravidlo pro POSLEDNÍ
  // stránku. Za stránkami ale v těle dokumentu stojí ještě měřicí skript,
  // takže poslední .page není posledním potomkem a :last-child by nesedl –
  // zalomení by zůstalo v platnosti a Safari za dokument přidá prázdnou
  // stránku. Chromium ji zahodí sám, proto se to na desktopu neprojeví
  // a bez tohohle testu by se to snadno vrátilo.
  it("reset zalomení sedí i na poslední stránku, za kterou stojí skript", () => {
    const html = renderDocument({ template: defaultTemplate("zakazkovy_list"), data: sampleData("zakazkovy_list", "short"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });

    // Předpoklad, na kterém to celé stojí: za poslední stránkou opravdu
    // něco je. Kdyby to jednou přestalo platit, tenhle test to připomene.
    const posledniStranka = html.lastIndexOf("</section>");
    const skript = html.lastIndexOf("<scr" + "ipt>");
    expect(skript, "za stránkami už neleží skript – pak jde :last-child vrátit").toBeGreaterThan(posledniStranka);

    expect(html).toContain(".page:last-of-type{break-after:auto");
    expect(html, ":last-child nikdy nesedne, protože .page není poslední potomek").not.toContain(".page:last-child");
  });

  // Tisk z prohlížeče nesmí rámec stránky roztahovat na pevnou výšku.
  //
  // JobiDocs si papír řídí sám, tam plná A4 sedí. Prohlížeč ale ne: Safari
  // na iOS si z A4 ubere ~14 mm nahoře a ~34 mm dole na vlastní hlavičku
  // a patičku, takže na obsah zbyde ~249 mm. Rámec vysoký 296,6 mm se tam
  // nevejde a spodní řádek s podpisy (margin-top:auto) spadne na druhý list.
  // Ověřeno tiskem všech typů dokumentů na stránku 210x249 mm.
  for (const docType of DOC_TYPES) {
    it(`${docType}: tisk z prohlížeče nemá pevnou výšku stránky`, () => {
      const spolecne = { template: defaultTemplate(docType), data: sampleData(docType, "short"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME };

      const web = renderDocument({ ...spolecne, options: { mode: "print", browserPrint: true } });
      expect(web).toContain("min-height:auto");
      expect(web, "pevná výška by na iOS shodila podpisy na druhou stránku").not.toContain("min-height:296.6mm");

      // JobiDocs zůstává beze změny – tam je plná výška správně.
      const desktop = renderDocument({ ...spolecne, options: { mode: "print" } });
      expect(desktop).toContain("min-height:296.6mm");
    });
  }

  // Tisk z prohlížeče – dvě díry, které jednostránkové doklady neodhalí:
  // fotka na výšku (230 mm + hlavička + okraje > 249 mm) vyrobila za každou
  // fotostránkou skoro prázdný list, a u dokumentu delšího než stránka se
  // řádek tabulky nebo podpisový blok rozřízl přes hranici.
  it("tisk z prohlížeče stropuje fotky a nedělí řádky ani podpisy přes stránku", () => {
    const spolecne = { template: defaultTemplate("diagnosticky_protokol"), data: sampleData("diagnosticky_protokol", "long"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME };
    const web = renderDocument({ ...spolecne, options: { mode: "print", browserPrint: true } });
    expect(web).toContain(".photo-page .photo img{max-height:190mm}");
    expect(web).toMatch(/\.items tbody tr,\.bottom,\.sig-row[^{]*\{break-inside:avoid/);

    // Desktop (JobiDocs) si papír řídí sám – strop fotek tam není potřeba.
    // Řádky a podpisy se ale nedělí ani tam (dlouhá faktura na dva listy).
    const desktop = renderDocument({ ...spolecne, options: { mode: "print" } });
    expect(desktop).not.toContain("max-height:190mm");
    expect(desktop).toMatch(/\.items tbody tr,\.bottom,\.sig-row[^{]*\{break-inside:avoid/);
  });

  // Doklad delší než jeden list: okraje musí držet papír (@page), ne výplň
  // první strany – jinak druhý list začíná i končí u hrany papíru.
  it("tisk z JobiDocs drží okraje na každém listu, tisk z prohlížeče se nemění", () => {
    const sablona = defaultTemplate("faktura");
    sablona.page.margins = { top: 12, right: 14, bottom: 10, left: 14 };
    const spolecne = { template: sablona, data: sampleData("faktura", "long"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME };
    const desktop = renderDocument({ ...spolecne, options: { mode: "print" } });
    expect(desktop).toContain("@page{size:A4;margin:12mm 14mm 10mm 14mm}");
    expect(desktop).toContain("@media print{.page{width:auto;padding:0;min-height:274.6mm}}");
    // Na obrazovce (náhled, měření) výplň zůstává.
    expect(desktop).toMatch(/\.page\{width:210mm;min-height:296\.6mm;padding:12mm 14mm 10mm 14mm/);

    const web = renderDocument({ ...spolecne, options: { mode: "print", browserPrint: true } });
    expect(web).toContain("@page{size:A4;margin:0}");
    expect(web).not.toContain("@media print{.page{width:auto;padding:0");
  });
});

describe("ukázková data", () => {
  // Repozitář je veřejný: v ukázce nesmí být údaje skutečné firmy.
  it("ukázkový servis je smyšlený (doména example.cz)", () => {
    const s = sampleData("zakazkovy_list", "short").service!;
    expect(s.email).toMatch(/@example\.cz$/);
    expect(s.web).toMatch(/example\.cz$/);
  });

  // Servis s prázdným webem a telefonem dřív dostal do náhledu a zkušebního
  // tisku kontakty ukázkového servisu.
  it("servis s vlastními údaji nedostane do ukázky cizí kontakty", () => {
    const s = sampleData("faktura", "long", { name: "Můj servis", ico: "", phone: "  ", email: "ja@muj.example" }).service!;
    expect(s).toEqual({ name: "Můj servis", email: "ja@muj.example" });
    const html = renderDocument({ template: defaultTemplate("faktura"), data: sampleData("faktura", "short", { name: "Můj servis" }), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } });
    expect(html).not.toContain("example.cz");
  });

  it("bez údajů servisu se použije celý ukázkový servis", () => {
    expect(sampleData("zakazkovy_list", "short", {}).service?.name).toBe("Ukázkový servis Praha");
    expect(sampleData("zakazkovy_list", "empty", { name: " " }).service?.name).toBe("Ukázkový servis Praha");
  });
});

describe("skripty editoru", () => {
  /* Skripty v iframu editoru jsou text v šabloně – překlep v nich TypeScript
     nepozná a editor by v prohlížeči tiše přestal reagovat na klikání. */
  it("jsou syntakticky platné a úchyt pro tažení není <button> (Firefox z něj tažení nespustí)", () => {
    const html = renderDocument({ template: defaultTemplate("zakazkovy_list"), data: sampleData("zakazkovy_list"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "editor" } });
    const skripty = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(skripty.length).toBeGreaterThanOrEqual(2);
    for (const kod of skripty) expect(() => new Function(kod)).not.toThrow();
    expect(html).toContain("g=document.createElement('span');g.className='grip'");
    // Při psaní se přetahování vypíná (Safari a Firefox jinak nedovolí umístit kurzor).
    expect(html).toContain("dragOffFor(el)");
  });
});

describe("výdejka reklamace", () => {
  const args = { template: defaultTemplate("vydejka_reklamace"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const } };
  const zaklad = { service: { name: "Servis" }, customer: { name: "Jan Novák" }, device: { name: "iPhone 13" } };

  it("s provedenými úkony tiskne záruku a záruční podmínky jako záruční list", () => {
    const html = renderDocument({ ...args, data: { ...zaklad, items: [{ name: "Výměna displeje", qty: 1, total: 0 }], warranty: { months: 6, until: "2027-04-15" } } });
    expect(html).toContain("Výměna displeje");
    expect(html).toContain("Záruční doba činí");
    expect(html).toContain("poskytuje servis záruku 6 měsíců");
  });

  it("bez úkonů (zamítnutá reklamace) záruku ani záruční podmínky netiskne", () => {
    const html = renderDocument({ ...args, data: { ...zaklad, note: "Reklamace zamítnuta." } });
    expect(html).toContain("Reklamace zamítnuta.");
    expect(html).not.toContain("Záruční doba činí");
    expect(html).not.toContain("poskytuje servis záruku");
    expect(html).toContain("převzetí zařízení po vyřízení reklamace");
  });
});

describe("diagnostický protokol z reklamace", () => {
  const args = { template: defaultTemplate("diagnosticky_protokol"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const } };

  it("s číslem reklamace ukáže i původní zakázku", () => {
    const html = renderDocument({ ...args, data: { ...sampleData("diagnosticky_protokol"), number: "R26000007", relatedNumber: "IRPAZ2600692" } });
    expect(html).toContain("R26000007");
    expect(html).toContain("Původní zakázka");
    expect(html).toContain("IRPAZ2600692");
  });

  it("u běžné zakázky řádek Původní zakázka není", () => {
    const html = renderDocument({ ...args, data: { ...sampleData("diagnosticky_protokol"), relatedNumber: undefined } });
    expect(html).not.toContain("Původní zakázka");
  });
});

describe("měna v dokumentu (bezpečnostní test 8. 12. 2026)", () => {
  const args = { template: defaultTemplate("faktura"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const } };
  it("podvržený kód měny se do HTML nedostane", () => {
    const data = sampleData("faktura");
    const zla = '<img src=x onerror="alert(1)">';
    const html = renderDocument({ ...args, data: { ...data, totals: { ...(data.totals ?? {}), currency: zla } } });
    expect(html).not.toContain('onerror="alert(1)"');
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("&lt;img src=x");
  });
  it("formatMoney: platný kód měny zůstane, HTML znaky z měny zmizí", () => {
    expect(formatMoney(10, "eur")).toContain("€");
    expect(formatMoney(10, "<b>x</b>")).not.toMatch(/[<>]/);
    expect(formatMoney(10, "QQQ")).toContain("QQQ");
    expect(formatMoney(10, "")).toBe(formatMoney(10, "CZK"));
  });
});

describe("zaplacená faktura", () => {
  const faktura = (extra?: Record<string, string>) =>
    renderDocument({ template: defaultTemplate("faktura"), brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" as const }, data: { ...sampleData("faktura"), extra } });

  it("nevyzývá k úhradě a řekne, kdy a jak byla zaplacena", () => {
    const html = faktura({ uhrazeno: "Uhrazeno 6. 12. 2026 kartou – neplaťte.", uhrazenoDne: "6. 12. 2026", zpusobUhrady: "kartou" });
    expect(html).not.toContain("Celkem k úhradě");
    expect(html).toContain("<th>Celkem</th>");
    expect(html).toContain("<th>Uhrazeno 6. 12. 2026 kartou</th>");
    expect(html).toMatch(/<th>Zbývá uhradit<\/th><td class="num">0,00/);
  });

  it("nezaplacená zůstává „Celkem k úhradě“", () => {
    expect(faktura()).toContain("Celkem k úhradě");
    expect(faktura({ uhrazeno: "" })).toContain("Celkem k úhradě");
    expect(faktura()).not.toContain("Zbývá uhradit");
  });
});

describe("přepnutí vzhledu dokumentů", () => {
  const barva = (styl: string) => THEME_PRESETS.find((p) => p.style === styl)!.accent;

  it("vlastní barvu servisu nechá být", () => {
    const vlastni = { ...DEFAULT_THEME, style: "modern" as const, accent: "#DB2777" };
    expect(themeWithStyle(vlastni, "form")).toMatchObject({ style: "form", accent: "#DB2777" });
    expect(themeWithStyle(themeWithStyle(vlastni, "form"), "modern").accent).toBe("#DB2777");
  });

  it("výchozí barva se mění s vzhledem", () => {
    const vychozi = { ...DEFAULT_THEME, style: "modern" as const, accent: barva("modern").toUpperCase() };
    expect(themeWithStyle(vychozi, "form").accent).toBe(barva("form"));
    expect(themeWithStyle(vychozi, "modern").accent.toLowerCase()).toBe(barva("modern"));
  });
});
