// The app's theme: @squonkstack/ui with the Vine Context brand, in the
// system's colour mode, and the page colours vine-context.org uses, so the
// two read as one place: a near-white page with white surfaces, and greens
// for what is set apart, in place of the component library's own warm cream.
// vine's views have a theme of their own (apps/src/theme.tsx) that takes its
// page colours from an agent's chat; this page has no such host.
// index.html names the two page colours too, for the moment before this loads.
import "@squonkstack/ui/styles.css";
import "../../src/base.css";
import "../../src/fonts.css";
import { SquonkThemeProvider } from "@squonkstack/ui/theme-provider";
import type { ReactNode } from "react";
import { COLOURS, CORNERS } from "../../src/palette.js";
import { useMedia } from "./Shell.js";

export function AppTheme({ children }: { children: ReactNode }) {
  const dark = useMedia("(prefers-color-scheme: dark)");
  return (
    <SquonkThemeProvider mode={dark ? "dark" : "light"} withGlobalStyles primitives={{ colors: COLOURS.light, darkColors: COLOURS.dark, deriveFromPrimary: true, neutralTint: 0.15, indicatorStyle: "underline", ...CORNERS }}>
      {children}
    </SquonkThemeProvider>
  );
}
