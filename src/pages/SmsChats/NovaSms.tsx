import { podminkyHledani } from "../../lib/bezDiakritiky";
import { useEffect, useRef, useState } from "react";
import { getTypedSupabaseClient } from "../../lib/typedSupabase";
import { normalizePhone } from "../../lib/phone";
import { Button, Input } from "../../components/ui";
import { telefonCitelne } from "../../lib/smsPrehled";
import { tr } from "../../i18n/preklad";

/**
 * Nová SMS přímo ze stránky SMS chatů: vyhledání zákazníka podle jména nebo
 * telefonu, případně zadání čísla. Nic se neodesílá – jen se otevře chat
 * (existující konverzace, nebo nový chat, kde první zprávu napíše obsluha).
 */
type Nalez = { id: string; name: string | null; phone_norm: string };

/** Vypadá zadání jako telefonní číslo (aspoň 9 číslic, jen číslice a oddělovače)? */
export function jakoTelefon(text: string): string | null {
  const t = text.trim();
  if (!/^\+?[\d\s()-]{9,}$/.test(t)) return null;
  const digits = t.replace(/\D/g, "");
  if (digits.length < 9) return null;
  // Devět číslic bez předvolby = české číslo (jako jinde v aplikaci).
  const n = normalizePhone(!t.startsWith("+") && !t.startsWith("00") && digits.length === 9 ? `+420${digits}` : t);
  return n && /^\+[0-9]{8,15}$/.test(n) ? n : null;
}

export function NovaSms({ serviceId, onVybrat, onZavrit }: {
  serviceId: string;
  onVybrat: (telefon: string, jmeno: string) => void;
  onZavrit: () => void;
}) {
  const [dotaz, setDotaz] = useState("");
  const [nalezy, setNalezy] = useState<Nalez[]>([]);
  const [hledam, setHledam] = useState(false);
  const [chyba, setChyba] = useState(false);
  const pole = useRef<HTMLInputElement>(null);

  useEffect(() => { pole.current?.focus(); }, []);

  useEffect(() => {
    const t = dotaz.trim();
    const client = getTypedSupabaseClient();
    if (t.length < 2 || !client) {
      setNalezy([]);
      return;
    }
    let zruseno = false;
    const casovac = setTimeout(async () => {
      setHledam(true);
      const cislice = t.replace(/\D/g, "");
      const podminky = podminkyHledani(["name"], t);
      if (cislice.length >= 3) podminky.push(`phone_norm.like.*${cislice}*`);
      const { data, error } = await client
        .from("customers")
        .select("id, name, phone_norm")
        .eq("service_id", serviceId)
        .not("phone_norm", "is", null)
        .or(podminky.join(","))
        .order("name", { ascending: true })
        .limit(8);
      if (zruseno) return;
      setHledam(false);
      setChyba(!!error);
      setNalezy(((data ?? []) as Nalez[]).filter((n) => !!n.phone_norm));
    }, 250);
    return () => { zruseno = true; clearTimeout(casovac); };
  }, [dotaz, serviceId]);

  const cislo = jakoTelefon(dotaz);

  return (
    <div className="sms-nova" role="dialog" aria-label={tr("Nová SMS")} onKeyDown={(e) => { if (e.key === "Escape") onZavrit(); }}>
      <div className="sms-nova__hlava">
        <strong>{tr("Nová SMS")}</strong>
        <Button size="sm" variant="ghost" onClick={onZavrit}>{tr("Zrušit")}</Button>
      </div>
      <Input
        ref={pole}
        value={dotaz}
        onChange={(e) => setDotaz(e.target.value)}
        placeholder={tr("Jméno zákazníka nebo telefon")}
        aria-label={tr("Komu napsat")}
        data-testid="sms-nova-hledat"
        onKeyDown={(e) => {
          if (e.key === "Enter" && cislo) onVybrat(cislo, "");
        }}
      />
      <div className="sms-nova__nalezy">
        {cislo && (
          <button type="button" className="sms-radek" onClick={() => onVybrat(cislo, "")} data-testid="sms-nova-cislo">
            <span className="sms-kolecko" style={{ background: "var(--accent)" }} aria-hidden>#</span>
            <span className="sms-radek__tx">
              <span className="sms-radek__jmeno">{tr("Napsat na {cislo}", { cislo: telefonCitelne(cislo) })}</span>
            </span>
          </button>
        )}
        {nalezy.map((n) => (
          <button key={n.id} type="button" className="sms-radek" onClick={() => onVybrat(n.phone_norm, n.name?.trim() ?? "")} data-testid="sms-nova-zakaznik">
            <span className="sms-radek__tx">
              <span className="sms-radek__jmeno">{n.name?.trim() || telefonCitelne(n.phone_norm)}</span>
              <span className="sms-radek__nahled">{telefonCitelne(n.phone_norm)}</span>
            </span>
          </button>
        ))}
        {!hledam && dotaz.trim().length >= 2 && !cislo && nalezy.length === 0 && (
          <div className="sms-prazdne" style={{ padding: "var(--space-4)" }}>{chyba ? tr("Zákazníky se nepodařilo načíst. Zkuste to znovu, nebo zadejte číslo.") : tr("Žádný zákazník s telefonem. Zadejte číslo.")}</div>
        )}
      </div>
      <p className="sms-nova__pozn">{tr("Zpráva se neodešle hned – otevře se chat a text napíšete vy. Platí souhlasy zákazníka se SMS.")}</p>
    </div>
  );
}
