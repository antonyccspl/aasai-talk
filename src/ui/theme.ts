import { Platform, type TextStyle, type ViewStyle } from "react-native";

/**
 * Aasai Talk design tokens.
 *
 * Every screen should take colours, type, spacing, radii and elevation from
 * here instead of hard-coding values, so the app looks consistent and can be
 * restyled in one place. Existing colour names are kept for compatibility.
 */
export const colors = {
  // Palette taken from the Aasai Talk logo: hot pink and violet-blue people
  // on a deep indigo background.
  /** App background behind content (soft lavender white). */
  background: "#f7f5ff",
  /** Raised surfaces: cards, sheets, inputs. */
  low: "#ffffff",
  /** Subtle filled surfaces: inputs, pressed rows. */
  surface: "#f2eefe",
  /** Tinted fills: selected chips, avatars, icon tiles. */
  high: "#ede7ff",
  highest: "#ddd4fb",
  /** Brand / primary action colour (logo pink, deep enough for text). */
  mint: "#d42a8c",
  /** Second brand colour (logo violet) for gradient ends and accents. */
  brandDeep: "#6a4cf2",
  /** Text and icons placed on the brand colour. */
  ink: "#ffffff",
  text: "#1b1440",
  secondary: "#5d5782",
  muted: "#8a85a8",
  line: "#e6e1f5",
  /** Hairline separators inside grouped lists. */
  divider: "#efebfa",
  glow: "#fbfaff",
  success: "#139e73",
  error: "#d23652",
  danger: "#d0304f",
  warning: "#b7771c",
  /** Neutral grey for offline / inactive states (not an error). */
  offline: "#9a96b0",
  deep: "#160e36",
  successSurface: "#eaf8f2",
  errorSurface: "#fff0f3",
  champagne: "#ffd88f",
  /** Coin icon colour. */
  coin: "#f2b632",
  plum: "#3a2472",
  lilac: "#e8e0ff",
  /** Dark immersive surfaces (calls, photo overlays): the logo's indigo. */
  night: "#0f0a26",
  scrim: "rgba(18,10,50,0.55)",
  overlayText: "#f1eeff",
  focus: "rgba(212,42,140,0.32)",
};

export const fonts = {
  regular: "Figtree_400Regular",
  medium: "Figtree_600SemiBold",
  bold: "Figtree_700Bold",
  heavy: "Figtree_800ExtraBold",
  mono: "Figtree_600SemiBold",
};

/** Eight text styles replace the ~45 ad-hoc font sizes used before. */
export const type = {
  display: { fontSize: 30, lineHeight: 36, fontFamily: fonts.heavy },
  title: { fontSize: 22, lineHeight: 28, fontFamily: fonts.bold },
  headline: { fontSize: 18, lineHeight: 24, fontFamily: fonts.bold },
  body: { fontSize: 15, lineHeight: 22, fontFamily: fonts.regular },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontFamily: fonts.medium },
  callout: { fontSize: 13, lineHeight: 19, fontFamily: fonts.regular },
  label: { fontSize: 12, lineHeight: 16, fontFamily: fonts.medium },
  caption: { fontSize: 11, lineHeight: 14, fontFamily: fonts.regular },
} satisfies Record<string, TextStyle>;
export type TypeStyle = keyof typeof type;

/** 4-point spacing scale. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Corner radii. */
export const radius = { sm: 10, md: 14, lg: 20, pill: 999 } as const;

/** Layout breakpoints (dp / CSS px). */
export const breakpoints = { tablet: 768, desktop: 1100 } as const;

/** Minimum touch target size. */
export const touch = 44;

const shadow = (
  y: number,
  blur: number,
  opacity: number,
  elevation: number,
  tint = "40,24,90",
): ViewStyle =>
  Platform.OS === "web"
    ? ({ boxShadow: `0 ${y}px ${blur}px rgba(${tint},${opacity})` } as ViewStyle)
    : {
        shadowColor: `rgb(${tint})`,
        shadowOpacity: opacity,
        shadowRadius: blur / 2,
        shadowOffset: { width: 0, height: y },
        elevation,
      };

/** Three elevation levels; most surfaces should use none (a border instead). */
export const elevation = {
  sm: shadow(2, 8, 0.06, 1),
  md: shadow(8, 24, 0.09, 4),
  lg: shadow(16, 40, 0.16, 12),
  /** Soft pink glow under primary (gradient) buttons. */
  brand: shadow(6, 18, 0.28, 4, "212,42,140"),
};

/**
 * Solid brand background, the base under a brand gradient. Draw the gradient
 * itself with <GradientFill spec={gradients.brand} /> from ./gradient: CSS
 * gradients in styles crash some Android phones.
 */
export const brandGradient = (dark = false): ViewStyle => ({
  backgroundColor: dark ? "#1f1250" : "#a03cc4",
});

/** Semantic feedback colors, independent of the brand/action palette. */
export const feedback = {
  info: { background: "#F3F0FF", border: "#DDD4FB", accent: "#6A4CF2", text: "#463D7A", iconBackground: "#E6DFFF", icon: "info", label: "Good to know" },
  success: { background: "#ECF9F3", border: "#C7EBDA", accent: "#139E73", text: "#2F5E4B", iconBackground: "#D3F1E3", icon: "check-circle", label: "Success" },
  warning: { background: "#FFF8EB", border: "#F3E0B5", accent: "#C27C12", text: "#6B5125", iconBackground: "#FCEBC9", icon: "alert-triangle", label: "Heads up" },
  error: { background: "#FFF1F4", border: "#F7CFD9", accent: "#D23652", text: "#7A3346", iconBackground: "#FCDDE5", icon: "alert-circle", label: "Something went wrong" },
} as const;
export type FeedbackTone = keyof typeof feedback;
