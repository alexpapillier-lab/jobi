/**
 * Karta „Provize“ na Přehledu Owneru. Žádné vlastní výpočty peněz: stejný zdroj a stejné
 * funkce jako obrazovka Peníze → Provize (servisySProvizemi, provize_prehled, krokVypocet,
 * krokVyuctovani nad přijatými provizemi z useEkonomika se stejným obdobím). Rozdíl je jediný:
 * karta jen čte – nesynchronizuje nové zakázky (provize_synchronizuj je zápis), to udělá až
 * otevření Provizí. Každý řádek vede na Provize vybraného servisu. Testovací servisy
 * (režim „Testovací“) se do karty nepočítají; interní jsou označené.
 */
import { useEffect, useMemo, useState } from "react";
import "./provize.css";
import type { AdminData } from "../data";
import { cislo, datum, kc } from "../format";
import { sestavHash } from "../smerovani";
import { Prazdno, Skelet } from "../ui";
import { jeDemo } from "../demoRezim";
import { useEkonomika } from "../ekonomika/data";
import { mesicZData, posunMesic } from "../finance/model";
import { krokVypocet, krokVyuctovani, type KrokVypocet, type KrokVyuctovani, type PrehledProvizi } from "./model";
import { nactiPrehledProvizi, servisySProvizemi, testovaciServisy } from "./data";

type Radek = { serviceId: string; zapnuto: boolean; prehled: PrehledProvizi | null; chyba: string | null };
type Spocteno = { serviceId: string; zapnuto: boolean; interni: boolean; nazev: string; vypocet: KrokVypocet; vyuct: KrokVyuctovani; sync: string | null; posledni: PrehledProvizi["vyuctovani"][number] | null };

