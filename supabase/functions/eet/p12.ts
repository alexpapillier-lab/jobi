/**
 * Rozbalení pokladního certifikátu EET (.p12 z DIS+).
 *
 * Soubory z DIS+ jsou šifrované starým 3DES (OpenSSL 3 je bez volby -legacy
 * neotevře), proto node-forge, který je čte bez nativních knihoven. Vrací
 * privátní klíč jako PKCS#8 (pro WebCrypto) a certifikát v DER. Heslo ani
 * obsah souboru se nikam neukládají ani nelogují.
 */
import forge from "https://esm.sh/node-forge@1.3.1";

export type RozbalenyCertifikat = {
  klicPkcs8B64: string;
  certDerB64: string;
  cn: string;
  platnyOd: Date;
  platnyDo: Date;
  /** SHA-256 otisk certifikátu (hex), pro kontrolu výměny v Nastavení. */
  otisk: string;
};

export class ChybaCertifikatu extends Error {}

function derNaB64(der: string): string {
  return forge.util.encode64(der);
}

export function rozbalP12(p12B64: string, heslo: string): RozbalenyCertifikat {
  let p12: any;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.decode64(p12B64));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, heslo);
  } catch {
    throw new ChybaCertifikatu("Soubor nejde otevřít – zkontrolujte, že je to .p12 z DIS+ a heslo k němu.");
  }

  const klice = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ].filter((b: any) => b?.key);
  const certy = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).filter((b: any) => b?.cert);
  if (klice.length !== 1) throw new ChybaCertifikatu("V souboru musí být právě jeden privátní klíč.");
  const klic = klice[0].key;

  // Certifikát poplatníka = ten, jehož veřejný klíč patří k privátnímu klíči
  // (soubor může obsahovat i certifikáty certifikační autority).
  const vlastni = certy.find((b: any) => {
    const pub = b.cert.publicKey;
    return pub?.n && klic.n && pub.n.equals(klic.n) && pub.e.equals(klic.e);
  });
  if (!vlastni) throw new ChybaCertifikatu("V souboru chybí certifikát k privátnímu klíči.");
  const cert = vlastni.cert;
  if (klic.n.bitLength() < 2048) throw new ChybaCertifikatu("Klíč certifikátu je kratší než 2048 bitů.");

  const cn = String(cert.subject.getField("CN")?.value ?? "").trim();
  const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const pkcs8 = forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(klic))).getBytes();
  const md = forge.md.sha256.create();
  md.update(certDer);

  return {
    klicPkcs8B64: derNaB64(pkcs8),
    certDerB64: derNaB64(certDer),
    cn,
    platnyOd: cert.validity.notBefore,
    platnyDo: cert.validity.notAfter,
    otisk: md.digest().toHex(),
  };
}
