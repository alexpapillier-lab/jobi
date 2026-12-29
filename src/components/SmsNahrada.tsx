import { useRef, useState } from "react";
import type { CestaNahrady, MoznostNahrady } from "../../supabase/functions/_shared/smsNahrada";
import { posliNahradu, stahniZFronty } from "../lib/smsNahrada";
import { telefonCitelne } from "../lib/smsPrehled";
import { textZbyva, type ZbyvaSms } from "../lib/smsPredOdeslanim";
import { tr } from "../i18n/preklad";
import { ConfirmDialog } from "./ConfirmDialog";
import { showToast } from "./Toast";
import { Button } from "./ui";

type Props = {
  serviceId: string;
  zpravaId: string;
  moznost: Exclude<MoznostNahrady, null>;
  /** Má servis pro tuhle konverzaci spárovaný iPhone? */
  zIphonu: boolean;
  /** Číslo jobi, ze kterého může zpráva odejít; null = nenabízet. */
  cisloJobi: string | null;
  /** Jak by zpráva odešla z čísla jobi (bez diakritiky) a kolik SMS to je. */
  zJobi: { text: string; segmentu: number };
  zbyva: ZbyvaSms | null;
  onStazeno: () => void;
  onNahrazeno: (idNove: string | null) => void;
};

/** Tlačítka u SMS, která z iPhonu neodešla. Nic neposílají sama, vždy až po kliknutí. */
export function SmsNahrada({ serviceId, zpravaId, moznost, zIphonu, cisloJobi, zJobi, zbyva, onStazeno, onNahrazeno }: Props) {
  const [ptamSe, setPtamSe] = useState<CestaNahrady | null>(null);
  const [pracuji, setPracuji] = useState(false);
  const [vyrizeno, setVyrizeno] = useState(false);
  // Ref, ne stav: druhé kliknutí může přijít dřív, než se tlačítko překreslí.
  const bezi = useRef(false);
  const nejiste = moznost === "nejiste";

  const jednou = async (prace: () => Promise<void>) => {
    if (bezi.current) return;
    bezi.current = true;
    setPracuji(true);
    try {
      await prace();
    } catch (e) {
      showToast(e instanceof Error ? e.message : tr("Zpráva se neodeslala"), "error");
    } finally {
      bezi.current = false;
      setPracuji(false);
    }
  };

  const stahni = () => jednou(async () => {
    if (await stahniZFronty(zpravaId)) onStazeno();
    else showToast(tr("Telefon si zprávu už vyzvedl, stáhnout nejde. Počkejte, jestli se odeslala."), "error");
  });

  const posli = (cesta: CestaNahrady) => jednou(async () => {
    setPtamSe(null);
    const r = await posliNahradu(serviceId, zpravaId, cesta, nejiste);
    setVyrizeno(true);
    if (r.upozorneni) showToast(r.upozorneni, "error");
    onNahrazeno(r.id);
  });

  if (vyrizeno) return null;
  if (moznost === "fronta") {
    return (
      <Button size="sm" variant="ghost" disabled={pracuji} onClick={() => void stahni()} title={tr("Zpráva neodejde a můžete ji poslat jinak.")}>
        {tr("Stáhnout z fronty")}
      </Button>
    );
  }
  if (!zIphonu && !cisloJobi) return null;

  const varovani = tr("Telefon odeslání nepotvrdil, SMS už mohla odejít. Nejdřív se podívejte do aplikace Jobi SMS v telefonu. Když ji pošlete znovu, může ji zákazník dostat dvakrát.");
  const balicek = textZbyva(zbyva, zJobi.segmentu);
  return (
    <div data-testid="sms-nahrada" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
      {zIphonu && (
        <Button size="sm" variant="soft" disabled={pracuji} onClick={() => (nejiste ? setPtamSe("iphone") : void posli("iphone"))}>
          {tr("Poslat znovu")}
        </Button>
      )}
      {cisloJobi && (
        <Button size="sm" variant="soft" disabled={pracuji} onClick={() => setPtamSe("jobi")}>
          {tr("Poslat z čísla jobi")}
        </Button>
      )}
      <ConfirmDialog
        open={ptamSe !== null}
        variant={nejiste ? "danger" : "default"}
        title={ptamSe === "jobi" ? tr("Poslat z čísla jobi?") : tr("Opravdu poslat znovu?")}
        message={[
          nejiste ? varovani : null,
          ptamSe === "jobi" ? tr("Zákazníkovi přijde z čísla {cislo}, ne z vašeho. Když odpoví, odpověď půjde na tohle číslo a uvidíte ji tady v chatu.", { cislo: telefonCitelne(cisloJobi ?? "") }) : null,
          ptamSe === "jobi" ? `${tr("Počítá se do balíčku: {n} SMS", { n: zJobi.segmentu })}${balicek ? ` (${balicek.text})` : ""}.` : null,
          ptamSe === "jobi" ? `${tr("Odejde přesně takto")}:\n${zJobi.text}` : null,
        ].filter(Boolean).join("\n\n")}
        confirmLabel={nejiste ? tr("Přesto poslat") : tr("Poslat")}
        onCancel={() => setPtamSe(null)}
        onConfirm={() => { if (ptamSe) return posli(ptamSe); }}
      />
    </div>
  );
}
