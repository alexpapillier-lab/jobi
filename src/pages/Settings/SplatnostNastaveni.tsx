import { useEffect, useState } from "react";
import { Card } from "../../lib/settingsUi";
import { Button, Input, SettingRow, SettingRows } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { mergeServiceConfig, nactiServiceConfig } from "../../lib/serviceSettingsSync";
import { KLIC_SPLATNOSTI, splatnostDni, splatnostZTextu } from "../../lib/splatnost";

/**
 * Nastavení → Fakturace: výchozí splatnost nových faktur ve dnech.
 *
 * Platí pro fakturu z editoru, automatickou fakturu i fakturu z API (když
 * program splatnost nepošle). U jednotlivé faktury jde splatnost dál změnit.
 * Už založených faktur se změna netýká.
 */
export function SplatnostNastaveni({ activeServiceId }: { activeServiceId: string | null }) {
  const [text, setText] = useState("");
  const [ulozeno, setUlozeno] = useState<number | null>(null);
  const [chyba, setChyba] = useState(false);
  const [uklada, setUklada] = useState(false);

  useEffect(() => {
    setUlozeno(null);
    setChyba(false);
    if (!activeServiceId) return;
    let zruseno = false;
    void nactiServiceConfig(activeServiceId).then((r) => {
      if (zruseno) return;
      if (r.stav === "chyba") {
        setChyba(true);
        return;
      }
      const dni = splatnostDni(r.stav === "ok" ? r.config : null);
      setUlozeno(dni);
      setText(String(dni));
    });
    return () => {
      zruseno = true;
    };
  }, [activeServiceId]);

  const nove = splatnostZTextu(text);
  const zmeneno = ulozeno !== null && nove !== ulozeno;

  const uloz = async () => {
    if (!activeServiceId || ulozeno === null) return;
    if (nove === null) {
      showToast("Splatnost zadejte jako celý počet dní od 0 do 365.", "error");
      return;
    }
    setUklada(true);
    const { error } = await mergeServiceConfig(activeServiceId, { [KLIC_SPLATNOSTI]: nove });
    setUklada(false);
    if (error) {
      showToast(`Splatnost se nepodařilo uložit: ${error}`, "error");
      return;
    }
    setUlozeno(nove);
    setText(String(nove));
    showToast(`Nové faktury budou mít splatnost ${nove} ${nove === 1 ? "den" : nove >= 2 && nove <= 4 ? "dny" : "dní"}`, "success");
  };

  return (
    <Card>
      <SettingRows>
        <SettingRow
          label="Splatnost faktur"
          description={
            chyba
              ? "Nastavení se nepodařilo načíst. Zkuste stránku obnovit."
              : "Počet dní od vystavení pro nové faktury – ruční, automatické i z API. U jednotlivé faktury jde splatnost změnit."
          }
          control={
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <Input
                type="text"
                inputMode="numeric"
                aria-label="Splatnost faktur ve dnech"
                data-testid="splatnost-dni"
                value={text}
                disabled={ulozeno === null || uklada}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && zmeneno) void uloz();
                }}
                placeholder="14"
                style={{ width: 72, textAlign: "right" }}
              />
              <span style={{ color: "var(--muted)", fontSize: "var(--text-base)" }}>dní</span>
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
