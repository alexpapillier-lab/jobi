import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, PageHeader, Segmented } from "../components/ui";
import { StatusBadge } from "../components/tickets/StatusBadge";
import { useStatuses } from "../state/StatusesStore";
import { useAuth } from "../auth/AuthProvider";
import { useBranches, filterByBranch } from "../context/BranchContext";
import { useClenoveServisu } from "../hooks/useClenoveServisu";
import { useChatZapnuty } from "../hooks/useChatZapnuty";
import { useNastaveniServisu } from "./Orders/hooks/useNastaveniServisu";
import { jeMimoPobocku, umisteniZakazky } from "../lib/zasilky";
import { otevriChat } from "../lib/chat";
import type { Rezervace } from "../lib/rezervace";
import { otevritRezervaci } from "./Calendar/Rezervace";
import {
  dnuOd,
  jeDnes,
  mapujRezervaciDnes,
  roztridDnes,
  rozpoznejRoleStavu,
  vychoziRozsah,
  type RozsahDnes,
  type ZakazkaDnes,
} from "../lib/dnes";
import { RadekSekce, SekceKarta, type TonSekce } from "./Dnes/SekceKarta";
import { usePokladnaDnes } from "./Dnes/usePokladnaDnes";
import { cenaZakazky } from "../lib/pokladna";
import { kc } from "./Pokladna/format";
import { useDnesData, usePridelovaniTechnika } from "./Dnes/useDnesData";
import { nactiRozsahDnes, ulozRozsahDnes } from "./Dnes/predvolby";
import { useObjednavky, zalozitZakazkuZObjednavky, StitekObjednavky } from "./Orders/PrichoziObjednavky";
import { jeOtevrena, popisDopravy, sledovaciOdkazy } from "../lib/objednavky";
import { mesicBezeZmeny, pocetDni, pozadejFiltrDlouho, spoctiZapomenute, VYPNUTO_DNI_VE_STAVU } from "../lib/dniVeStavu";

/**
 * Dnes – jedna obrazovka pro technika bez klikání.
 *
 * Po termínu, dnešní termíny, rezervace na dnešek, co je připravené
 * k převzetí, co čeká na díl nebo na zákazníka, co mám přidělené
 * a nepřečtené zprávy v chatu. Jak se zakázky do sekcí třídí, je
 * v `src/lib/dnes.ts` (i s testem); tady je jen vykreslení.
 *
 * Každý řádek otevře detail zakázky událostí `jobsheet:navigate`
 * (`page: "orders"`, `openTicketId`, `returnToPage: "dnes"`) – stejnou
 * cestou jako zmínka v chatu, bez importu ze Zakázek. Po zavření detailu
 * se vrací sem.
 *
 * Respektuje vybranou pobočku (filtr jako v Zakázkách). Co člen nesmí
 * vidět, nepustí databáze (RLS na zakázkách, rezervacích, objednávkách
 * i chatu); ceny se tu neukazují vůbec.
 */

type Props = {
  activeServiceId: string | null;
  /** Rezervace bez zakázky → příjem s předvyplněnými údaji (jako v Kalendáři). */
  onZalozitZakazku?: (rezervace: Rezervace) => void;
};

function otevriZakazku(ticketId: string) {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: ticketId, returnToPage: "dnes" } }));
}

function otevriStranku(page: string, subsection?: string) {
  window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: subsection ? { page, subsection } : { page } }));
}

const casFmt = (iso: string) => new Date(iso).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
const datumFmt = (iso: string) => new Date(iso).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });

/** „1 den“, „3 dny“, „5 dní“. */
function dny(n: number): string {
  if (n === 1) return "1 den";
  if (n >= 2 && n <= 4) return `${n} dny`;
  return `${n} dní`;
}

/** „před 3 dny“ / „dnes“ – kolik dní po termínu. */
function poTerminu(iso: string | null, ted: Date): string {
  if (!iso) return "";
  const d = dnuOd(iso, ted);
  if (d === 0) return `dnes v ${casFmt(iso)}`;
  if (d === 1) return "od včera";
  return `${dny(d)} po termínu`;
}

function terminDnes(iso: string | null): string {
  return iso ? `do ${casFmt(iso)}` : "";
}

