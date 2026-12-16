import { createContext } from "react";

export const WebAppearanceContext = createContext({ theme: "light", changeTheme: () => {} });
