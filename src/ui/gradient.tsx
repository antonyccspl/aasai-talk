import { LinearGradient } from "expo-linear-gradient";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

/**
 * A gradient described once and drawn safely on every platform.
 *
 * Android must not use React Native's experimental CSS gradients
 * (`experimental_backgroundImage`): on some phones the system rejects the
 * gradient while a view is being measured and the whole app crashes
 * (IllegalArgumentException in LinearGradient.nativeCreate). Phones draw with
 * expo-linear-gradient instead; the web keeps the CSS gradient.
 */
export type GradientSpec = {
  colors: readonly [string, string, ...string[]];
  /** Stop positions from 0 to 1, one per color. */
  locations?: readonly [number, number, ...number[]];
  /** Where the last color ends up: below, above or to the right. */
  direction: "down" | "up" | "right";
};

const ends = {
  down: { start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, css: "180deg" },
  up: { start: { x: 0, y: 1 }, end: { x: 0, y: 0 }, css: "0deg" },
  right: { start: { x: 0, y: 0.5 }, end: { x: 1, y: 0.5 }, css: "90deg" },
} as const;

function cssValue(spec: GradientSpec) {
  const stops = spec.colors.map((color, index) => {
    const at = spec.locations?.[index];
    return at === undefined ? color : `${color} ${Math.round(at * 100)}%`;
  });
  return `linear-gradient(${ends[spec.direction].css}, ${stops.join(", ")})`;
}

/** Fills its parent with a gradient. Never takes touches. */
export function GradientFill({
  spec,
  style,
}: {
  spec: GradientSpec;
  style?: StyleProp<ViewStyle>;
}) {
  if (Platform.OS === "web")
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundImage: cssValue(spec) } as ViewStyle, style]}
      />
    );
  return (
    <LinearGradient
      pointerEvents="none"
      colors={spec.colors}
      locations={spec.locations}
      start={ends[spec.direction].start}
      end={ends[spec.direction].end}
      style={[StyleSheet.absoluteFill, style]}
    />
  );
}

export const gradients = {
  brand: {
    colors: ["#ec2f98", "#6a4cf2"],
    locations: [0, 1],
    direction: "right",
  },
  brandDark: {
    colors: ["#2b0f64", "#120a32"],
    locations: [0, 1],
    direction: "down",
  },
  /** Login and welcome hero: the logo's indigo with a violet glow. */
  hero: {
    colors: ["#3b1687", "#1d0f4f", "#100a2c"],
    locations: [0, 0.55, 1],
    direction: "down",
  },
  /** Very light brand wash for highlighted cards. */
  brandWash: {
    colors: ["#fff0f8", "#f0ecff"],
    locations: [0, 1],
    direction: "right",
  },
  photoShade: {
    colors: ["rgba(15,10,38,0)", "rgba(15,10,38,0)", "rgba(15,10,38,0.86)"],
    locations: [0, 0.45, 1],
    direction: "down",
  },
  callTopShade: {
    colors: ["rgba(15,10,38,0.6)", "rgba(15,10,38,0)"],
    locations: [0, 1],
    direction: "down",
  },
  callFooterShade: {
    colors: ["rgba(15,10,38,0.85)", "rgba(15,10,38,0.5)", "rgba(15,10,38,0)"],
    locations: [0, 0.6, 1],
    direction: "up",
  },
  audioCallBackdrop: {
    colors: ["rgba(58,26,120,0.72)", "rgba(20,12,56,0.92)", "#0b0720"],
    locations: [0, 0.55, 1],
    direction: "down",
  },
} satisfies Record<string, GradientSpec>;
