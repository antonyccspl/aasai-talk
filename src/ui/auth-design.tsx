import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AasaiTalkMark, Button, Icon, type IconName, T, useLayout } from "./components";
import { GradientFill, gradients } from "./gradient";
import { useLanguage } from "./language";
import { brandGradient, colors as c, elevation, fonts, radius, space } from "./theme";

/** Kept for screens that still reference the auth palette. */
export const authColors = { background: c.background, low: c.low, ink: c.text, muted: c.secondary, line: c.line, brand: c.mint };

export const AUTH_HEADLINE = "Meet. Talk.\nFeel connected.";
export const AUTH_TAGLINE = "Real conversations with real people. Your number always stays private.";
const FEATURES: [IconName, string, string][] = [
  ["phone-call", "Talk instantly", "Audio and video calls"],
  ["shield", "Private by design", "Your number stays hidden"],
  ["heart", "Friendly community", "Connect at your own pace"],
];

export function AuthText({ children, size = 14, bold = false, color = c.text }: { children: React.ReactNode; size?: number; bold?: boolean; color?: string }) {
  return <T size={size} bold={bold} color={color}>{children}</T>;
}

export function AuthButton({ title, onPress, disabled, loading, variant }: { title: string; onPress: () => void; disabled?: boolean; loading?: boolean; variant?: "secondary" | "ghost"; icon?: string }) {
  return (
    <Button
      title={title}
      onPress={onPress}
      disabled={disabled}
      loading={loading && variant === undefined}
      variant={variant ?? "primary"}
      size={variant ? "md" : "lg"}
    />
  );
}

/** Indian mobile number input with a fixed +91 prefix. */
export function AuthField({ label, value, onChange, error, placeholder }: { label?: string; value: string; onChange: (value: string) => void; error?: string; numeric?: boolean; placeholder?: string }) {
  const [focused, setFocused] = useState(false);
  const { translate, usesIndicScript } = useLanguage();
  const complete = value.length === 10;
  return (
    <View style={{ gap: 6 }}>
      {!!label && <T variant="label" color={c.secondary}>{label}</T>}
      <View
        style={[
          styles.field,
          {
            borderColor: error ? c.error : focused ? c.mint : c.line,
            backgroundColor: focused ? c.low : c.surface,
          },
          focused && Platform.OS === "web" && ({ boxShadow: `0 0 0 3px ${c.focus}` } as never),
        ]}
      >
        <View style={styles.country}>
          <Icon name="smartphone" size={16} color={c.mint} />
          <T bold size={15}>+91</T>
        </View>
        <TextInput
          accessibilityLabel={translate("Mobile number")}
          value={value}
          onChangeText={onChange}
          keyboardType="phone-pad"
          autoComplete="tel-national"
          textContentType="telephoneNumber"
          maxLength={10}
          placeholder={translate(placeholder || "Enter mobile number")}
          placeholderTextColor={c.muted}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            styles.input,
            { fontFamily: usesIndicScript ? undefined : fonts.medium },
            Platform.OS === "web" ? ({ outlineStyle: "none" } as unknown as TextStyle) : undefined,
          ]}
        />
        {complete && (
          <View style={styles.check}>
            <Icon name="check" size={14} color={c.ink} />
          </View>
        )}
      </View>
      {!!error && (
        <View accessibilityRole="alert" style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Icon name="alert-circle" size={14} color={c.error} />
          <T size={12.5} color={c.error} style={{ flex: 1 }}>{error}</T>
        </View>
      )}
    </View>
  );
}

/** Six separate code boxes over one hidden input. */
export function OtpBoxes({ code, onPress, error }: { code: string; onPress: () => void; error?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Enter verification code"
      onPress={onPress}
      style={{ flexDirection: "row", gap: space.sm, justifyContent: "space-between" }}
    >
      {[0, 1, 2, 3, 4, 5].map((index) => {
        const filled = Boolean(code[index]);
        const current = index === code.length;
        return (
          <View
            key={index}
            style={[
              styles.otpBox,
              {
                borderColor: error ? c.error : current ? c.mint : filled ? c.highest : c.line,
                backgroundColor: filled ? c.low : c.surface,
              },
              current && Platform.OS === "web" && ({ boxShadow: `0 0 0 3px ${c.focus}` } as never),
            ]}
          >
            <T size={22} bold color={c.text}>{code[index] || ""}</T>
            {current && !filled ? <View style={styles.caret} /> : null}
          </View>
        );
      })}
    </Pressable>
  );
}

