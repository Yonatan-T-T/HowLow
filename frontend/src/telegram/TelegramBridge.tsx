import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTheme } from "../context/ThemeContext";
import { getTelegramWebApp } from "./telegram";

// Same colours as the site's page background (Tailwind slate-950 / slate-50).
const PAGE_COLORS = { dark: "#020617", light: "#f8fafc" } as const;

/**
 * Makes the site behave like an app inside Telegram: full height, Telegram's light/dark mode,
 * matching header colour, Telegram's back button, and `startapp=auction_<id>` links.
 * Renders nothing and does nothing on the normal website.
 */
export function TelegramBridge() {
  const webApp = getTelegramWebApp();
  const navigate = useNavigate();
  const location = useLocation();
  const { theme, setTheme } = useTheme();

  // Latest functions for Telegram's event handlers, without re-running the effects below.
  const setThemeRef = useRef(setTheme);
  const navigateRef = useRef(navigate);
  useLayoutEffect(() => {
    setThemeRef.current = setTheme;
    navigateRef.current = navigate;
  });

  // Start-up: tell Telegram we're ready, use the full height, follow Telegram's colour scheme.
  useEffect(() => {
    if (!webApp) return;

    document.documentElement.classList.add("tg-app");
    webApp.ready();
    webApp.expand();
    // Stop a downward scroll from closing the app (Bot API 7.7+).
    if (webApp.isVersionAtLeast("7.7")) webApp.disableVerticalSwipes?.();

    const followTelegramTheme = () =>
      setThemeRef.current(webApp.colorScheme === "light" ? "light" : "dark");
    followTelegramTheme();
    webApp.onEvent("themeChanged", followTelegramTheme);

    // t.me/<bot>/<app>?startapp=auction_12 opens that auction.
    const match = /^auction_(\d+)$/.exec(webApp.initDataUnsafe?.start_param ?? "");
    if (match) navigateRef.current(`/auction/${match[1]}`, { replace: true });

    return () => webApp.offEvent("themeChanged", followTelegramTheme);
  }, [webApp]);

  // Telegram's header and background match the site's theme.
  useEffect(() => {
    if (!webApp) return;
    const color = PAGE_COLORS[theme];
    if (webApp.isVersionAtLeast("6.9")) webApp.setHeaderColor(color);
    if (webApp.isVersionAtLeast("6.1")) webApp.setBackgroundColor(color);
    if (webApp.isVersionAtLeast("7.10")) webApp.setBottomBarColor?.(color);
  }, [webApp, theme]);

  // Telegram's back button replaces the browser's on every page but the catalog.
  useEffect(() => {
    if (!webApp || !webApp.isVersionAtLeast("6.1")) return;

    if (location.pathname === "/") {
      webApp.BackButton.hide();
      return;
    }

    const goBack = () => {
      const historyIndex = (window.history.state as { idx?: number } | null)?.idx ?? 0;
      if (historyIndex > 0) navigateRef.current(-1);
      else navigateRef.current("/", { replace: true });
    };

    webApp.BackButton.show();
    webApp.BackButton.onClick(goBack);
    return () => {
      webApp.BackButton.offClick(goBack);
    };
  }, [webApp, location.pathname]);

  return null;
}
