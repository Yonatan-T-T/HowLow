/**
 * Telegram Mini App support.
 *
 * Normal website visitors never download Telegram's script: index.html only loads it when the page
 * was launched from Telegram (Telegram puts `tgWebAppData` in the URL hash).
 * See https://core.telegram.org/bots/webapps
 */

export interface TelegramBackButton {
  show(): TelegramBackButton;
  hide(): TelegramBackButton;
  onClick(callback: () => void): TelegramBackButton;
  offClick(callback: () => void): TelegramBackButton;
}

export interface TelegramWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string };
  version: string;
  platform: string;
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor?(color: string): void;
  disableVerticalSwipes?(): void;
  openLink(url: string): void;
  onEvent(event: string, callback: () => void): void;
  offEvent(event: string, callback: () => void): void;
  BackButton: TelegramBackButton;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

/** Telegram's Mini App object when the site runs inside Telegram, otherwise null. */
export function getTelegramWebApp(): TelegramWebApp | null {
  const webApp = window.Telegram?.WebApp;
  // Telegram's script also loads outside Telegram (stale session flag); there initData is empty.
  return webApp && webApp.initData ? webApp : null;
}

/** Telegram's signed launch data, which the API checks with the bot token. */
export function getTelegramInitData(): string | null {
  return getTelegramWebApp()?.initData || null;
}

/**
 * Opens a page outside the Mini App (for example Chapa checkout) in the phone's browser.
 * Returns false outside Telegram, so the caller keeps its normal behaviour.
 */
export function openExternalLink(url: string): boolean {
  const webApp = getTelegramWebApp();
  if (!webApp || !webApp.isVersionAtLeast("6.1")) return false;
  webApp.openLink(url);
  return true;
}
