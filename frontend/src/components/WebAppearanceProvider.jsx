import { useState } from "react";
import { WebAppearanceContext } from "../lib/webAppearance";

const THEME_KEY = "acb_web_theme";

function readTheme() {
  try {
    if (localStorage.getItem(THEME_KEY) === "night-library") return "night-library";
  } catch {
    // Use the default theme when browser storage is unavailable.
  }
  return "light";
}

export default function WebAppearanceProvider({ children }) {
  const [theme, setTheme] = useState(readTheme);

  function changeTheme(nextTheme) {
    setTheme(nextTheme);
    try {
      localStorage.setItem(THEME_KEY, nextTheme);
    } catch { /* The theme still applies for this visit. */ }
  }

  return <WebAppearanceContext.Provider value={{ theme, changeTheme }}>
    {children}
  </WebAppearanceContext.Provider>;
}