/** Brand panel: logo, headline and (on desktop) feature list. */
function BrandPanel({ split, compact, rounded = false }: { split: boolean; compact: boolean; rounded?: boolean }) {
  const inset = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.brand,
        brandGradient(true),
        split
          ? styles.brandSplit
          : rounded
            ? { paddingTop: 32, paddingBottom: 72, borderRadius: 28 }
            : { paddingTop: inset.top + (compact ? 16 : 28), paddingBottom: compact ? 52 : 68 },
      ]}
    >
      <GradientFill spec={gradients.hero} style={rounded && !split ? { borderRadius: 28 } : null} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <AasaiTalkMark size={split ? 44 : 36} />
        <T variant="headline" color="#fff">Aasai Talk</T>
      </View>
      <View style={{ gap: space.sm, marginTop: split ? space.xxl : compact ? space.lg : space.xl }}>
        <T
          size={split ? 44 : compact ? 28 : 32}
          color="#fff"
          style={{ fontFamily: fonts.heavy, lineHeight: split ? 50 : compact ? 33 : 38, letterSpacing: -0.8 }}
        >
          {AUTH_HEADLINE.split("\n")[0]}
          {"\n"}
          {/* Second line in the logo's pink, like "Aasai" in the logo. */}
          <T
            size={split ? 44 : compact ? 28 : 32}
            color="#ff6cc0"
            style={{ fontFamily: fonts.heavy, lineHeight: split ? 50 : compact ? 33 : 38, letterSpacing: -0.8 }}
          >
            {AUTH_HEADLINE.split("\n")[1]}
          </T>
        </T>
        <T size={split ? 17 : 14.5} color={c.overlayText} style={{ maxWidth: 440 }}>
          {AUTH_TAGLINE}
        </T>
      </View>
      {split && (
        <View style={{ gap: space.lg, marginTop: space.xxl }}>
          {FEATURES.map(([icon, title, detail]) => (
            <View key={title} style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
              <View style={styles.brandIcon}>
                <Icon name={icon} size={18} color="#fff" />
              </View>
              <View>
                <T bold size={15} color="#fff">{title}</T>
                <T size={13} color={c.overlayText}>{detail}</T>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** Feature list shown in the form column on phones. */
export function AuthFeatures() {
  return (
    <View style={{ gap: 2 }}>
      {FEATURES.map(([icon, title, detail]) => (
        <View key={title} style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 8 }}>
          <View style={styles.featureIcon}>
            <Icon name={icon} color={c.mint} size={17} />
          </View>
          <View style={{ flex: 1 }}>
            <T bold size={14.5}>{title}</T>
            <T size={12.5} color={c.secondary}>{detail}</T>
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Shared layout for the welcome, login and verification screens: a brand
 * header above a form card on phones, and a split screen on wide displays.
 */
export function AuthLayout({
  title,
  subtitle,
  children,
  footer = "Made for friendly conversations. 18+ only.",
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: string;
}) {
  const inset = useSafeAreaInsets();
  const { width } = useLayout();
  const split = width >= 900;
  const compact = width < 380;
  const tablet = !split && width >= 600;
  const form = (
    <View style={[styles.formCard, split ? styles.formCardSplit : elevation.md]}>
      <View style={{ gap: 4 }}>
        <T variant="title">{title}</T>
        {subtitle ? <T variant="callout" color={c.secondary}>{subtitle}</T> : null}
      </View>
      {children}
    </View>
  );
  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: split ? 0 : Math.max(inset.bottom, space.md) }}
      >
        {split ? (
          <View style={{ flex: 1, flexDirection: "row", minHeight: "100%" }}>
            <BrandPanel split compact={false} />
            <View style={styles.formSide}>
              <View style={{ width: "100%", maxWidth: 420, gap: space.lg }}>
                {form}
                {footer ? <T variant="caption" color={c.muted} style={{ textAlign: "center" }}>{footer}</T> : null}
              </View>
            </View>
          </View>
        ) : (
          <View style={[{ width: "100%", maxWidth: 520, alignSelf: "center", flexGrow: 1 }, tablet && { justifyContent: "center", paddingVertical: 40 + inset.top }]}>
            <BrandPanel split={false} compact={compact} rounded={tablet} />
            <View style={{ marginTop: -36, paddingHorizontal: compact ? space.md : space.lg, gap: space.lg, flexGrow: 1 }}>
              {form}
              {footer ? <T variant="caption" color={c.muted} style={{ textAlign: "center" }}>{footer}</T> : null}
            </View>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Login and verification wrapper. */
export function AuthFrame({ children, otp, phone }: { children: React.ReactNode; otp: boolean; phone: string }) {
  return (
    <AuthLayout
      title={otp ? "Enter verification code" : "Log in or sign up"}
      subtitle={otp ? `We sent a 6-digit code to ${phone}` : "Use your mobile number to continue."}
    >
      {children}
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.background },
  brand: { paddingHorizontal: space.xl, overflow: "hidden", backgroundColor: c.mint },
  brandSplit: { flex: 1.1, justifyContent: "center", paddingHorizontal: 64, paddingVertical: 48 },
  brandIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  formSide: { flex: 1, alignItems: "center", justifyContent: "center", padding: 48, backgroundColor: c.background },
  formCard: {
    backgroundColor: c.low,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.line,
    padding: space.xl,
    gap: space.lg,
  },
  formCardSplit: { borderWidth: 0, backgroundColor: "transparent", padding: 0 },
  featureIcon: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: c.high,
    alignItems: "center",
    justifyContent: "center",
  },
  field: {
    flexDirection: "row",
    alignItems: "center",
    height: 56,
    borderWidth: 1.5,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  country: {
    height: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRightWidth: 1,
    borderColor: c.line,
    backgroundColor: c.high,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: "100%",
    paddingHorizontal: 14,
    color: c.text,
    fontSize: 17,
    letterSpacing: 0.5,
    includeFontPadding: false,
  },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    marginRight: 14,
    backgroundColor: c.success,
    alignItems: "center",
    justifyContent: "center",
  },
  otpBox: {
    flex: 1,
    minWidth: 0,
    maxWidth: 56,
    height: 56,
    borderRadius: radius.md,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  caret: { position: "absolute", width: 2, height: 22, borderRadius: 1, backgroundColor: c.mint },
});
