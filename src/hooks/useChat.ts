import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  KANAL_SERVIS,
  frontaJakoZpravy,
  hledej,
  hraniceNeprectenych,
  jePlatnyKlic,
  kanalZpravy,
  naFrontuChatu,
  nactiKanaly,
  nactiPrehled,
  nactiPripnutou,
  nactiZpravy,
  nahledZpravy,
  neprecteneZPrehledu,
  obnovReakce,
  odesliFrontuChatu,
  oznacPrecteno,
  posliZpravu,
  prehledPoZprave,
  prepniReakci,
  pripni,
  reaguj,
  smaz,
  sledujChat,
  souhrnNeprectenych,
  upravZpravu,
  zminujeMe,
  type Kanal,
  type PrehledKanalu,
  type NeodeslanaZprava,
  type PrilohaChatu,
  type Zminka,
  type ZpravaChatu,
} from "../lib/chat";
import { JMENO_PODPORA, bezRootOwnera, skrytyRootOwner } from "../lib/rootOwner";
import {
  maUpozornit,
  nactiRezim,
  nactiZtlumene,
  oknoMaFokus,
  ulozRezim,
  ulozZtlumene,
  upozorniNaZpravu,
  zacinkej,
  type RezimUpozorneni,
} from "../lib/chatUpozorneni";
import { useClenoveServisu } from "./useClenoveServisu";
import { tr, trD } from "../i18n/preklad";

/**
 * Stav plovoucího chatu: kanály, nepřečtené, zprávy aktivního kanálu,
 * realtime odběr a fronta neodeslaných.
 *
 * Aktivní kanál se pamatuje na zařízení zvlášť pro každý servis – kdo
 * pracuje hlavně na jedné pobočce, nechce po každém startu přepínat.
 */

const klicKanalu = (serviceId: string) => `jobi_chat_kanal__${serviceId}`;

function nactiUlozenyKanal(serviceId: string): string {
  try {
    const v = localStorage.getItem(klicKanalu(serviceId));
    return v && jePlatnyKlic(v) ? v : KANAL_SERVIS;
  } catch {
    return KANAL_SERVIS;
  }
}

function ulozKanal(serviceId: string, kanal: string): void {
  try {
    localStorage.setItem(klicKanalu(serviceId), kanal);
  } catch {
    /* soukromý režim */
  }
}

/** Nahradí zprávu se stejným id, nebo ji přidá na konec – realtime i vlastní odeslání chodí dvakrát. */
function slouc(seznam: ZpravaChatu[], z: ZpravaChatu): ZpravaChatu[] {
  const i = seznam.findIndex((x) => x.id === z.id);
  if (i < 0) return [...seznam, z];
  const kopie = seznam.slice();
  // Reakce se u zprávy nevozí – zůstávají ty, co už máme.
  kopie[i] = { ...z, reakce: z.reakce.length > 0 ? z.reakce : seznam[i].reakce };
  return kopie;
}

export type UseChatVstup = {
  serviceId: string | null;
  userId: string | null;
  zapnuto: boolean;
  /** Je panel otevřený? Podle toho se načítají zprávy. */
  otevreno: boolean;
  /**
   * Je vidět vlákno aktivního kanálu? Podle toho se rozhoduje o upozornění a
   * označení přečteno. Panel může být otevřený na SMS nebo na seznamu
   * konverzací – zpráva od kolegy se tam dřív tiše označila za přečtenou.
   */
  vlaknoVidet: boolean;
};

