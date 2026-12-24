/**
 * České číslo účtu → IBAN.
 *
 * QR platba (SPAYD) potřebuje IBAN, ale servisy mají v nastavení často jen
 * číslo účtu „předčíslí-číslo/kód banky“. Český IBAN je z něj odvoditelný
 * bez dotazu do banky: CZ + 2 kontrolní číslice + kód banky (4) + předčíslí
 * doplněné na 6 + číslo doplněné na 10.
 */
export function ibanZCislaUctu(cislo: string | null | undefined): string | null {
  const bezMezer = (cislo ?? "").replace(/\s/g, "").toUpperCase();
  // Kdo do pole „číslo účtu“ vepsal rovnou IBAN, dostane ho zpět.
  if (/^CZ\d{22}$/.test(bezMezer)) return bezMezer;
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(bezMezer);
  if (!m) return null;
  const predcisli = (m[1] ?? "").padStart(6, "0");
  const ucet = m[2].padStart(10, "0");
  const banka = m[3];
  const bban = banka + predcisli + ucet;
  // Kontrolní číslice: 98 − (BBAN + „CZ00“ jako číslice, C=12, Z=35) mod 97.
  const kontrola = 98 - mod97(bban + "123500");
  return `CZ${String(kontrola).padStart(2, "0")}${bban}`;
}

/** Zbytek po dělení 97 pro dlouhý číselný řetězec – po částech, ať nepřeteče. */
function mod97(cislice: string): number {
  let zbytek = 0;
  for (const c of cislice) {
    zbytek = (zbytek * 10 + (c.charCodeAt(0) - 48)) % 97;
  }
  return zbytek;
}

function soucet11(cislice: string): number {
  // Váhy ČNB: poslední číslice 1, pak 2, 4, 8, 5, 10, 9, 7, 3, 6.
  const vahy = [1, 2, 4, 8, 5, 10, 9, 7, 3, 6];
  return [...cislice].reverse().reduce((s, c, i) => s + Number(c) * vahy[i], 0) % 11;
}

/** Kontrolní součet IBANu (ISO 7064, mod 97). */
export function ibanSedi(iban: string): boolean {
  const s = iban.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (s.startsWith("CZ") && s.length !== 24)) return false;
  return mod97((s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (z) => String(z.charCodeAt(0) - 55))) === 1;
}

/**
 * Upozornění na překlep v čísle účtu a IBANu; null = v pořádku nebo prázdné.
 * Neblokuje uložení. Z čísla s překlepem by jinak vznikl formálně platný QR
 * kód a zákazník by zaplatil na cizí účet.
 */
export function upozorneniNaUcet(ucet: string | null | undefined, iban: string | null | undefined): string | null {
  const u = (ucet ?? "").replace(/\s/g, "").toUpperCase();
  const i = (iban ?? "").replace(/\s/g, "").toUpperCase();
  if (u && !/^[A-Z]{2}\d{2}/.test(u)) {
    const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(u);
    if (!m) return "Číslo účtu nemá tvar číslo/kód banky, třeba 19-2000145399/0800. Bez něj na faktuře nebude QR platba.";
    if (soucet11(m[1] ?? "0") !== 0 || soucet11(m[2]) !== 0) {
      return "V čísle účtu je nejspíš překlep, nesedí kontrolní součet. Zkontrolujte ho, jinak by platby mohly odejít na jiný účet.";
    }
  } else if (u && !ibanSedi(u)) return "V IBANu je nejspíš překlep, nesedí kontrolní součet.";
  if (i && !ibanSedi(i)) return "V IBANu je nejspíš překlep, nesedí kontrolní součet.";
  const zUctu = ibanZCislaUctu(u);
  if (zUctu && i.startsWith("CZ") && i !== zUctu) return "Číslo účtu a IBAN patří každé k jinému účtu. QR platba použije IBAN.";
  return null;
}
