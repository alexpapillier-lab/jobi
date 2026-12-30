import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../ConfirmDialog";
import { Button } from "../ui";
import { ChatIcon } from "../icons";
import { showToast } from "../Toast";
import { normalizeError } from "../../utils/errorNormalizer";
import { nactiFakturuKOdeslani, odkazNaFakturu, posliOdkazNaFakturu, textSmsFaktury, type FakturaKOdeslani } from "../../lib/fakturaOdkaz";
import { tr } from "../../i18n/preklad";

/**
 * Tlačítko „Poslat odkaz v SMS“ (detail faktury i zakázky). Napřed ukáže číslo
 * a text, SMS odejde až po potvrzení obsluhou – sama nikdy.
 */
export function PoslatFakturuSms({ invoiceId, popisek, onOdeslano }: { invoiceId: string; popisek: string; onOdeslano?: () => void }) {
  const [nacita, setNacita] = useState(false);
  const [faktura, setFaktura] = useState<FakturaKOdeslani | null>(null);
  const aktualni = useRef(invoiceId);
  useEffect(() => {
    aktualni.current = invoiceId;
    setFaktura(null);
    setNacita(false);
  }, [invoiceId]);

  const otevri = async () => {
    setNacita(true);
    try {
      const f = await nactiFakturuKOdeslani(invoiceId);
      if (aktualni.current === invoiceId) setFaktura(f);
    } catch (e) {
      showToast(normalizeError(e), "error");
    } finally {
      if (aktualni.current === invoiceId) setNacita(false);
    }
  };

  return (
    <>
      <Button variant="soft" icon={<ChatIcon size={16} />} disabled={nacita} onClick={() => void otevri()} title={tr("Zákazník dostane SMS s odkazem, kde si fakturu otevře a stáhne v PDF")}>
        {popisek}
      </Button>
      <ConfirmDialog
        open={!!faktura}
        title={tr("Poslat odkaz na fakturu v SMS")}
        message={faktura ? tr("Na číslo {telefon} odejde SMS:\n\n{text}\n\nOdkaz platí 90 dní a jde zrušit v detailu faktury.", { telefon: faktura.telefon, text: textSmsFaktury(faktura.kind, faktura.number, odkazNaFakturu("…")) }) : ""}
        confirmLabel={tr("Odeslat SMS")}
        onConfirm={async () => {
          if (!faktura) return;
          await posliOdkazNaFakturu(faktura);
          setFaktura(null);
          showToast(tr("Odkaz na fakturu odeslán"), "success");
          onOdeslano?.();
        }}
        onCancel={() => setFaktura(null)}
      />
    </>
  );
}
