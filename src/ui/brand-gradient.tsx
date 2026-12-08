import { StyleSheet, View } from "react-native";
import { brandGradient } from "./theme";

/** Brand gradient fill for primary actions and selected controls. */
export function BrandGradient({ dark = false }: { dark?: boolean }) {
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, brandGradient(dark)]}
    />
  );
}