export function useChat({ serviceId, userId, zapnuto, otevreno, vlaknoVidet }: UseChatVstup) {
  const aktivni = !!serviceId && !!userId && zapnuto;
  const { clenove, jmeno: jmenoClena } = useClenoveServisu(serviceId, aktivni);
  /* Majitel aplikace se v chatu ostatním neukazuje (není mezi lidmi ani
     v soukromých zprávách – to hlídá databáze). Když napíše do kanálu
     servisu nebo pobočky, zpráva je podepsaná „Podpora Jobi“: bez autora by
     konverzace nedávala smysl a „Systém“ by vypadal jako automat. */
  const jmeno = useCallback(
    (id: string | null | undefined): string | null => (skrytyRootOwner(id, userId) ? trD(JMENO_PODPORA) : jmenoClena(id)),
    [jmenoClena, userId]
  );
  const clenPodleId = useMemo(() => new Map(clenove.map((c) => [c.userId, c])), [clenove]);
  const clen = useCallback((id: string | null | undefined) => (id ? clenPodleId.get(id) ?? null : null), [clenPodleId]);

  const [kanaly, setKanaly] = useState<Kanal[]>([]);
  const [prehled, setPrehled] = useState<Record<string, PrehledKanalu>>({});
  const neprectene = useMemo(() => neprecteneZPrehledu(prehled), [prehled]);
  const [rezim, setRezimState] = useState<RezimUpozorneni>(() => nactiRezim());
  const [ztlumene, setZtlumene] = useState<string[]>(() => nactiZtlumene());
  /** Kolik nepřečtených měl kanál v okamžiku otevření – pro čáru „Nové zprávy“. */
  const [hranice, setHranice] = useState<{ kanal: string; pocet: number; id: string | null } | null>(null);
  const [aktivniKanal, setAktivniKanalState] = useState<string>(() => (serviceId ? nactiUlozenyKanal(serviceId) : KANAL_SERVIS));
  const [serverZpravy, setServerZpravy] = useState<ZpravaChatu[]>([]);
  const [fronta, setFronta] = useState<NeodeslanaZprava[]>([]);
  const [pripnuta, setPripnuta] = useState<ZpravaChatu | null>(null);
  const [nacitam, setNacitam] = useState(false);
  const [nacitamStarsi, setNacitamStarsi] = useState(false);
  const [maStarsi, setMaStarsi] = useState(false);
  const [chyba, setChyba] = useState<string | null>(null);

  // Realtime callbacky potřebují aktuální stav bez opakovaného přihlašování odběru.
  const aktivniKanalRef = useRef(aktivniKanal);
  const otevrenoRef = useRef(otevreno);
  const vlaknoVidetRef = useRef(vlaknoVidet);
  const kanalyRef = useRef(kanaly);
  const jmenoRef = useRef(jmeno);
  const serverZpravyRef = useRef(serverZpravy);
  const neprecteneRef = useRef(neprectene);
  const rezimRef = useRef(rezim);
  const ztlumeneRef = useRef(ztlumene);
  neprecteneRef.current = neprectene;
  rezimRef.current = rezim;
  ztlumeneRef.current = ztlumene;
  aktivniKanalRef.current = aktivniKanal;
  otevrenoRef.current = otevreno;
  vlaknoVidetRef.current = vlaknoVidet;
  kanalyRef.current = kanaly;
  jmenoRef.current = jmeno;
  serverZpravyRef.current = serverZpravy;

  /* Označí aktivní kanál za přečtený – lokálně hned, na serveru na pozadí. */
  const oznacAktivniPrecteno = useCallback(() => {
    if (!serviceId) return;
    const kanal = aktivniKanalRef.current;
    setPrehled((prev) => {
      const p = prev[kanal];
      if (!p || (p.neprectene === 0 && p.zminky === 0)) return prev;
      return { ...prev, [kanal]: { ...p, neprectene: 0, zminky: 0 } };
    });
    void oznacPrecteno(serviceId, kanal);
  }, [serviceId]);

  const nactiSouhrn = useCallback(async () => {
    if (!serviceId) return;
    try {
      setPrehled(await nactiPrehled(serviceId));
    } catch {
      /* bublina zůstane s posledním známým stavem */
    }
  }, [serviceId]);

  // Kanály a nepřečtené při startu; kanály znovu při každém otevření panelu (nový kolega).
  useEffect(() => {
    if (!aktivni || !serviceId) {
      setKanaly([]);
      setPrehled({});
      return;
    }
    let zivy = true;
    void nactiKanaly(serviceId)
      .then((nactene) => {
        if (!zivy) return;
        // Pojistka pro databázi bez migrace 20261009160000: soukromá zpráva
        // s majitelem aplikace se v seznamu lidí neukáže.
        const k = bezRootOwnera(nactene, (x) => (x.typ === "dm" ? x.id : null), userId);
        setKanaly(k);
        // Uložený kanál může být pobočka, ke které už nemám přístup.
        setAktivniKanalState((cur) => (k.some((x) => x.kanal === cur) ? cur : KANAL_SERVIS));
      })
      .catch((e: unknown) => {
        if (zivy) setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : tr("Kanály se nenačetly"));
      });
    void nactiSouhrn();
    return () => {
      zivy = false;
    };
  }, [aktivni, serviceId, userId, otevreno, nactiSouhrn]);

  // Změna servisu → kanál z paměti zařízení.
  useEffect(() => {
    if (serviceId) setAktivniKanalState(nactiUlozenyKanal(serviceId));
  }, [serviceId]);

  const setAktivniKanal = useCallback(
    (kanal: string) => {
      if (!jePlatnyKlic(kanal)) return;
      setAktivniKanalState(kanal);
      if (serviceId) ulozKanal(serviceId, kanal);
    },
    [serviceId]
  );

  // Zprávy aktivního kanálu.
  const nacteni = useRef(0);
  const nactiKanal = useCallback(async () => {
    if (!aktivni || !serviceId) {
      setServerZpravy([]);
      setPripnuta(null);
      return;
    }
    const id = ++nacteni.current;
    setNacitam(true);
    setChyba(null);
    try {
      const [{ zpravy, maStarsi: dalsi }, pin] = await Promise.all([nactiZpravy(serviceId, aktivniKanal), nactiPripnutou(serviceId, aktivniKanal)]);
      if (id !== nacteni.current) return;
      setServerZpravy(zpravy);
      setMaStarsi(dalsi);
      setPripnuta(pin);
      if (vlaknoVidetRef.current && oknoMaFokus()) oznacAktivniPrecteno();
    } catch (e) {
      if (id === nacteni.current) setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : tr("Zprávy se nenačetly"));
    } finally {
      if (id === nacteni.current) setNacitam(false);
    }
  }, [aktivni, serviceId, aktivniKanal, oznacAktivniPrecteno]);

  useEffect(() => {
    // Zavřený panel zprávy nepotřebuje – načtou se při otevření. Šetří to
    // dotazy u lidí, kteří chat nepoužívají.
    if (!otevreno) return;
    void nactiKanal();
  }, [nactiKanal, otevreno]);

  const nactiStarsi = useCallback(async () => {
    if (!serviceId || nacitamStarsi || serverZpravy.length === 0) return;
    setNacitamStarsi(true);
    try {
      const nejstarsi = serverZpravy[0].createdAt;
      const { zpravy, maStarsi: dalsi } = await nactiZpravy(serviceId, aktivniKanal, nejstarsi);
      setServerZpravy((prev) => {
        const ids = new Set(prev.map((z) => z.id));
        return [...zpravy.filter((z) => !ids.has(z.id)), ...prev];
      });
      setMaStarsi(dalsi);
    } catch (e) {
      setChyba(e instanceof Error ? srozumitelnaChyba(e.message) : tr("Starší zprávy se nenačetly"));
    } finally {
      setNacitamStarsi(false);
    }
  }, [serviceId, aktivniKanal, nacitamStarsi, serverZpravy]);

  // Fronta neodeslaných – její stav se kreslí jako „odesílá se“.
  useEffect(() => naFrontuChatu(setFronta), []);

  /* Po doručení z fronty se řádek rovnou vloží – realtime vlastní zprávu
     přinese taky, ale později, a mezitím by po zmizení z fronty chyběla. */
  const naOdeslano = useCallback(
    (z: ZpravaChatu) => {
      if (!userId) return;
      if (kanalZpravy(z, userId) !== aktivniKanalRef.current) return;
      setServerZpravy((prev) => slouc(prev, z));
    },
    [userId]
  );

  useEffect(() => {
    if (!aktivni) return;
    const znovu = () => void odesliFrontuChatu(naOdeslano);
    window.addEventListener("online", znovu);
    if (otevreno) znovu();
    return () => window.removeEventListener("online", znovu);
  }, [aktivni, otevreno, naOdeslano]);

  /*
   * Dotažení po výpadku: klient Supabase se po ztrátě spojení (uspání,
   * přechod Wi-Fi → data) k odběru přihlásí sám, ale zprávy, které mezitím
   * přišly, už nepošle. Přehled se načte znovu a aktivní kanál se doplní
   * o nejnovější stránku. Když mezera přesáhne stránku, vlákno se nahradí
   * nejnovějšími zprávami (starší jdou dočíst tlačítkem).
   */
  const dotahni = useCallback(async () => {
    if (!serviceId) return;
    void nactiSouhrn();
    if (!otevrenoRef.current) return;
    const kanal = aktivniKanalRef.current;
    try {
      const { zpravy: nove, maStarsi: dalsi } = await nactiZpravy(serviceId, kanal);
      if (kanal !== aktivniKanalRef.current) return;
      setServerZpravy((prev) => {
        const ids = new Set(prev.map((z) => z.id));
        const navazuje = prev.length === 0 || nove.length === 0 || nove.some((z) => ids.has(z.id)) || !dalsi;
        if (!navazuje) return nove;
        let out = prev;
        for (const z of nove) out = slouc(out, z);
        return out.slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
      });
      if (dalsi) setMaStarsi(true);
      if (vlaknoVidetRef.current && oknoMaFokus()) oznacAktivniPrecteno();
    } catch {
      /* zkusí se při dalším připojení */
    }
  }, [serviceId, nactiSouhrn, oznacAktivniPrecteno]);

  useEffect(() => {
    if (!aktivni) return;
    const naOnline = () => void dotahni();
    window.addEventListener("online", naOnline);
    return () => window.removeEventListener("online", naOnline);
  }, [aktivni, dotahni]);

  // Realtime.
  const souhrnCasovac = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!aktivni || !serviceId || !userId) return;
    const odhlas = sledujChat(
      serviceId,
      ({ udalost, zprava }) => {
        const kanal = kanalZpravy(zprava, userId);
        const jeCizi = zprava.senderId !== userId;
        const vAktivnim = kanal === aktivniKanalRef.current;

        if (udalost === "UPDATE") {
          // Úprava nebo smazání poslední zprávy kanálu – přepsat náhled v přehledu.
          setPrehled((prev) => (prev[kanal]?.posledni?.id === zprava.id ? prehledPoZprave(prev, kanal, zprava, { userId, prectena: true }) : prev));
          if (vAktivnim) {
            setServerZpravy((prev) => (prev.some((z) => z.id === zprava.id) ? slouc(prev, zprava) : prev));
            setPripnuta((prev) => {
              if (zprava.pinned && !zprava.deletedAt) return prev && prev.createdAt > zprava.createdAt ? prev : zprava;
              return prev?.id === zprava.id ? null : prev;
            });
          }
          return;
        }

        const ctu = vAktivnim && vlaknoVidetRef.current && oknoMaFokus();
        setPrehled((prev) => prehledPoZprave(prev, kanal, zprava, { userId, prectena: ctu }));
        if (vAktivnim) {
          setServerZpravy((prev) => slouc(prev, zprava));
          if (ctu && jeCizi) oznacAktivniPrecteno();
        }
        if (jeCizi && !ctu) {
          // Lokální počítadlo je odhad; server ví, co jsem četl jinde.
          if (souhrnCasovac.current) clearTimeout(souhrnCasovac.current);
          souhrnCasovac.current = setTimeout(() => void nactiSouhrn(), 2500);
        }
        if (
          maUpozornit({
            jeCizi,
            kanal,
            aktivniKanal: aktivniKanalRef.current,
            panelOtevren: vlaknoVidetRef.current,
            oknoMaFokus: oknoMaFokus(),
            rezim: rezimRef.current,
            ztlumeno: ztlumeneRef.current.includes(kanal),
            zminujeMe: zminujeMe(zprava, userId),
          })
        ) {
          zacinkej();
          const odesilatel = jmenoRef.current(zprava.senderId) ?? tr("Kolega");
          const nazevKanalu = kanalyRef.current.find((k) => k.kanal === kanal)?.nazev;
          const titulek = kanal === KANAL_SERVIS || kanal.startsWith("dm:") ? odesilatel : `${odesilatel} · ${nazevKanalu ?? tr("pobočka")}`;
          void upozorniNaZpravu({ titulek, text: nahledZpravy(zprava), kanal });
        }
      },
      ({ udalost, reakce }) => {
        if (!reakce) {
          // Smazání bez sloupců – načíst reakce viditelných zpráv znovu.
          const ids = serverZpravyRef.current.map((z) => z.id);
          if (ids.length === 0) return;
          void obnovReakce(ids).then((mapa) => setServerZpravy((prev) => prev.map((z) => ({ ...z, reakce: mapa.get(z.id) ?? [] }))));
          return;
        }
        setServerZpravy((prev) => {
          const i = prev.findIndex((z) => z.id === reakce.messageId);
          if (i < 0) return prev;
          const z = prev[i];
          const bez = z.reakce.filter((r) => !(r.userId === reakce.userId && r.emoji === reakce.emoji));
          const nove = udalost === "INSERT" ? [...bez, reakce] : bez;
          const kopie = prev.slice();
          kopie[i] = { ...z, reakce: nove };
          return kopie;
        });
      },
      (stav) => {
        if (stav === "znovu") void dotahni();
      }
    );
    return () => {
      odhlas();
      if (souhrnCasovac.current) clearTimeout(souhrnCasovac.current);
    };
  }, [aktivni, serviceId, userId, oznacAktivniPrecteno, nactiSouhrn, dotahni]);

  // Návrat do okna s otevřeným panelem = přečteno.
  useEffect(() => {
    if (!aktivni || !vlaknoVidet) return;
    const naFokus = () => {
      if (oknoMaFokus() && (neprectene[aktivniKanalRef.current] ?? 0) > 0) oznacAktivniPrecteno();
    };
    window.addEventListener("focus", naFokus);
    document.addEventListener("visibilitychange", naFokus);
    return () => {
      window.removeEventListener("focus", naFokus);
      document.removeEventListener("visibilitychange", naFokus);
    };
  }, [aktivni, vlaknoVidet, neprectene, oznacAktivniPrecteno]);

  /* Čára „Nové zprávy“: počet nepřečtených v okamžiku otevření kanálu.
     Musí se zapamatovat dřív, než ho další efekt vynuluje. */
  useEffect(() => {
    if (!aktivni || !vlaknoVidet) return;
    setHranice({ kanal: aktivniKanal, pocet: neprecteneRef.current[aktivniKanal] ?? 0, id: null });
  }, [aktivni, vlaknoVidet, aktivniKanal]);

  // Id zprávy, nad kterou čára je – jednou po načtení zpráv kanálu, ať se
  // s dalšími příchozími zprávami neposouvá.
  useEffect(() => {
    if (!userId || nacitam || !hranice || hranice.id || hranice.pocet <= 0 || serverZpravy.length === 0) return;
    if (kanalZpravy(serverZpravy[serverZpravy.length - 1], userId) !== hranice.kanal) return;
    const id = hraniceNeprectenych(serverZpravy, hranice.pocet, userId);
    if (id) setHranice({ ...hranice, id });
  }, [userId, nacitam, hranice, serverZpravy]);

  // Otevření panelu / přepnutí kanálu s nepřečtenými = přečteno.
  useEffect(() => {
    if (!aktivni || !vlaknoVidet) return;
    if ((neprectene[aktivniKanal] ?? 0) > 0 && oknoMaFokus()) oznacAktivniPrecteno();
  }, [aktivni, vlaknoVidet, aktivniKanal, neprectene, oznacAktivniPrecteno]);

  const odeslat = useCallback(
    (v: { text: string; mentions?: Zminka[]; attachments?: PrilohaChatu[] }) => {
      if (!serviceId || !userId) return;
      if (!v.text.trim() && !(v.attachments && v.attachments.length > 0)) return;
      posliZpravu({ serviceId, kanal: aktivniKanal, senderId: userId, text: v.text, mentions: v.mentions, attachments: v.attachments }, naOdeslano);
    },
    [serviceId, userId, aktivniKanal, naOdeslano]
  );

  const pripnout = useCallback(async (id: string, pinned: boolean) => {
    await pripni(id, pinned);
    setServerZpravy((prev) => prev.map((z) => (z.id === id ? { ...z, pinned } : z)));
    setPripnuta((prev) => {
      if (!pinned) return prev?.id === id ? null : prev;
      const z = serverZpravyRef.current.find((x) => x.id === id);
      return z ? { ...z, pinned: true } : prev;
    });
  }, []);

  const smazat = useCallback(async (id: string) => {
    await smaz(id);
    const ted = new Date().toISOString();
    setServerZpravy((prev) => prev.map((z) => (z.id === id ? { ...z, deletedAt: ted } : z)));
    setPripnuta((prev) => (prev?.id === id ? null : prev));
  }, []);

  const reagovat = useCallback(
    async (z: ZpravaChatu, emoji: string) => {
      if (!userId || z.stav) return;
      const { reakce, pridano } = prepniReakci(z.reakce, z.id, userId, emoji);
      setServerZpravy((prev) => prev.map((x) => (x.id === z.id ? { ...x, reakce } : x)));
      try {
        await reaguj(z.id, userId, emoji, pridano);
      } catch {
        // Vrátit zpět – server to odmítl.
        setServerZpravy((prev) => prev.map((x) => (x.id === z.id ? { ...x, reakce: z.reakce } : x)));
        throw new Error(tr("Reakce se neuložila"));
      }
    },
    [userId]
  );

  const upravit = useCallback(async (id: string, text: string, mentions: Zminka[]) => {
    const z = await upravZpravu(id, text, mentions);
    setServerZpravy((prev) => slouc(prev, z));
  }, []);

  const setRezim = useCallback((r: RezimUpozorneni) => {
    setRezimState(r);
    ulozRezim(r);
  }, []);

  const prepniZtlumeni = useCallback((kanal: string) => {
    setZtlumene((prev) => {
      const nove = prev.includes(kanal) ? prev.filter((k) => k !== kanal) : [...prev, kanal];
      ulozZtlumene(nove);
      return nove;
    });
  }, []);

  const hledat = useCallback((dotaz: string) => (serviceId ? hledej(serviceId, dotaz) : Promise.resolve([])), [serviceId]);

  /* Zprávy k vykreslení: serverové + čekající ve frontě (které server ještě nevrátil). */
  const zpravy = useMemo(() => {
    if (!serviceId) return serverZpravy;
    const ids = new Set(serverZpravy.map((z) => z.id));
    const cekajici = frontaJakoZpravy(fronta, serviceId, aktivniKanal).filter((z) => !ids.has(z.id));
    return cekajici.length === 0 ? serverZpravy : [...serverZpravy, ...cekajici];
  }, [serverZpravy, fronta, serviceId, aktivniKanal]);

  const celkemNeprectenych = useMemo(() => souhrnNeprectenych(neprectene), [neprectene]);

  return {
    kanaly,
    neprectene,
    prehled,
    celkemNeprectenych,
    hraniceId: hranice && hranice.kanal === aktivniKanal ? hranice.id : null,
    upravit,
    rezim,
    setRezim,
    ztlumene,
    prepniZtlumeni,
    aktivniKanal,
    setAktivniKanal,
    zpravy,
    pripnuta,
    nacitam,
    nacitamStarsi,
    maStarsi,
    chyba,
    nactiStarsi,
    obnov: nactiKanal,
    odeslat,
    pripnout,
    smazat,
    reagovat,
    hledat,
    clenove,
    clen,
    jmeno,
  };
}
