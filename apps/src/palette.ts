// Vine Context's own look, shared by the browser app and vine's views: the page colours vine-context.org uses
// (a near-white page with white surfaces, and greens for what is set apart) and its corners.
// Inside an agent's chat the views still take the page colours the host gives them (theme.tsx).

export const COLOURS = {
  light: {
    primary: "#1f7a46",
    primaryGradientStart: "#2f9a5c",
    backgroundDefault: "#f5f9f5",
    backgroundSurface: "#ffffff",
    backgroundSubtle: "#e9f2eb",
    textPrimary: "#10231a",
    textSecondary: "#3b5146",
    textMuted: "#586d62",
    borderDefault: "#d2e1d6",
    borderStrong: "#a3bdad",
  },
  dark: {
    primary: "#7fd39d",
    primaryGradientStart: "#5fbf86",
    backgroundDefault: "#0a120e",
    backgroundSurface: "#101b15",
    backgroundSubtle: "#17261d",
    textPrimary: "#e9f4ed",
    textSecondary: "#b5c9bc",
    textMuted: "#8fa698",
    borderDefault: "#22362a",
    borderStrong: "#3a5544",
  },
};

/** Corners, the same as vine-context.org's: 16px on a card or a dialog, 8px on a button or a field, 4px on a row or a tag. */
export const CORNERS = { borderRadiusPx: 8, controlRadiusPx: 8, pillControls: false };
