import { useEffect, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { ohlasChybovyToast } from "../lib/zobrazeneChyby";
import { playSaved, playDeleted, areSoundsEnabled } from "../lib/sounds";
import { resetTauriFetchState } from "../lib/supabaseClient";
import { useNovyVzhled } from "../theme/useNovyVzhled";
import { HlaskyNove, dobaHlasky, rozdelHlasky, useEscZavreHlasku, NEJVYS_HLASEK } from "./HlaskyNove";
import { zapisHlasku } from "../lib/historieHlasek";
import { srozumitelnaChyba } from "../lib/srozumitelnaChyba";
import { tr, trD } from "../i18n/preklad";

type Toast = {
  id: string;
  message: string;
  type?: "success" | "error" | "info";
  isClosing?: boolean;
  persistent?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  /** Druhá, tišší akce (např. „Později“) – u trvalých toastů zároveň jediný způsob, jak je zavřít. */
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  /** Druhý řádek (např. náhled SMS) */
  subtitle?: string;
  /** Zavření křížkem u trvalého toastu (např. „novinky už nechci vidět“). */
  onDismiss?: () => void;
  /** Klik na toast (místo jen zavření) – např. otevřít SMS chat */
  onNavigate?: () => void;
  createdAt: number;
  duration: number;
};

let toastId = 0;
const toasts: Toast[] = [];
const listeners: Set<() => void> = new Set();

function notify() {
  listeners.forEach((fn) => fn());
}

function playToastSound(type: "success" | "error" | "info") {
  if (!areSoundsEnabled()) return;
  if (type === "success") playSaved();
  if (type === "error") playDeleted();
}

// bez-prekladu: podle textu se pozná hláška vyhozená z kódu, na obrazovku jde přeložená
const NETWORK_MODULE_ERR = "Nelze načíst síťový modul";

export function showToast(puvodni: string, type: "success" | "error" | "info" = "success") {
  if (type === "error") ohlasChybovyToast(puvodni);
  // Hlášky ze serveru a z nepřevedených částí se přeloží podle znění, když je ve slovníku.
  const message = trD(type === "error" ? srozumitelnaChyba(puvodni) : puvodni);
  playToastSound(type);

  if (type === "error" && puvodni.includes(NETWORK_MODULE_ERR)) {
    showPersistentToast(message, "error", {
      actionLabel: tr("Zkusit znovu"),
      onAction: () => resetTauriFetchState(),
    });
    return;
  }

  /*
   * Stejná hláška se nehromadí. Kdo klikne na Uložit třikrát, dostal dřív tři
   * identické červené obdélníky pod sebou a přestal je číst; obnoví se místo
   * toho odpočet té stávající, ať je vidět, že se něco stalo znovu.
   */
  const stejna = toasts.find((t) => t.message === message && t.type === type);
  if (stejna) {
    stejna.createdAt = Date.now();
    notify();
    return;
  }

  const id = `toast-${++toastId}`;
  // Chyba potřebuje víc času na přečtení než „Uloženo“ – a kdo ji chce
  // vidět déle, najede myší (odpočet se zastaví).
  const duration = type === "error" ? 7000 : type === "info" ? 4500 : 3000;
  toasts.push({ id, message, type, createdAt: Date.now(), duration });
  // Chyba zůstává k nalezení v centru oznámení (nový vzhled), i když hláška zmizí.
  if (type === "error") zapisHlasku({ id, zprava: message, druh: "error", kdy: Date.now() });
  notify();
}

/** Příchozí SMS: náhled + klik otevře chat */
export function showIncomingSmsToast(title: string, bodyPreview: string, onOpenChat: () => void) {
  if (areSoundsEnabled()) playSaved();
  const id = `toast-${++toastId}`;
  toasts.push({
    id,
    message: title,
    subtitle: bodyPreview,
    type: "info",
    onNavigate: onOpenChat,
    createdAt: Date.now(),
    duration: 10000,
  });
  notify();
}

export function showPersistentToast(
  puvodni: string,
  type: "success" | "error" | "info",
  options: {
    actionLabel: string;
    onAction: () => void;
    secondaryLabel?: string;
    onSecondaryAction?: () => void;
    subtitle?: string;
    silent?: boolean;
    /** Volá se při zavření křížkem (ne při akci). Křížek má každý trvalý toast. */
    onDismiss?: () => void;
  }
): string {
  if (type === "error") ohlasChybovyToast(puvodni);
  // Hlášky ze serveru a z nepřevedených částí se přeloží podle znění, když je ve slovníku.
  const message = trD(type === "error" ? srozumitelnaChyba(puvodni) : puvodni);
  if (!options.silent) playToastSound(type);
  const id = `toast-${++toastId}`;
  toasts.push({
    id,
    message,
    subtitle: options.subtitle,
    type,
    persistent: true,
    actionLabel: options.actionLabel,
    onAction: options.onAction,
    secondaryLabel: options.secondaryLabel,
    onSecondaryAction: options.onSecondaryAction,
    onDismiss: options.onDismiss,
    createdAt: Date.now(),
    duration: 0,
  });
  zapisHlasku({ id, zprava: message, pod: options.subtitle, druh: type, kdy: Date.now() });
  notify();
  return id;
}

/** Schová hlášku podle textu – když už neplatí („Máte neuložené změny“ po jejich zrušení). */
export function skryjHlasku(puvodni: string) {
  const message = trD(puvodni);
  for (const t of toasts.filter((x) => x.message === message)) removeToast(t.id);
}

export function removeToast(id: string) {
  const idx = toasts.findIndex((t) => t.id === id);
  if (idx >= 0) {
    toasts.splice(idx, 1);
    notify();
  }
}


export function ToastContainer() {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    const listener = () => forceUpdate((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const novyVzhled = useNovyVzhled();
  if (toasts.length === 0) return null;
  /* Podoba a místo hlášek se liší podle vzhledu; fronta i pravidla jsou společné. */
  if (novyVzhled) return <HlaskyNove hlasky={[...toasts]} onZavrit={removeToast} />;
  return <HlaskyPuvodni hlasky={[...toasts]} />;
}

/**
 * Hlášky v původním vzhledu: vpravo nahoře, barevné jako vždy. Pravidla má
 * stejná jako nový vzhled – nejvýš tři najednou (chyby mají přednost, zbytek
 * pod „+ N další“), chyba sama nezmizí a nejnovější hlášku zavře Esc.
 */
function HlaskyPuvodni({ hlasky }: { hlasky: Toast[] }) {
  const [rozbaleno, setRozbaleno] = useState(false);
  const { videt, ceka } = rozdelHlasky(hlasky, rozbaleno);
  useEffect(() => { if (hlasky.length <= NEJVYS_HLASEK) setRozbaleno(false); }, [hlasky.length]);
  useEscZavreHlasku(videt[videt.length - 1], (h) => { h.onDismiss?.(); removeToast(h.id); });

  return createPortal(
    <div
      data-hlasky=""
      style={{
        position: "fixed",
        // Otevřený detail nebo příjem hlášky posune pod svou hlavičku (useHlaskyPodHlavickou).
        top: "var(--hlasky-shora, 20px)",
        right: 20,
        zIndex: 10000,
        display: "flex",
        flexDirection: "column",
        gap: 12,
        pointerEvents: "none",
      }}
    >
      {videt.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
      {ceka > 0 && (
        <button
          type="button"
          data-hlasky-dalsi=""
          onClick={() => setRozbaleno(true)}
          style={{
            alignSelf: "flex-end",
            pointerEvents: "auto",
            padding: "6px 12px",
            borderRadius: 999,
            border: "1px solid var(--border)",
            background: "var(--panel)",
            color: "var(--text)",
            boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {tr("+ {ceka} další · zobrazit", { ceka })}
        </button>
      )}
    </div>,
    document.body
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const isClosing = toast.isClosing ?? false;
  const isSuccess = toast.type === "success";
  const isError = toast.type === "error";
  const isPersistent = toast.persistent === true;
  /* Chyba sama nezmizí – zavře ji klik, křížek nebo Esc. Stejné pravidlo jako v novém vzhledu. */
  const nezmizi = dobaHlasky(toast) === 0;
  // Pozadí toastu. Text je bílý, takže se používají TMAVŠÍ varianty stavových
  // barev – syté odstíny mají pod bílým textem kontrast jen 2,5:1 (zelená)
  // a 3,8:1 (červená), tedy pod hranicí čitelnosti. Tmavší dávají 5,0:1 a 6,5:1.
  // Používají se -strong (ne -text): -text se přizpůsobuje pozadí motivu
  // a v tmavém režimu je světlý, což by pod bílým písmem propadlo.
  const bg = isSuccess
    ? "var(--success-strong)"
    : isError
      ? "var(--danger-strong)"
      : "var(--accent)";

  const [hovered, setHovered] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remainingRef = useRef(toast.duration);
  // Nastaví se v scheduleRemoval; Date.now() nesmí být volané během renderu.
  const lastTickRef = useRef(0);

  const scheduleRemoval = useCallback(() => {
    if (nezmizi || remainingRef.current <= 0) return;
    lastTickRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      removeToast(toast.id);
    }, remainingRef.current);
  }, [toast.id, nezmizi]);

  useEffect(() => {
    if (nezmizi) return;
    remainingRef.current = toast.duration;
    scheduleRemoval();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [toast.id, toast.duration, nezmizi, scheduleRemoval]);

  useEffect(() => {
    if (nezmizi) return;
    if (hovered) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const elapsed = Date.now() - lastTickRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    } else {
      if (remainingRef.current > 0) {
        scheduleRemoval();
      } else {
        removeToast(toast.id);
      }
    }
  }, [hovered, nezmizi, toast.id, scheduleRemoval]);

  const handleAnimationEnd = (e: React.AnimationEvent) => {
    if (e.animationName === "toastSlideOut" && isClosing) {
      removeToast(toast.id);
    }
  };

  const dismiss = () => {
    if (isClosing) return;
    removeToast(toast.id);
  };

  const handleToastClick = () => {
    if (toast.onNavigate) {
      toast.onNavigate();
      removeToast(toast.id);
      return;
    }
    dismiss();
  };

  const handleAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    toast.onAction?.();
    removeToast(toast.id);
  };

  return (
    <div
      role={isPersistent ? "alert" : "button"}
      tabIndex={0}
      onAnimationEnd={handleAnimationEnd}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={isPersistent ? undefined : handleToastClick}
      onKeyDown={isPersistent ? undefined : (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleToastClick(); } }}
      style={{
        background: bg,
        color: isSuccess || isError ? "white" : "var(--accent-fg)",
        padding: "14px 18px",
        borderRadius: 12,
        boxShadow: "0 8px 24px rgba(0,0,0,0.2)",
        display: "flex",
        alignItems: "center",
        gap: 12,
        /* Pevných 280–400 px se na 320px displeji (iPhone SE) nevejde ani
           bez odsazení hlášky od okrajů. Na širokém displeji zůstává beze
           změny, min() se projeví až když je okno užší. */
        minWidth: "min(280px, 100%)",
        maxWidth: "min(400px, calc(100vw - 40px))",
        pointerEvents: "auto",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
        fontSize: 14,
        fontWeight: 500,
        animation: isClosing || toast.isClosing ? "toastSlideOut 0.3s ease-in forwards" : "toastSlideIn 0.3s ease-out",
        cursor: isPersistent ? "default" : "pointer",
        userSelect: "text",
        WebkitUserSelect: "text",
      }}
      title={isPersistent ? undefined : toast.onNavigate ? tr("Kliknutím otevřít chat") : tr("Kliknutím zavřete")}
    >
      {isSuccess && (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      )}
      {isError && (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      )}
      {!isSuccess && !isError && (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="16" x2="12" y2="12" />
          <line x1="12" y1="8" x2="12.01" y2="8" />
        </svg>
      )}
      <span style={{ flex: 1, userSelect: "text" }}>
        {toast.subtitle ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, textAlign: "left" }}>
            <div style={{ fontWeight: 700 }}>{toast.message}</div>
            <div style={{ fontSize: 13, opacity: 0.92, lineHeight: 1.35, wordBreak: "break-word" }}>{toast.subtitle}</div>
          </div>
        ) : (
          toast.message
        )}
      </span>
      {isPersistent && toast.secondaryLabel && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toast.onSecondaryAction?.();
            removeToast(toast.id);
          }}
          style={{
            flexShrink: 0,
            padding: "6px 10px",
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.35)",
            background: "transparent",
            color: "inherit",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
            opacity: 0.9,
          }}
        >
          {toast.secondaryLabel}
        </button>
      )}
      {isPersistent && toast.actionLabel && (
        <button
          type="button"
          onClick={handleAction}
          style={{
            flexShrink: 0,
            padding: "6px 12px",
            borderRadius: 8,
            border: "none",
            background: "rgba(255,255,255,0.25)",
            color: "inherit",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {toast.actionLabel}
        </button>
      )}
      {/* Trvalý toast se dřív dal zavřít jen akcí (nebo „Později“, když ho
          měl) – novinky tak visely, dokud uživatel nešel do průvodce.
          Křížek má i chyba: sama nezmizí, tak musí být vidět, čím ji zavřít. */}
      {(isPersistent || isError) && (
        <button
          type="button"
          aria-label={tr("Zavřít")}
          title={tr("Zavřít (Esc)")}
          onClick={(e) => {
            e.stopPropagation();
            toast.onDismiss?.();
            removeToast(toast.id);
          }}
          style={{
            flexShrink: 0,
            width: 28,
            height: 28,
            marginRight: -6,
            display: "grid",
            placeItems: "center",
            borderRadius: 8,
            border: "none",
            background: "transparent",
            color: "inherit",
            fontSize: 18,
            lineHeight: 1,
            cursor: "pointer",
            opacity: 0.8,
          }}
        >
          ×
        </button>
      )}
    </div>
  );
}
