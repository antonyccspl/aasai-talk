import { useState } from "react";
import { Platform, Pressable, View, type ViewStyle } from "react-native";
import { AuthFeatures, AuthLayout } from "./auth-design";
import { Button, Icon, T, go, haptic } from "./components";
import { colors as c, radius, space } from "./theme";

const pointer: ViewStyle = Platform.OS === "web" ? ({ cursor: "pointer" } as ViewStyle) : {};

export function Welcome() {
  const [policiesAccepted, setPoliciesAccepted] = useState(false);
  return (
    <AuthLayout
      title="Welcome to Aasai Talk"
      subtitle="Meet friendly people and talk by voice or video."
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", backgroundColor: c.successSurface, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.success }} />
        <T size={12.5} bold color={c.success}>People are talking now</T>
      </View>
      <AuthFeatures />
      <View style={{ gap: space.md }}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel="I agree to the Terms and Conditions and acknowledge the Privacy Policy"
          accessibilityState={{ checked: policiesAccepted }}
          onPress={() => {
            haptic("selection");
            setPoliciesAccepted((accepted) => !accepted);
          }}
          style={[pointer, { flexDirection: "row", alignItems: "flex-start", gap: space.md, paddingVertical: 4 }]}
        >
          <View
            style={{
              width: 22,
              height: 22,
              marginTop: 1,
              borderRadius: 6,
              borderWidth: 2,
              borderColor: policiesAccepted ? c.mint : c.muted,
              backgroundColor: policiesAccepted ? c.mint : "transparent",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {policiesAccepted && <Icon name="check" size={14} color={c.ink} />}
          </View>
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: 4 }}>
            <T size={13} color={c.secondary}>I agree to the</T>
            <Pressable accessibilityRole="link" onPress={() => go("/settings/policies/terms")} hitSlop={4} style={pointer}>
              <T size={13} bold color={c.mint} style={{ textDecorationLine: "underline" }}>Terms and Conditions</T>
            </Pressable>
            <T size={13} color={c.secondary}>and acknowledge the</T>
            <Pressable accessibilityRole="link" onPress={() => go("/settings/policies/privacy")} hitSlop={4} style={pointer}>
              <T size={13} bold color={c.mint} style={{ textDecorationLine: "underline" }}>Privacy Policy</T>
            </Pressable>
          </View>
        </Pressable>
        <Button
          title="Continue with mobile"
          icon="arrow-right"
          size="lg"
          disabled={!policiesAccepted}
          onPress={() => go("/auth/login")}
        />
      </View>
    </AuthLayout>
  );
}
