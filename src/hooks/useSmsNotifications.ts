import type { MutableRefObject } from "react";

/**
 * Dříve realtime → OS notifikace (Tauri invoke). Vypnuto – v aplikaci zůstávají jen badge a SMS UI.
 */
export function useSmsNotifications(
  _activeServiceId: string | null,
  _smsPanelTicketIdRef: MutableRefObject<string | null> | null,
  _onNotificationTicketClick: (ticketId: string) => void
) {
  /* no-op */
}
