/**
 * Šifrování pokladních certifikátů EET (jen WebCrypto – běží v Deno i ve vitestu).
 *
 * Certifikát s privátním klíčem se v databázi drží jen zašifrovaný
 * (tabulka eet_certifikaty, bez přístupu klientů). Klíč k šifře je tajemství
 * edge funkcí EET_SIFROVACI_KLIC (base64, aspoň 32 bajtů) – v databázi ani
 * v gitu není. Z něj se pro každé nastavení (= poplatníka) odvodí vlastní klíč
 * HKDF-SHA256 s info = id nastavení a id je i v AAD: šifra jednoho servisu
 * přenesená k jinému nastavení nejde rozšifrovat.
 *
 * Heslo k .p12 se neukládá: edge funkce soubor rozbalí hned při nahrání a uloží
 * privátní klíč (PKCS#8) a certifikát (DER).
 */

export type EetTajemstvi = {
  /** Privátní klíč PKCS#8 (DER) v base64. */
  klic: string;
  /** Certifikát X.509 (DER) v base64. */
  cert: string;
};

type Obalka = { v: 1; iv: string; data: string };

const SUL = new TextEncoder().encode("jobi-eet-certifikat-v1");

function naBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

function zBase64(t: string): Uint8Array {
  const s = atob(t);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Hlavní klíč z tajemství; krátký nebo chybějící = chyba (nikdy se nešifruje slabě). */
export function hlavniKlic(tajemstvi: string | undefined): Uint8Array {
  const t = (tajemstvi ?? "").trim();
  if (!t) throw new Error("Chybí tajemství EET_SIFROVACI_KLIC.");
  let b: Uint8Array;
  try {
    b = zBase64(t);
  } catch {
    throw new Error("EET_SIFROVACI_KLIC není base64.");
  }
  if (b.length < 32) throw new Error("EET_SIFROVACI_KLIC musí mít aspoň 32 bajtů.");
  return b;
}

async function klicPro(hlavni: Uint8Array, nastaveniId: string): Promise<CryptoKey> {
  const zaklad = await crypto.subtle.importKey("raw", hlavni as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: SUL, info: new TextEncoder().encode(nastaveniId) },
    zaklad,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function zasifruj(hlavni: Uint8Array, nastaveniId: string, obsah: EetTajemstvi): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await klicPro(hlavni, nastaveniId);
  const data = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(nastaveniId) },
    k,
    new TextEncoder().encode(JSON.stringify(obsah)),
  ));
  const obalka: Obalka = { v: 1, iv: naBase64(iv), data: naBase64(data) };
  return JSON.stringify(obalka);
}

export async function rozsifruj(hlavni: Uint8Array, nastaveniId: string, sifra: string): Promise<EetTajemstvi> {
  let o: Obalka;
  try {
    o = JSON.parse(sifra) as Obalka;
  } catch {
    throw new Error("Uložený certifikát EET je poškozený.");
  }
  if (o?.v !== 1 || typeof o.iv !== "string" || typeof o.data !== "string") {
    throw new Error("Uložený certifikát EET má neznámý formát.");
  }
  const k = await klicPro(hlavni, nastaveniId);
  let otevreno: ArrayBuffer;
  try {
    otevreno = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: zBase64(o.iv) as BufferSource, additionalData: new TextEncoder().encode(nastaveniId) },
      k,
      zBase64(o.data) as BufferSource,
    );
  } catch {
    throw new Error("Certifikát EET nejde rozšifrovat (jiný klíč nebo jiné nastavení).");
  }
  const t = JSON.parse(new TextDecoder().decode(otevreno)) as EetTajemstvi;
  if (typeof t?.klic !== "string" || typeof t?.cert !== "string") throw new Error("Uložený certifikát EET je neúplný.");
  return t;
}
