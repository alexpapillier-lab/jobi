import { useEffect, useState } from "react";
import { Card } from "../../lib/settingsUi";
import { Button, Input, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { mergeServiceConfig, nactiServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_UZAMCENO_DO, uzamcenoDo } from "../../lib/vratkaDobropis";

/**
 * Nastavení → Fakturace: volitelné uzamčení období.
 *
 * Doklad s datem vystavení do zvoleného dne včetně nejde vystavit ani
 * stornovat (hlídá databáze). Prázdné pole = vypnuto, což je výchozí stav.
 */
export function UzamceniObdobiNastaveni({ activeServiceId }: { activeServiceId: string | null }) {
  const [text, setText] = useState("");
  const [ulozeno, setUlozeno] = useState<string | null | undefined>(undefined);
  const [chyba, setChyba] = useState(false);
  const [uklada, setUklada] = useState(false);

  useEffect(() => {
    setUlozeno(undefined);
    setChyba(false);
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        setChyba(true);
        return;
      }
      const d = uzamcenoDo(r.stav === "ok" ? r.config : null);
      setUlozeno(d);
      setText(d ?? "");
    });
    return () => {
      zruseno = true;
    };
  }, [activeServiceId]);

  const nove = text.trim() === "" ? null : uzamcenoDo({ [KLIC_UZAMCENO_DO]: text.trim() });
  const neplatne = text.trim() !== "" && nove === null;
  const zmeneno = ulozeno !== undefined && !neplatne && nove !== ulozeno;
  const dnes = new Date().toISOString().slice(0, 10);

  const uloz = async () => {
    if (!activeServiceId || ulozeno === undefined) return;
    if (nove !== null && nove >= dnes) {
      showToast("Uzamknout jde jen období, které už skončilo – zvolte den před dneškem.", "error");
      return;
    }
    setUklada(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_UZAMCENO_DO]: nove });
    setUklada(false);
    if (error) {
      showToast(`Uzamčení se nepodařilo uložit: ${error}`, "error");
      return;
    }
    setUlozeno(nove);
    showToast(nove ? "Období je uzamčené" : "Uzamčení období je vypnuté", "success");
  };

  return (
    <Card>
      <SettingRows>
        <SettingRow
          label="Uzamčení období"
          description={
            chyba
              ? "Nastavení se nepodařilo načíst. Zkuste stránku obnovit."
              : "Volitelné. Doklad s datem vystavení do zvoleného dne včetně nejde vystavit ani stornovat – třeba po předání podkladů účetní. Prázdné pole znamená vypnuto."
          }
          control={
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <Input
                type="date"
                aria-label="Uzamknout doklady do dne"
                data-testid="uzamceno-do"
                value={text}
                max={dnes}
                disabled={ulozeno === undefined || uklada}
                onChange={(e) => setText(e.target.value)}
              />
              {zmeneno && (
                <Button variant="primary" size="sm" onClick={() => void uloz()} disabled={uklada}>
                  Uložit
                </Button>
              )}
            </div>
          }
        />
      </SettingRows>
    </Card>
  );
}
