// Theme controller: reads the ui_prefs row (narrowed at the ui-prefs edge)
// and mirrors the resolved theme on <html> via the `dark` class so the token
// overrides in index.css apply. `system` follows the OS with a live
// matchMedia listener; the header toggle cycles light → dark → system.
import { prefs as prefQueries } from "@bookmark/schema/queries";
import { useEffect } from "react";

import { useEvolu, useQuery } from "../../evolu/store";
import { bookmarkBridge } from "../../lib/bridge";
import { prefsOf, writePrefs } from "../../lib/ui-prefs";

const MEDIA_QUERY = "(prefers-color-scheme: dark)";

export type ThemeSetting = "dark" | "light" | "system";

/** light → dark → system → light. */
const NEXT_THEME: Record<ThemeSetting, ThemeSetting> = {
  dark: "system",
  light: "dark",
  system: "light",
};

export const useTheme = (): {
  cycleTheme: () => void;
  theme: ThemeSetting;
} => {
  const evolu = useEvolu();
  const [prefsRow] = useQuery(prefQueries.current());
  const prefs = prefsOf(prefsRow);
  const { theme } = prefs;

  useEffect(() => {
    const media = window.matchMedia(MEDIA_QUERY);
    const apply = (): void => {
      const dark =
        theme === "dark" || (theme === "system" && media.matches === true);
      const root = document.documentElement;
      root.classList.toggle("dark", dark);
      root.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    // Native vibrancy materials follow the OS appearance; forward the app
    // theme so the main process pins nativeTheme to match (lifecycle.ts).
    void bookmarkBridge().setThemeSource(theme);
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
    };
  }, [theme]);

  return {
    cycleTheme: () => {
      writePrefs(evolu, prefs, { theme: NEXT_THEME[theme] });
    },
    theme,
  };
};