function ceka(z: ZakazkaDnes, ted: Date): string {
  const d = dnuOd(z.updatedAt ?? z.createdAt, ted);
  return d === 0 ? "od dneška" : `${dny(d)}`;
}

export default function Dnes({ activeServiceId, onZalozitZakazku }: Props) {
  const { session } = useAuth();
  const mujId = session?.user?.id ?? null;
  const { statuses, loading: stavyNacitam, getByKey } = useStatuses();
  const { activeBranchId, isMulti, activeBranch, branchById } = useBranches();
  const { zasilkyZapnuty, nastaveniDniVeStavu } = useNastaveniServisu(activeServiceId);
  const pokladna = usePokladnaDnes(activeServiceId, activeBranchId, statuses);
  const chatZapnuty = useChatZapnuty(activeServiceId);
  const pridelovani = usePridelovaniTechnika(activeServiceId);

  const koncoveStavy = useMemo(() => statuses.filter((s) => s.isFinal).map((s) => s.key), [statuses]);
  const { zakazky: vsechny, dilNaCeste, rezervace, neprectene, nacitam, chyba, obnovit } = useDnesData({
    serviceId: activeServiceId,
    koncoveStavy,
    stavyNacteny: !stavyNacitam && statuses.length > 0,
    chatZapnuty,
  });

  // „Teď“ po minutě – dnešní termín se o půl třetí sám přesune do Po termínu.
  const [ted, setTed] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setTed(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  /* Volba Jen moje / Celý tým – z osobních voleb, i když přijde z jiného zařízení. */
  const [ulozenyRozsah, setUlozenyRozsah] = useState<RozsahDnes | null>(() => nactiRozsahDnes());
  useEffect(() => {
    const na = () => setUlozenyRozsah(nactiRozsahDnes());
    window.addEventListener("jobsheet:ui-updated", na);
    return () => window.removeEventListener("jobsheet:ui-updated", na);
  }, []);

  /* Zakázky v zásilce nebo fyzicky na jiné pobočce se do sekcí nepočítají (nejsou
     na pobočce, nejde s nimi pracovat); ukazuje je karta Mimo pobočku. */
  const skryvatMimo = zasilkyZapnuty && isMulti && !!activeBranchId;
  const { zakazky, mimoPobocku } = useMemo(() => {
    const vPobocce = filterByBranch(vsechny, activeBranchId);
    if (!skryvatMimo) return { zakazky: vPobocce, mimoPobocku: [] as ZakazkaDnes[] };
    return {
      zakazky: vPobocce.filter((z) => !jeMimoPobocku(z, activeBranchId)),
      mimoPobocku: vPobocce.filter((z) => jeMimoPobocku(z, activeBranchId)),
    };
  }, [vsechny, activeBranchId, skryvatMimo]);
  const koncove = useMemo(() => new Set(koncoveStavy), [koncoveStavy]);
  const pocetMojich = useMemo(
    () => (mujId ? zakazky.filter((z) => z.assignedTo === mujId && !koncove.has(z.status ?? "")).length : 0),
    [zakazky, mujId, koncove],
  );
  const rozsah = vychoziRozsah(ulozenyRozsah, pocetMojich, pridelovani);
  const zmenRozsah = useCallback((r: RozsahDnes) => {
    setUlozenyRozsah(r);
    ulozRozsahDnes(r);
  }, []);

  /* Objednávky z webu (API, formulář): co dorazilo nahoře, pak co je na cestě. */
  const { objednavky, nacteno: objednavkyNacteny } = useObjednavky(activeServiceId);
  const objednavkyKVyrizeni = useMemo(() => {
    const poradi: Record<string, number> = { dorazilo: 0, na_ceste: 1, nova: 2 };
    return objednavky
      .filter((o) => jeOtevrena(o.stav) && (!activeBranchId || !o.branch_id || o.branch_id === activeBranchId))
      .sort((a, b) => (poradi[a.stav] ?? 9) - (poradi[b.stav] ?? 9) || b.created_at.localeCompare(a.created_at));
  }, [objednavky, activeBranchId]);
  const pocetDorazilo = objednavkyKVyrizeni.filter((o) => o.stav === "dorazilo").length;
  const pocetNaCeste = objednavkyKVyrizeni.filter((o) => o.stav === "na_ceste").length;

  const rezervaceDnes = useMemo(() => rezervace.map((r) => mapujRezervaciDnes(r as unknown as Record<string, unknown>)), [rezervace]);
  const sekce = useMemo(
    () => roztridDnes({ zakazky, stavy: statuses, zakazkySDilemNaCeste: dilNaCeste, rezervace: rezervaceDnes, mujId, jenMoje: rozsah === "moje", ted }),
    [zakazky, statuses, dilNaCeste, rezervaceDnes, mujId, rozsah, ted],
  );
  const role = useMemo(() => rozpoznejRoleStavu(statuses), [statuses]);
  /* Zapomenuté zakázky: rozpracované zakázky pobočky, které ve svém stavu
     leží déle, než servis nastavil (Nastavení → Průběh zakázky → Dlouho ve stavu).
     Jen upozornění v aplikaci – nic se neposílá. */
  const zapomenute = useMemo(
    () => spoctiZapomenute(zakazky, nastaveniDniVeStavu, statuses.map((s) => s.key), ted),
    [zakazky, nastaveniDniVeStavu, statuses, ted],
  );
  // Servis bez nastaveného hlídání: aspoň to, na co měsíc nikdo nesáhl.
  // Výchozí konstanta = nastavení se ještě nenačetlo, karta by jen problikla.
  const bezeZmeny = useMemo(() => nastaveniDniVeStavu === VYPNUTO_DNI_VE_STAVU ? [] : mesicBezeZmeny(zakazky, nastaveniDniVeStavu, ted), [zakazky, nastaveniDniVeStavu, ted]);
  const pocetZapomenutych = zapomenute.reduce((a, z) => a + z.pocet, 0);
  const nazevPripraveno = useMemo(() => {
    const k = [...role.kPrevzeti][0];
    return k ? getByKey(k)?.label ?? null : null;
  }, [role, getByKey]);

  const { jmeno } = useClenoveServisu(activeServiceId, pridelovani && rozsah === "tym");
  const celkemNeprectenych = neprectene.reduce((a, k) => a + k.pocet, 0);

  const stav = (z: ZakazkaDnes) => {
    const m = z.status ? getByKey(z.status) : undefined;
    return m ? <StatusBadge label={m.label} bg={m.bg ?? "#6b7280"} fg={m.fg} /> : null;
  };
  const kdo = (z: ZakazkaDnes) => {
    if (rozsah !== "tym" || !pridelovani || !z.assignedTo) return null;
    return z.assignedTo === mujId ? "vy" : jmeno(z.assignedTo);
  };
  const podtitulek = (z: ZakazkaDnes) => [z.customerName, kdo(z)].filter(Boolean).join(" · ");

  const kdeJe = (z: ZakazkaDnes) => {
    const u = umisteniZakazky(z);
    const nazev = (id: string) => branchById(id)?.name ?? "jiná pobočka";
    if (u.druh === "na_ceste") return `na cestě → ${nazev(u.doBranchId)}`;
    if (u.druh === "jinde") return `na pobočce ${nazev(u.branchId)}`;
    return "";
  };

  const radek = (z: ZakazkaDnes, poznamka: string, ton: TonSekce) => (
    <RadekSekce
      key={z.id}
      onClick={() => otevriZakazku(z.id)}
      kod={z.code}
      titulek={z.title}
      podtitulek={podtitulek(z)}
      poznamka={poznamka || undefined}
      poznamkaTon={ton}
      vpravo={stav(z)}
      title="Otevřít detail zakázky"
    />
  );

  // Po výpadku karta nesmí tvrdit „nic není po termínu“.
  const nenacteno = chyba ? "Nenačteno." : null;
  const denText = ted.toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
  const dnesText = denText.charAt(0).toUpperCase() + denText.slice(1);
  const souhrn = [
    sekce.po_terminu.length > 0 ? `${sekce.po_terminu.length} po termínu` : null,
    sekce.dnes_termin.length > 0 ? `${sekce.dnes_termin.length} dnes dokončit` : null,
    sekce.rezervace.length > 0 ? `${sekce.rezervace.length} ${sekce.rezervace.length === 1 ? "rezervace" : sekce.rezervace.length <= 4 ? "rezervace" : "rezervací"}` : null,
    sekce.rezervaceNove.length > 0 ? `${sekce.rezervaceNove.length} ${sekce.rezervaceNove.length === 1 ? "nová rezervace" : sekce.rezervaceNove.length <= 4 ? "nové rezervace" : "nových rezervací"}` : null,
    sekce.k_prevzeti.length > 0 ? `${sekce.k_prevzeti.length} k převzetí` : null,
    pocetDorazilo > 0 ? `${pocetDorazilo} ${pocetDorazilo === 1 ? "zásilka dorazila" : pocetDorazilo <= 4 ? "zásilky dorazily" : "zásilek dorazilo"}` : null,
  ].filter(Boolean).join(" · ");
  const pobockaText = isMulti && activeBranch ? ` · ${activeBranch.name}` : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)", minWidth: 0 }}>
      <PageHeader
        title="Dnes"
        subtitle={
          <>
            {dnesText}
            {pobockaText}
            {souhrn ? ` · ${souhrn}` : nacitam ? " · načítám…" : ""}
          </>
        }
        actions={
          <>
            {pridelovani && (
              <Segmented<RozsahDnes>
                ariaLabel="Čí zakázky ukázat"
                size="sm"
                dataTour="dnes-rozsah"
                value={rozsah}
                onChange={zmenRozsah}
                options={[
                  { value: "moje", label: pocetMojich > 0 ? `Jen moje (${pocetMojich})` : "Jen moje" },
                  { value: "tym", label: "Celý tým" },
                ]}
              />
            )}
            <Button variant="ghost" size="sm" onClick={obnovit} title="Načíst znovu">
              Obnovit
            </Button>
          </>
        }
      />

      {chyba && (
        <div role="alert" style={{ display: "flex", alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap", padding: "var(--space-3) var(--space-4)", borderRadius: "var(--radius-sm)", background: "var(--danger-soft)", color: "var(--danger-text)", fontSize: "var(--text-base)", fontWeight: 600 }}>
          <span style={{ flex: 1, minWidth: 0 }}>{chyba}</span>
          <Button variant="soft" size="sm" onClick={obnovit}>Zkusit znovu</Button>
        </div>
      )}

      {/* Karty vedle sebe, na telefonu pod sebou. min(100%, …) – ani úzký
          displej nedostane kartu širší, než je sám. */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 340px), 1fr))", gap: "var(--space-4)", alignItems: "start", minWidth: 0 }}>
        <SekceKarta
          dataTour="dnes-po-terminu"
          titulek="Po termínu"
          popis="Předpokládaný termín dokončení už minul."
          pocet={sekce.po_terminu.length}
          ton="danger"
          nacitam={nacitam}
          prazdno={nenacteno ?? "Nic není po termínu. Termín zadáte v detailu zakázky v poli Předpokládaný termín dokončení."}
        >
          {sekce.po_terminu.map((z) => radek(z, poTerminu(z.expectedAt, ted), "danger"))}
        </SekceKarta>

        {/* Jen když je hlídání zapnuté a něco překročilo limit – jinak by to byla jen prázdná karta. */}
        {!nacitam && zapomenute.length > 0 && (
          <SekceKarta
            dataTour="dnes-zapomenute"
            titulek="Zapomenuté zakázky"
            popis="Ve svém stavu déle, než máte nastavené. Typicky hotové, které nikdo nepřepnul dál."
            pocet={pocetZapomenutych}
            ton="danger"
            prazdno=""
            akce={<Button variant="ghost" size="sm" onClick={() => pozadejFiltrDlouho(null)}>Zobrazit v Zakázkách</Button>}
          >
            {zapomenute.map((z) => {
              const m = getByKey(z.stav);
              const limit = nastaveniDniVeStavu.dniPodleStavu[z.stav];
              return (
                <RadekSekce
                  key={z.stav}
                  onClick={() => pozadejFiltrDlouho(z.stav)}
                  titulek={m?.label ?? z.stav}
                  podtitulek={`limit ${pocetDni(limit)} · nejdéle ${pocetDni(z.nejdeleDni)}`}
                  vpravo={<span style={{ minWidth: 22, padding: "1px var(--space-2)", borderRadius: "var(--radius-pill)", background: "var(--danger-strong)", color: "#fff", fontSize: "var(--text-xs)", fontWeight: 800, textAlign: "center" }}>{z.pocet}</span>}
                  title={`Zobrazit zakázky ve stavu „${m?.label ?? z.stav}“ po limitu`}
                />
              );
            })}
          </SekceKarta>
        )}

        <SekceKarta
          dataTour="dnes-termin"
          titulek="Dnes dokončit"
          popis="Termín dokončení je dnes."
          pocet={sekce.dnes_termin.length}
          ton="warning"
          nacitam={nacitam}
          prazdno={nenacteno ?? "Na dnešek žádný termín. Kalendář ukáže, co je naplánované na další dny."}
          akce={<Button variant="ghost" size="sm" onClick={() => otevriStranku("calendar")}>Kalendář</Button>}
        >
          {sekce.dnes_termin.map((z) => radek(z, terminDnes(z.expectedAt), "warning"))}
        </SekceKarta>

        <SekceKarta
          dataTour="dnes-rezervace"
          titulek="Rezervace na dnes"
          popis="Zákazníci objednaní přes formulář na webu."
          pocet={sekce.rezervace.length}
          ton="info"
          nacitam={nacitam}
          prazdno={nenacteno ?? "Na dnešek nikdo rezervaci nemá. Online rezervace zapnete v Nastavení → Komunikace se zákazníkem → Online rezervace."}
        >
          {sekce.rezervace.map((r) => {
            const plna = rezervace.find((x) => x.id === r.id);
            const maZakazku = !!r.ticketId;
            return (
              <RadekSekce
                key={r.id}
                onClick={() => {
                  if (r.ticketId) otevriZakazku(r.ticketId);
                  else if (plna && onZalozitZakazku) onZalozitZakazku(plna);
                  else otevriStranku("calendar");
                }}
                titulek={r.customerName || "Zákazník"}
                podtitulek={[r.deviceLabel, r.repairName].filter(Boolean).join(" · ")}
                poznamka={r.preferredAt ? casFmt(r.preferredAt) : undefined}
                poznamkaTon="info"
                vpravo={<span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--accent)", whiteSpace: "nowrap" }}>{maZakazku ? "Zakázka" : "Založit zakázku"}</span>}
                title={maZakazku ? "Otevřít zakázku z rezervace" : "Založit zakázku s údaji z rezervace"}
              />
            );
          })}
        </SekceKarta>

        {/* Jen když nějaká čeká – jinak by karta byla prázdné místo. */}
        {sekce.rezervaceNove.length > 0 && (
          <SekceKarta
            dataTour="dnes-rezervace-nove"
            titulek="Nové rezervace k potvrzení"
            popis="Zákazník čeká, že se mu ozvete. Potvrzení mu rovnou pošlete e-mailem nebo SMS."
            pocet={sekce.rezervaceNove.length}
            ton="info"
            nacitam={nacitam}
            prazdno=""
            akce={<Button variant="ghost" size="sm" onClick={() => otevriStranku("calendar")}>Kalendář</Button>}
          >
            {sekce.rezervaceNove.map((r) => (
              <RadekSekce
                key={r.id}
                onClick={() => otevritRezervaci(r.id, "potvrdit")}
                titulek={r.customerName || "Zákazník"}
                podtitulek={[r.deviceLabel, r.repairName].filter(Boolean).join(" · ")}
                poznamka={r.preferredAt ? new Date(r.preferredAt).toLocaleString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "bez termínu"}
                poznamkaTon="info"
                vpravo={<span style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--accent)", whiteSpace: "nowrap" }}>Potvrdit</span>}
                title="Potvrdit rezervaci v Kalendáři"
              />
            ))}
          </SekceKarta>
        )}

        {/* Jen servisům, kterým objednávky z webu chodí – jinak by karta byla jen prázdné místo. */}
        {objednavkyNacteny && objednavky.length > 0 && (
          <SekceKarta
            dataTour="dnes-objednavky"
            titulek="Objednávky z webu"
            popis={`Zařízení poslaná přes web. Dorazilo ${pocetDorazilo}, na cestě ${pocetNaCeste}.`}
            pocet={objednavkyKVyrizeni.length}
            ton="info"
            prazdno={nenacteno ?? "Žádná objednávka nečeká. Vyřízené najdete v Zakázkách nahoře v Příchozích objednávkách."}
            akce={<Button variant="ghost" size="sm" onClick={() => otevriStranku("orders")}>Zakázky</Button>}
          >
            {objednavkyKVyrizeni.map((o) => {
              const zasilka = sledovaciOdkazy(o).find((x) => x.smer !== "zpet");
              return (
                <RadekSekce
                  key={o.id}
                  onClick={() => zalozitZakazkuZObjednavky(o)}
                  kod={o.externi_cislo}
                  titulek={o.zakaznik_jmeno || "Zákazník"}
                  podtitulek={[o.zarizeni, o.pozadovana_oprava || o.popis_zavady].filter(Boolean).join(" · ")}
                  poznamka={[popisDopravy(o), zasilka?.text].filter(Boolean).join(" · ")}
                  poznamkaTon={o.stav === "dorazilo" ? "success" : "info"}
                  vpravo={<StitekObjednavky stav={o.stav} />}
                  title="Založit zakázku s údaji z objednávky"
                />
              );
            })}
          </SekceKarta>
        )}

        <SekceKarta
          dataTour="dnes-k-prevzeti"
          titulek="Připraveno k převzetí"
          popis={nazevPripraveno ? `Ve stavu „${nazevPripraveno}“ – kdo si může přijít. Nahoře nejdéle čekající.` : "Hotové zakázky, pro které si zákazník může přijít."}
          pocet={sekce.k_prevzeti.length}
          ton="success"
          nacitam={nacitam}
          prazdno={
            nenacteno ? nenacteno : nazevPripraveno
              ? `Nic nečeká na vyzvednutí. Hotovou zakázku přepněte do stavu „${nazevPripraveno}“ a objeví se tady.`
              : <>Servis nemá stav pro hotové zakázky. Přidejte ho v <LinkNastaveni sub="orders_statuses">Nastavení → Statusy zakázek</LinkNastaveni>.</>
          }
        >
          {sekce.k_prevzeti.map((z) => radek(z, `čeká ${ceka(z, ted)}`, "success"))}
        </SekceKarta>

        <SekceKarta
          dataTour="dnes-dil"
          titulek="Čeká na díl"
          popis="Objednaný díl ještě nedorazil, nebo je zakázka ve stavu čekání na díl."
          pocet={sekce.ceka_dil.length}
          ton="warning"
          nacitam={nacitam}
          prazdno={nenacteno ?? "Na díl nic nečeká. Díl objednaný z detailu zakázky („Objednat u dodavatele“) se tu objeví sám."}
        >
          {sekce.ceka_dil.map((z) => radek(z, dilNaCeste.has(z.id) ? `objednáno · ${ceka(z, ted)}` : `čeká ${ceka(z, ted)}`, "warning"))}
        </SekceKarta>

        <SekceKarta
          dataTour="dnes-zakaznik"
          titulek="Čeká na zákazníka"
          popis="Odeslaná cenová nabídka bez odpovědi, nebo stav čekání na zákazníka."
          pocet={sekce.ceka_zakaznik.length}
          ton="accent"
          nacitam={nacitam}
          prazdno={nenacteno ?? "Nikdo nemá nevyřízenou nabídku. Nabídku ke schválení pošlete z detailu zakázky přes portál."}
        >
          {sekce.ceka_zakaznik.map((z) => radek(z, z.quoteStatus === "sent" ? `nabídka · ${ceka(z, ted)}` : `čeká ${ceka(z, ted)}`, "accent"))}
        </SekceKarta>

        {pridelovani && (
          <SekceKarta
            dataTour="dnes-moje"
            titulek="Přidělené mně"
            popis="Všechny moje rozpracované zakázky podle termínu."
            pocet={sekce.moje.length}
            ton="accent"
            nacitam={nacitam}
            prazdno={nenacteno ?? "Nemáte přidělenou žádnou rozpracovanou zakázku. V detailu zakázky si ji vezmete tlačítkem Přidělit mně."}
          >
            {sekce.moje.map((z) =>
              radek(
                z,
                z.expectedAt ? (jeDnes(z.expectedAt, ted) ? `dnes ${casFmt(z.expectedAt)}` : new Date(z.expectedAt).getTime() < ted.getTime() ? poTerminu(z.expectedAt, ted) : `do ${datumFmt(z.expectedAt)}`) : "",
                z.expectedAt && new Date(z.expectedAt).getTime() < ted.getTime() ? "danger" : "accent",
              ),
            )}
          </SekceKarta>
        )}

        {pokladna.zapnuto && pokladna.nezaplacene.length + pokladna.bezUzaverky.length > 0 && (
          <SekceKarta
            dataTour="dnes-pokladna"
            titulek="Pokladna"
            popis="Vydané zakázky bez zapsané platby a pokladny, kterým chybí uzávěrka z minulých dnů."
            pocet={pokladna.nezaplacene.length + pokladna.bezUzaverky.length}
            ton="warning"
            prazdno=""
            akce={<Button variant="ghost" size="sm" onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "pokladna" } }))}>Otevřít pokladnu</Button>}
          >
            {[
              ...pokladna.bezUzaverky.map((p) => (
                <RadekSekce
                  key={`u-${p.id}`}
                  onClick={() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "pokladna" } }))}
                  titulek="Chybí uzávěrka"
                  podtitulek={p.nazev}
                  poznamka="uzavřít"
                  poznamkaTon="danger"
                  title="Otevřít pokladnu"
                />
              )),
              ...pokladna.nezaplacene.map((t) => (
                <RadekSekce
                  key={`t-${t.id}`}
                  onClick={() => otevriZakazku(t.id)}
                  kod={t.code}
                  titulek={t.title?.trim() || "Zakázka"}
                  podtitulek={t.customerName ?? undefined}
                  poznamka={`vydáno bez platby · ${kc(cenaZakazky(t))}`}
                  poznamkaTon="warning"
                  title="Otevřít detail zakázky"
                />
              )),
            ]}
          </SekceKarta>
        )}

        {!nacitam && bezeZmeny.length > 0 && (
          <SekceKarta
            dataTour="dnes-beze-zmeny"
            titulek="Měsíc beze změny"
            popis="Rozpracované zakázky, které 30 dní nikdo nepřepnul do jiného stavu. Nejstarší jsou první."
            pocet={bezeZmeny.length}
            ton="warning"
            prazdno=""
            akce={<Button variant="ghost" size="sm" title="Nastavit, po kolika dnech v kterém stavu upozornit" onClick={() => otevriStranku("settings", "orders_dni_ve_stavu")}>Nastavit hlídání</Button>}
          >
            {bezeZmeny.map(({ zakazka, dni }) => radek(zakazka, pocetDni(dni), "warning"))}
          </SekceKarta>
        )}

        {mimoPobocku.length > 0 && (
          <SekceKarta
            dataTour="dnes-mimo-pobocku"
            titulek="Mimo pobočku"
            popis="Zakázky v zásilce nebo fyzicky na jiné pobočce. V ostatních kartách nejsou, dokud se nevrátí."
            pocet={mimoPobocku.length}
            ton="muted"
            nacitam={nacitam}
            prazdno=""
          >
            {mimoPobocku.map((z) => radek(z, kdeJe(z), "muted"))}
          </SekceKarta>
        )}

        {chatZapnuty && (
          <SekceKarta
            dataTour="dnes-chat"
            titulek="Nepřečtené zprávy"
            popis="Chat týmu – kanály s novými zprávami."
            pocet={celkemNeprectenych}
            ton="info"
            prazdno={nenacteno ?? "Všechno přečtené. Chat otevřete bublinou vpravo dole."}
            akce={<Button variant="ghost" size="sm" onClick={() => otevriChat()}>Otevřít chat</Button>}
          >
            {neprectene.map((k) => (
              <RadekSekce
                key={k.kanal}
                onClick={() => otevriChat({ kanal: k.kanal })}
                titulek={k.nazev}
                podtitulek={k.kanal.startsWith("dm:") ? "Soukromá zpráva" : k.kanal.startsWith("pobocka:") ? "Pobočka" : "Celý servis"}
                vpravo={<span style={{ minWidth: 22, padding: "1px var(--space-2)", borderRadius: "var(--radius-pill)", background: "var(--danger-strong)", color: "#fff", fontSize: "var(--text-xs)", fontWeight: 800, textAlign: "center" }}>{k.pocet > 99 ? "99+" : k.pocet}</span>}
                title="Otevřít kanál v chatu"
              />
            ))}
          </SekceKarta>
        )}
      </div>
    </div>
  );
}

function LinkNastaveni({ sub, children }: { sub: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => otevriStranku("settings", sub)}
      style={{ border: "none", background: "none", padding: 0, color: "var(--accent)", fontWeight: 700, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit" }}
    >
      {children}
    </button>
  );
}
