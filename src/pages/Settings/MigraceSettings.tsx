import { useState } from "react";
import { Button, Card } from "../../components/ui";
import { showToast } from "../../components/Toast";
import { supabase } from "../../lib/supabaseClient";
import { fetchAllPages } from "../../lib/fetchAllPages";
import { normalizePhone } from "../../lib/phone";
import { ImportZakazniku } from "../Customers/ImportZakazniku";
import { ImportZakazek } from "../../components/ImportZakazek";
import { ImportCeniku } from "../../components/ImportCeniku";
import { tr, trN } from "../../i18n/preklad";

/**
 * Nastavení → Migrace z jiného systému: zákazníci, zakázky a ceník z CSV
 * na jednom místě, s návodem, jak data z konkurence dostat ven. Samotné
 * dialogy jsou ty, které se používají i jinde (zákazníci mají tlačítko
 * i na stránce Zákazníci).
 */
export function MigraceSettings({ activeServiceId }: { activeServiceId: string | null }) {
  const [otevreno, setOtevreno] = useState<"zakaznici" | "zakazky" | "cenik" | null>(null);
  const [telefony, setTelefony] = useState<Set<string>>(new Set());
  const [nacitam, setNacitam] = useState(false);

  /* Import zákazníků pozná duplicity podle telefonu – seznam se tahá až po
     kliknutí, ať Nastavení nečtou celý adresář při každém otevření. */
  const otevritZakazniky = async () => {
    if (!activeServiceId || !supabase) return;
    setNacitam(true);
    const r = await fetchAllPages<{ phone: string | null }>((from, to) =>
      (supabase!.from("customers") as any).select("phone").eq("service_id", activeServiceId).order("id").range(from, to),
    );
    setNacitam(false);
    if (r.error) {
      showToast(tr("Nepodařilo se načíst stávající zákazníky"), "error");
      return;
    }
    setTelefony(new Set(r.data.map((c) => normalizePhone(c.phone)).filter((p): p is string => !!p)));
    setOtevreno("zakaznici");
  };

  const krok: React.CSSProperties = { display: "grid", gap: 4 };
  const nadpis: React.CSSProperties = { fontWeight: 800, fontSize: "var(--text-sm)", color: "var(--text)" };
  const text: React.CSSProperties = { fontSize: "var(--text-sm)", color: "var(--muted)", lineHeight: 1.5 };

  return (
    <>
      <Card>
        <div style={{ marginBottom: "var(--space-3)" }}>
          <div style={{ fontWeight: 900, fontSize: "var(--text-base)", color: "var(--text)" }}>{tr("Migrace z jiného systému")}</div>
          <div style={text}>
            {tr("Přechod ze Zakázkového listu, MyRepair nebo z tabulky v Excelu. Stačí sešit .xlsx nebo CSV: první řádek jsou názvy sloupců, oddělovač se pozná sám a sloupce jdou před importem přemapovat. Co už v servisu je (telefon zákazníka, číslo zakázky, název v katalogu), se přeskočí – import jde bez obav spustit víckrát.")}
          </div>
        </div>

        <div style={{ display: "grid", gap: "var(--space-3)" }}>
          <div style={krok}>
            <div style={nadpis}>{tr("1. Zákazníci")}</div>
            <div style={text}>{tr("Jméno, telefon, e-mail, firma, adresa. Duplicity se poznají podle telefonu.")}</div>
            <div><Button variant="soft" size="sm" onClick={() => void otevritZakazniky()} disabled={!activeServiceId || nacitam}>{nacitam ? tr("Načítám…") : tr("Importovat zákazníky")}</Button></div>
          </div>
          <div style={krok}>
            <div style={nadpis}>{tr("2. Zakázky")}</div>
            <div style={text}>{tr("Číslo, datum přijetí a vydání, stav, zákazník, zařízení, sériové číslo/IMEI, závada, provedené opravy s cenou. Cizí stavy se přiřadí ke stavům servisu (jde upravit); vydané zakázky dostanou datum dokončení, takže sedí ve statistikách.")}</div>
            <div><Button variant="soft" size="sm" onClick={() => setOtevreno("zakazky")} disabled={!activeServiceId}>{tr("Importovat zakázky")}</Button></div>
          </div>
          <div style={krok}>
            <div style={nadpis}>{tr("3. Ceník oprav")}</div>
            <div style={text}>{tr("Značka, kategorie, model, oprava, cena, náklady, čas – jeden řádek na opravu u modelu. Doplní katalog na stránce Zařízení.")}</div>
            <div><Button variant="soft" size="sm" onClick={() => setOtevreno("cenik")} disabled={!activeServiceId}>{tr("Importovat ceník")}</Button></div>
          </div>
        </div>
      </Card>

      <ImportZakazniku
        open={otevreno === "zakaznici"}
        onClose={() => setOtevreno(null)}
        activeServiceId={activeServiceId}
        existujiciTelefony={telefony}
        onHotovo={(v) => showToast(v.novych > 0 ? trN(v.novych, "Založen {n} zákazník", "Založeni {n} zákazníci", "Založeno {n} zákazníků") : tr("Žádný nový zákazník"), v.chyb > 0 ? "error" : "success")}
      />
      <ImportZakazek
        open={otevreno === "zakazky"}
        onClose={() => setOtevreno(null)}
        activeServiceId={activeServiceId}
        onHotovo={(v) => showToast(v.novych > 0 ? trN(v.novych, "Založena {n} zakázka", "Založeny {n} zakázky", "Založeno {n} zakázek") : tr("Žádná nová zakázka"), v.chyb > 0 ? "error" : "success")}
      />
      <ImportCeniku
        open={otevreno === "cenik"}
        onClose={() => setOtevreno(null)}
        activeServiceId={activeServiceId}
        onHotovo={(v) => showToast(v.chyby.length > 0 ? tr("Import ceníku skončil s chybou") : tr("Ceník doplněn: {opravy}, {modely}", { opravy: trN(v.oprav, "{n} oprava", "{n} opravy", "{n} oprav"), modely: trN(v.modelu, "{n} model", "{n} modely", "{n} modelů") }), v.chyby.length > 0 ? "error" : "success")}
      />
    </>
  );
}