export function ProvizeVPrehledu({ data }: { data: AdminData }) {
  const dnes = useMemo(() => data.nacteno ?? new Date(), [data.nacteno]);
  // Stejné období jako obrazovka Provize → stejná data přijatých provizí.
  const ek = useEkonomika(data, `${posunMesic(mesicZData(dnes), -36)}-01`);
  const demoServisy = useMemo(() => [...new Set((ek.data?.vyuctovani ?? []).map((v) => v.serviceId))], [ek.data]);
  const demoKlic = demoServisy.join(",");
  const [radky, setRadky] = useState<Radek[] | null>(null);
  const [chyba, setChyba] = useState<string | null>(null);

  useEffect(() => {
    if (!data.nacteno) return;
    if (jeDemo() && !demoKlic) return;
    let zruseno = false;
    const demoVyu = jeDemo() ? ek.data?.vyuctovani ?? [] : [];
    servisySProvizemi(demoKlic ? demoKlic.split(",") : [])
      .then((seznam) => Promise.all(seznam.map((s) => nactiPrehledProvizi(s.serviceId, demoVyu).then(
        (r): Radek => ({ ...s, prehled: r.prehled, chyba: null }),
        (e: unknown): Radek => ({ ...s, prehled: null, chyba: e instanceof Error ? e.message : String(e) }),
      ))))
      .then((r) => { if (!zruseno) { setRadky(r); setChyba(null); } }, (e: unknown) => { if (!zruseno) setChyba(e instanceof Error ? e.message : String(e)); });
    return () => { zruseno = true; };
  }, [data.nacteno, demoKlic]); // eslint-disable-line react-hooks/exhaustive-deps

  const nazvy = useMemo(() => new Map([...data.platby.map((p) => [p.serviceId, p.nazev] as const), ...data.servisy.map((s) => [s.service_id, s.service_name] as const)]), [data.platby, data.servisy]);
  const prijmy = ek.data?.prijmyProvizi;
  const testovaci = useMemo(() => testovaciServisy(data), [data]);
  const interni = useMemo(() => new Set((data.fakturace ?? []).filter((f) => f.rezim === "interni").map((f) => f.serviceId)), [data]);
  const spocteno = useMemo((): Spocteno[] | null => {
    if (!radky || !prijmy) return null;
    return radky.filter((r) => r.prehled && !testovaci.has(r.serviceId)).map((r) => {
      const p = r.prehled!;
      return {
        serviceId: r.serviceId, zapnuto: r.zapnuto, interni: interni.has(r.serviceId), nazev: nazvy.get(r.serviceId) ?? "Servis",
        vypocet: krokVypocet(p.polozky), vyuct: krokVyuctovani(p.vyuctovani, prijmy),
        sync: p.nastaveni?.posledni_sync_at ?? null,
        posledni: [...p.vyuctovani].sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null,
      };
    }).sort((a, b) => Number(b.zapnuto) - Number(a.zapnuto) || (b.vyuct.cekaNaDoklad + b.vypocet.kVyuctovani.provize) - (a.vyuct.cekaNaDoklad + a.vypocet.kVyuctovani.provize));
  }, [radky, prijmy, nazvy, testovaci, interni]);
  const selhalo = radky?.filter((r) => r.chyba && !testovaci.has(r.serviceId)) ?? [];
  const testovacich = radky?.filter((r) => testovaci.has(r.serviceId)).length ?? 0;
  const sync = spocteno?.map((s) => s.sync).filter((x): x is string => !!x).sort()[0] ?? null;

  return (
    <>
      <div className="ow-sec">
        <h2>Provize</h2>
        {spocteno && spocteno.length > 0 && <span>{spocteno.length === 1 ? "1 servis" : `${spocteno.length} ${spocteno.length < 5 ? "servisy" : "servisů"}`}{sync && <> · stav k {datum(sync)}</>}</span>}
        <a href={sestavHash({ sekce: "penize", cast: "provize" })}>Otevřít Provize</a>
      </div>
      <div className="ow-box pv-prehled">
        {chyba || ek.chyba ? <Prazdno nadpis="Provize se nepodařilo načíst">{chyba ?? ek.chyba}</Prazdno>
          : !spocteno ? [0, 1].map((i) => <div className="ow-row" key={i}><div className="ow-row-text"><Skelet sirka={160 + i * 40} /></div><Skelet sirka={80} /></div>)
          : spocteno.length === 0 && selhalo.length === 0 ? <Prazdno nadpis="Žádný servis nemá provize nastavené">Provize se zapínají v Peníze → Provize → Původní panel.</Prazdno>
          : (
            <>
              {spocteno.map((s) => (
                <a key={s.serviceId} className="ow-row pv-prehled-radek" href={sestavHash({ sekce: "penize", cast: "provize", parametry: { s: s.serviceId } })}>
                  <span className="ow-row-text">
                    <b>{s.nazev}</b>
                    <small>
                      {s.interni && "interní · "}{!s.zapnuto && "vypnuto · "}
                      {s.vypocet.keKontrole > 0 && <span data-ton="pozor">{cislo(s.vypocet.keKontrole)} ke kontrole · </span>}
                      {s.posledni ? `poslední vyúčtování ${s.posledni.oznaceni} (${datum(s.posledni.created_at)})` : "zatím bez vyúčtování"}
                    </small>
                  </span>
                  <span className="pv-prehled-cislo" title="Nevyúčtované, nevyřazené a rozhodnuté řádky – půjdou do příštího vyúčtování (krok 1 v Provizích).">
                    <small>K vyúčtování</small><b className="ow-num">{kc(s.vypocet.kVyuctovani.provize)}</b>
                  </span>
                  <span className="pv-prehled-cislo" title="Vyúčtováno, ale přijetí peněz ještě není doložené (krok 2 v Provizích).">
                    <small>Čeká na doložení</small><b className="ow-num">{kc(s.vyuct.cekaNaDoklad)}</b>
                  </span>
                </a>
              ))}
              {selhalo.length > 0 && <div className="ow-row"><span className="ow-row-text"><small>Nenačetlo se: {selhalo.map((r) => nazvy.get(r.serviceId) ?? "servis").join(", ")}</small></span></div>}
              <div className="ow-row pv-prehled-pozn"><small className="ow-dim">Nově dokončené zakázky se do výpočtu načtou při otevření Provizí.{testovacich > 0 && ` Bez ${testovacich === 1 ? "1 testovacího servisu" : `${testovacich} testovacích servisů`} – ty jsou jen v Provizích se štítkem „test“.`}</small></div>
            </>
          )}
      </div>
    </>
  );
}
