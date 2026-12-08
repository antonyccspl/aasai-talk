import { Platform, type TextStyle, type ViewStyle } from "react-native";

/**
 * Aasai Talk design tokens.
 *
 * Every screen should take colours, type, spacing, radii and elevation from
 * here instead of hard-coding values, so the app looks consistent and can be
 * restyled in one place. Existing colour names are kept for compatibility.
 */
export const colors = {
  /** App background behind content. */
  background: "#fff9f6",
  /** Raised surfaces: cards, sheets, inputs. */
  low: "#ffffff",
  /** Subtle filled surfaces: inputs, pressed rows. */
  surface: "#fff1ee",
  /** Tinted fills: selected chips, avatars, icon tiles. */
  high: "#fae6ea",
  highest: "#edd5dd",
  /** Brand / primary action colour (deep coral). */
  mint: "#b02f46",
  /** Darker brand shade for gradient ends and pressed states. */
  brandDeep: "#7c3042",
  /** Text and icons placed on the brand colour. */
  ink: "#ffffff",
  text: "#291d27",
  secondary: "#6e5962",
  muted: "#8a7880",
  line: "#f0dfe2",
  /** Hairline separators inside grouped lists. */
  divider: "#f3e6e8",
  glow: "#fffcfa",
  success: "#1a9d73",
  error: "#b63f58",
  danger: "#a9344f",
  warning: "#a96b22",
  /** Neutral grey for offline / inactive states (not an error). */
  offline: "#9a8f94",
  deep: "#281a21",
  successSurface: "#edf8f2",
  errorSurface: "#fff0f1",
  champagne: "#e9c985",
  /** Coin icon colour. */
  coin: "#e7b84f",
  plum: "#4d263d",
  lilac: "#ecd8e6",
  /** Dark immersive surfaces (calls, photo overlays). */
  night: "#0b1114",
  scrim: "rgba(20,10,16,0.55)",
  overlayText: "#f6eef2",
  focus: "rgba(176,47,70,0.35)",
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
  tint = "40,20,30",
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
  sm: shadow(1, 4, 0.06, 1),
  md: shadow(6, 18, 0.08, 4),
  lg: shadow(14, 36, 0.14, 12),
};

/** Brand gradient as a style (React Native CSS gradients; web + native). */
/** A CSS linear-gradient background that works on web and native. */
export const cssGradient = (value: string): ViewStyle =>
  (Platform.OS === "web"
    ? { backgroundImage: value }
    : { experimental_backgroundImage: value }) as ViewStyle;

export const brandGradient = (dark = false): ViewStyle =>
  cssGradient(
    dark
      ? "linear-gradient(90deg, #281221 0%, #52233b 100%)"
      : "linear-gradient(90deg, #7c3042 0%, #b02f46 100%)",
  );

/** Semantic feedback colors, independent of the brand/action palette. */
export const feedback = {
  info: { background: "#F0F5FF", border: "#D7E3F8", accent: "#315DA8", text: "#334B70", iconBackground: "#E0EAFC", icon: "info", label: "Information" },
  success: { background: "#EFF8F3", border: "#CCE7D7", accent: "#23734D", text: "#365E49", iconBackground: "#D9EFE2", icon: "check-circle", label: "Success" },
  warning: { background: "#FFFAEE", border: "#EDDFB8", accent: "#8C6019", text: "#6B542D", iconBackground: "#F8EDCF", icon: "alert-triangle", label: "Please note" },
  error: { background: "#FFF2F3", border: "#F0D1D6", accent: "#A33149", text: "#793C49", iconBackground: "#F9DFE5", icon: "alert-circle", label: "Something went wrong" },
} as const;
export type FeedbackTone = keyof typeof feedback;
