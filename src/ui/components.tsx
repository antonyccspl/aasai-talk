import { useAuth } from "@/data/auth";
import { prepareCallAudio } from "@/data/call-sounds";
import { openAppDownload, useAppUpdate } from "@/data/app-release";
import { formatLastSeen, formatUsualHours } from "@/data/directory";
import { fixAndroidCallAlerts, getAndroidCallAlertStatus, type AndroidCallAlertStatus } from "@/data/push-notifications";
import {
  fetchHostCallAvailability,
  setHostCallAvailability,
} from "@/data/host-presence";
import { callCoinsPerMinute, callDiamondsPerMinute, callHeartsLabel } from "@/data/pricing";
import { usePhoneHostCallCapabilities } from "@/hooks/use-phone-host-call-capabilities";
import { Feather, FontAwesome6 } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router, usePathname } from "expo-router";
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Animated,
  Easing,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  type PressableStateCallbackType,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  type TextStyle,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandGradient } from "./brand-gradient";
import { GradientFill, gradients } from "./gradient";
import { useLanguage } from "./language";
import {
  coins,
  duration,
  getEffectivePresenceStatus,
  Person,
  personFor,
  talkTime,
  useDemo,
} from "./store";
import {
  breakpoints,
  colors as c,
  elevation,
  feedback,
  type FeedbackTone,
  fonts,
  radius,
  space,
  touch,
  type as typeStyles,
  type TypeStyle,
} from "./theme";

export type IconName = React.ComponentProps<typeof Feather>["name"];
export const go = (path: string) => router.push(path as never);
/** Return to the screen the member actually came from, with a safe fallback for direct links. */
export const back = (fallback = "/explore") => {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace(fallback as never);
};

/** Haptic acknowledgement for deliberate controls on phones; none on web. */
export function haptic(kind: "light" | "selection" | "success" | "warning" = "light") {
  if (Platform.OS === "web") return;
  const run =
    kind === "selection"
      ? Haptics.selectionAsync()
      : kind === "success"
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : kind === "warning"
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
          : Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  void run.catch(() => undefined);
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };
/** Web pointer cursor for anything pressable. */
const pointer: ViewStyle = Platform.OS === "web" ? ({ cursor: "pointer" } as ViewStyle) : {};

/** Screen-size information shared by layouts. */
export function useLayout() {
  const { width } = useWindowDimensions();
  return {
    width,
    isDesktop: width >= breakpoints.desktop,
    isTablet: width >= breakpoints.tablet,
  };
}

export function presenceText(status: string) {
  if (status === "Available") return "Available";
  if (status === "Busy") return "On a call";
  return "Away";
}
/** Presence colour: green available, amber busy, grey away/offline. */
export function presenceColor(status: string) {
  if (status === "Available") return c.success;
  if (status === "Busy") return c.warning;
  return c.offline;
}

export function T({
  children,
  size,
  color = c.text,
  bold,
  mono,
  variant,
  style,
  ...rest
}: {
  children?: React.ReactNode;
  size?: number;
  color?: string;
  bold?: boolean;
  mono?: boolean;
  /** Named text style from the type scale. `size`/`bold` still override it. */
  variant?: TypeStyle;
  style?: TextStyle;
} & Omit<React.ComponentProps<typeof Text>, "style">) {
  const { translate, usesIndicScript } = useLanguage();
  const displayedChildren = typeof children === "string" ? translate(children) : children;
  const base = variant ? typeStyles[variant] : typeStyles.body;
  const fontSize = size ?? (variant ? base.fontSize : 14);
  const fontFamily = mono ? fonts.mono : bold ? fonts.bold : variant ? base.fontFamily : fonts.regular;
  return (
    <Text
      {...rest}
      style={[
        {
          // Figtree does not contain Tamil glyphs; use the platform's Indic font
          // fallback for Tamil while retaining the brand typeface in English.
          fontFamily: usesIndicScript ? undefined : fontFamily,
          fontWeight: usesIndicScript && (bold || mono) ? "700" : undefined,
          fontSize,
          lineHeight: size === undefined && variant ? base.lineHeight : Math.round(fontSize * 1.42),
          color,
        },
        style,
      ]}
    >
      {displayedChildren}
    </Text>
  );
}
export function Icon({
  name,
  color = c.secondary,
  size = 22,
}: {
  name: IconName;
  color?: string;
  size?: number;
}) {
  return <Feather name={name} size={size} color={color} />;
}
export function AasaiTalkMark({ size = 32 }: { size?: number }) {
  return (
    <Image
      source={require("../../assets/images/aasai-talk-logo.jpg")}
      accessibilityLabel="Aasai Talk"
      style={{ width: size, height: size, borderRadius: size * 0.24 }}
      resizeMode="contain"
    />
  );
}
export function CoinStack({ size = 28 }: { size?: number }) {
  return (
    <FontAwesome6 name="coins" size={size} color={c.coin} accessibilityLabel="Coins" />
  );
}
export function DiamondMark({ size = 14, color = c.mint }: { size?: number; color?: string }) {
  return (
    <FontAwesome6 name="heart" size={size} color={color} accessibilityLabel="Heart" />
  );
}
export function Row({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return <View style={[s.row, style]}>{children}</View>;
}
/** Flat surface with a hairline border. Use `raised` only for floating content. */
export function Card({
  children,
  style,
  raised,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  raised?: boolean;
}) {
  return <View style={[s.card, raised && elevation.md, style]}>{children}</View>;
}

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export function Button({
  title,
  onPress,
  icon,
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  /** Shows a spinner and blocks presses while an action is running. */
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const inactive = Boolean(disabled || loading);
  const filled = variant === "primary" || variant === "danger";
  const color = filled ? c.ink : variant === "ghost" ? c.mint : c.text;
  const height = size === "sm" ? 40 : size === "lg" ? 56 : 50;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={() => {
        haptic();
        onPress();
      }}
      style={(state) => {
        const { pressed, hovered } = state as InteractionState;
        return [
          s.button,
          pointer,
          {
            minHeight: height,
            paddingHorizontal: size === "sm" ? 14 : 18,
            borderRadius: size === "sm" ? 12 : 16,
            backgroundColor:
              variant === "primary"
                ? c.mint
                : variant === "danger"
                  ? c.danger
                  : variant === "ghost"
                    ? hovered || pressed ? c.high : "transparent"
                    : hovered || pressed ? c.surface : c.low,
            borderWidth: variant === "secondary" ? 1 : 0,
            borderColor: c.line,
            opacity: disabled ? 0.45 : pressed ? 0.88 : 1,
            transform: [{ scale: pressed && !inactive ? 0.98 : 1 }],
          },
          variant === "primary" && !disabled && elevation.brand,
          filled && hovered && !inactive && ({ filter: "brightness(1.06)" } as ViewStyle),
          style,
        ];
      }}
    >
      {variant === "primary" && <BrandGradient />}
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon ? (
        <Icon name={icon} color={color} size={size === "sm" ? 16 : 19} />
      ) : null}
      <T
        bold
        size={size === "sm" ? 14 : 16}
        color={color}
        style={{ flexShrink: 1, textAlign: "center" }}
      >
        {title}
      </T>
    </Pressable>
  );
}
export function IconButton({
  icon,
  label,
  onPress,
  active,
  danger,
  tone = "light",
  plain = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean;
  danger?: boolean;
  tone?: "light" | "dark";
  /** Borderless icon, for app bars. */
  plain?: boolean;
}) {
  const dark = tone === "dark";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      hitSlop={4}
      onPress={() => {
        haptic();
        onPress();
      }}
      style={(state) => {
        const { pressed, hovered } = state as InteractionState;
        return [
          s.iconButton,
          pointer,
          {
            backgroundColor: danger
              ? dark ? "rgba(190,48,71,0.45)" : c.errorSurface
              : dark
                ? active ? "rgba(33,150,115,0.35)" : "rgba(255,255,255,0.14)"
                : active
                  ? c.high
                  : plain
                    ? hovered || pressed ? c.high : "transparent"
                    : hovered || pressed ? c.surface : c.low,
            borderWidth: plain && !active && !danger ? 0 : 1,
            borderColor: dark
              ? danger ? "rgba(255,120,140,0.6)" : active ? "rgba(93,220,173,0.7)" : "rgba(255,255,255,0.18)"
              : danger ? c.error : active ? c.mint : c.line,
            transform: [{ scale: pressed ? 0.94 : 1 }],
          },
        ];
      }}
    >
      <Icon
        name={icon}
        size={20}
        color={
          dark
            ? danger ? "#ff9aa9" : active ? "#7fe3b9" : "#ffffff"
            : danger ? c.danger : active ? c.mint : c.text
        }
      />
    </Pressable>
  );
}
export function Chip({
  title,
  selected,
  onPress,
  compact = false,
}: {
  title: string;
  selected?: boolean;
  onPress?: () => void;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityState={{ selected }}
      disabled={!onPress}
      onPress={() => {
        haptic("selection");
        onPress?.();
      }}
      style={(state) => {
        const { hovered } = state as InteractionState;
        return [
          s.chip,
          onPress && pointer,
          {
            backgroundColor: selected ? c.mint : onPress ? (hovered ? c.surface : c.low) : c.high,
            borderWidth: onPress && !selected ? 1 : 0,
            borderColor: c.line,
            minHeight: onPress ? (compact ? 34 : 38) : 24,
            paddingHorizontal: onPress ? (compact ? 12 : 14) : 10,
            // Prevent a chip in a horizontal ScrollView from being stretched to
            // the height of its surrounding screen on web.
            alignSelf: "center",
            flexGrow: 0,
            flexShrink: 0,
          },
        ];
      }}
    >
      {selected && <BrandGradient />}
      <T
        size={onPress ? 13 : 12}
        mono={Boolean(selected)}
        color={selected ? c.ink : c.secondary}
      >
        {title}
      </T>
    </Pressable>
  );
}
export function Chips({
  items,
  selected,
  onChange,
  compact = false,
}: {
  items: string[];
  selected: string;
  onChange: (v: string) => void;
  compact?: boolean;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // React Native Web stretches children on the cross axis inside a
      // horizontal ScrollView unless the row is explicitly sized and centred.
      style={{
        width: "100%",
        height: compact ? 40 : 46,
        flexGrow: 0,
        flexShrink: 0,
        alignSelf: "flex-start",
      }}
      contentContainerStyle={{
        alignItems: "center",
        gap: space.sm,
        paddingVertical: 2,
        paddingRight: space.md,
      }}
    >
      {items.map((item) => (
        <Chip
          key={item}
          title={item}
          selected={item === selected}
          onPress={() => onChange(item)}
          compact={compact}
        />
      ))}
    </ScrollView>
  );
}
export function Avatar({
  person,
  name,
  photoUrl,
  size = 52,
  square = false,
}: {
  person?: Person;
  /** Name and photo for an unsaved profile preview. */
  name?: string;
  photoUrl?: string | null;
  size?: number;
  square?: boolean;
}) {
  const { photo, profile } = useDemo();
  const avatarUri = person
    ? person.photo
    : photoUrl !== undefined
      ? photoUrl ?? undefined
      : photo;
  // Local file URIs are allowed only inside PhotoPicker while a person is
  // choosing an image. Everywhere else, render solely a server-approved URL.
  const approvedAvatarUri =
    avatarUri && /^https:\/\//i.test(avatarUri) ? avatarUri : undefined;
  // When this is the signed-in user's avatar there is no `person` object.
  // Use the saved profile name so a profile edit is reflected immediately.
  const avatarName = person?.name || name || profile.name || "M";
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [approvedAvatarUri]);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: square ? Math.min(radius.lg, size * 0.28) : size / 2,
        backgroundColor: c.high,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
    >
      {approvedAvatarUri && !failed ? (
        <Image
          source={{ uri: approvedAvatarUri }}
          accessibilityLabel={`${avatarName} profile photo`}
          style={{ width: size, height: size }}
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <BrandGradient />
          <T size={size * 0.34} bold color={c.ink}>
            {initialsOf(avatarName) || "M"}
          </T>
        </>
      )}
    </View>
  );
}
export const initialsOf = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim()
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
export function Badge({ text, warning, tone }: { text: string; warning?: boolean; tone?: FeedbackTone }) {
  const palette = feedback[tone ?? (warning ? "warning" : "success")];
  return (
    <Row
      style={{
        gap: 6,
        alignSelf: "flex-start",
        backgroundColor: palette.background,
        borderRadius: radius.pill,
        paddingHorizontal: 10,
        paddingVertical: 4,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: palette.accent }} />
      <T mono size={11} color={palette.accent}>
        {text}
      </T>
    </Row>
  );
}
export function Field({
  label,
  value,
  onChange,
  placeholder,
  error,
  hint,
  prefix,
  multiline,
  numeric,
  secure,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string;
  /** Helper text shown under the field when there is no error. */
  hint?: string;
  /** Fixed text before the input, e.g. "+91". */
  prefix?: string;
  multiline?: boolean;
  numeric?: boolean;
  secure?: boolean;
  maxLength?: number;
}) {
  const { translate } = useLanguage();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <T variant="label" color={c.secondary}>
        {String(label)}
      </T>
      <View
        style={[
          s.inputWrap,
          {
            minHeight: multiline ? 96 : 52,
            alignItems: multiline ? "flex-start" : "center",
            borderColor: error ? c.error : focused ? c.mint : c.line,
            backgroundColor: focused ? c.low : c.surface,
          },
          focused && Platform.OS === "web" && ({ boxShadow: `0 0 0 3px ${c.focus}` } as ViewStyle),
        ]}
      >
        {prefix ? (
          <View style={s.prefix}>
            <T bold size={15} color={c.text}>{prefix}</T>
          </View>
        ) : null}
        <TextInput
          accessibilityLabel={translate(label)}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder ? translate(placeholder) : undefined}
          placeholderTextColor={c.muted}
          secureTextEntry={secure}
          keyboardType={numeric ? "number-pad" : "default"}
          multiline={multiline}
          maxLength={maxLength}
          autoCapitalize={
            secure || /username|code|email/i.test(label) ? "none" : "sentences"
          }
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            s.input,
            { minHeight: multiline ? 92 : 48, textAlignVertical: multiline ? "top" : "center" },
            Platform.OS === "web" && ({ outlineStyle: "none" } as unknown as TextStyle),
          ]}
        />
      </View>
      {error ? (
        <Row style={{ gap: 6 }}>
          <Icon name="alert-circle" size={14} color={c.error} />
          <T size={12} color={c.error} style={{ flex: 1 }}>{String(error)}</T>
        </Row>
      ) : hint ? (
        <T variant="caption" color={c.muted}>{hint}</T>
      ) : null}
    </View>
  );
}
export function Section({
  title,
  action,
  actionIcon,
  onPress,
}: {
  title: string;
  action?: string;
  actionIcon?: IconName;
  onPress?: () => void;
}) {
  return (
    <Row style={{ justifyContent: "space-between", marginTop: space.sm, alignItems: "center" }}>
      <T variant="headline" numberOfLines={2} style={{ flex: 1, flexShrink: 1 }}>
        {title}
      </T>
      {action && (
        <Pressable
          onPress={onPress}
          accessibilityLabel={action}
          accessibilityRole="button"
          style={(state) => {
            const { hovered, pressed } = state as InteractionState;
            return [
              pointer,
              {
                minHeight: 36,
                paddingHorizontal: 12,
                borderRadius: radius.pill,
                flexDirection: "row",
                gap: 6,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: hovered || pressed ? c.high : c.low,
                borderWidth: 1,
                borderColor: c.line,
              },
            ];
          }}
        >
          {actionIcon ? <Icon name={actionIcon} size={15} color={c.mint} /> : null}
          <T mono size={12} color={c.mint}>{action}</T>
        </Pressable>
      )}
    </Row>
  );
}

/** Rows inside a SettingsGroup render as one grouped list with dividers. */
const GroupContext = createContext(false);
export function SettingsGroup({
  title,
  children,
  footer,
}: {
  title?: string;
  children: React.ReactNode;
  footer?: string;
}) {
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: space.sm }}>
      {title ? (
        <T variant="label" color={c.muted} style={{ textTransform: "uppercase", letterSpacing: 0.6, paddingHorizontal: 4 }}>
          {title}
        </T>
      ) : null}
      <View style={s.group}>
        <GroupContext.Provider value>
          {rows.map((row, index) => (
            <React.Fragment key={index}>
              {index > 0 && <View style={s.divider} />}
              {row}
            </React.Fragment>
          ))}
        </GroupContext.Provider>
      </View>
      {footer ? <T variant="caption" color={c.muted} style={{ paddingHorizontal: 4 }}>{footer}</T> : null}
    </View>
  );
}
export function Setting({
  title,
  detail,
  icon = "chevron-right",
  onPress,
  value,
  onToggle,
  danger,
  unread,
}: {
  title: string;
  detail?: string;
  icon?: IconName;
  onPress?: () => void;
  value?: boolean;
  onToggle?: (v: boolean) => void;
  danger?: boolean;
  /** Shows an unread dot and bolder title (notifications). */
  unread?: boolean;
}) {
  const grouped = useContext(GroupContext);
  const tint = danger ? c.danger : c.mint;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress && !onToggle}
      accessibilityRole={onPress ? "button" : undefined}
      style={(state) => {
        const { pressed, hovered } = state as InteractionState;
        const active = Boolean(onPress) && (pressed || hovered);
        return [
          s.setting,
          onPress && pointer,
          grouped
            ? { borderWidth: 0, borderRadius: 0, backgroundColor: active ? c.surface : "transparent" }
            : { backgroundColor: active ? c.surface : c.low },
        ];
      }}
    >
      <View style={[s.settingIcon, { backgroundColor: danger ? c.errorSurface : c.high }]}>
        <Icon name={icon} color={tint} size={17} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <T size={15} bold={Boolean(unread)} mono={!unread} color={danger ? c.danger : c.text}>
          {title}
        </T>
        {detail && (
          <T size={12.5} color={c.muted} numberOfLines={unread !== undefined ? 2 : undefined}>
            {detail}
          </T>
        )}
      </View>
      {unread ? <View accessibilityLabel="Unread" style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.mint }} /> : null}
      {onToggle ? (
        <Switch
          accessibilityLabel={title}
          value={value}
          onValueChange={(next) => {
            haptic("selection");
            onToggle(next);
          }}
          trackColor={{ false: c.highest, true: c.mint }}
          thumbColor={c.low}
          {...(Platform.OS === "web" ? { activeThumbColor: c.low } : {})}
        />
      ) : onPress ? (
        <Icon name="chevron-right" size={18} color={c.muted} />
      ) : null}
    </Pressable>
  );
}
export function Notice({
  children, error, tone, title, actions,
}: {
  children: React.ReactNode;
  /** Optional buttons shown under the message. */
  actions?: React.ReactNode;
  /** Backwards-compatible shorthand for existing failure messages. */
  error?: boolean;
  tone?: FeedbackTone;
  title?: string;
}) {
  const kind = error ? "error" : tone ?? "info";
  const palette = feedback[kind];
  // A short rise-and-fade so a new alert is noticed without being jarring.
  const [enter] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(enter, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    }).start();
  }, [enter]);
  return (
    <Animated.View
      accessibilityRole={kind === "error" ? "alert" : undefined}
      accessibilityLiveRegion={kind === "error" ? "assertive" : "polite"}
      style={[
        {
          flexDirection: "row", alignItems: "flex-start", gap: space.md,
          backgroundColor: palette.background, borderColor: palette.border,
          borderWidth: 1, borderRadius: 18, width: "100%",
          paddingVertical: 14, paddingHorizontal: 14, overflow: "hidden",
        },
        {
          opacity: enter,
          transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
        },
      ]}
    >
      {/* Tinted card in the alert's colour, with a solid icon tile. */}
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: palette.accent, alignItems: "center", justifyContent: "center" }}>
        <Icon name={palette.icon} size={18} color="#ffffff" />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2, paddingTop: 1 }}>
        <T bold size={14.5} color={c.text}>{title ?? palette.label}</T>
        <T size={13} color={palette.text} style={{ lineHeight: 19 }}>{children}</T>
        {actions ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm, marginTop: space.sm }}>{actions}</View> : null}
      </View>
    </Animated.View>
  );
}
export function Empty({
  title,
  message,
  icon = "message-circle",
  action,
  onPress,
}: {
  title: string;
  message: string;
  icon?: IconName;
  action?: string;
  onPress?: () => void;
}) {
  return (
    <View style={{ paddingVertical: 48, paddingHorizontal: space.lg, alignItems: "center", gap: space.md }}>
      <View style={s.emptyIcon}>
        <Icon name={icon} size={28} color={c.mint} />
      </View>
      <T variant="title" style={{ textAlign: "center" }}>
        {title}
      </T>
      <T variant="callout" color={c.secondary} style={{ textAlign: "center", maxWidth: 320 }}>
        {message}
      </T>
      {action && onPress && <Button title={action} onPress={onPress} style={{ marginTop: space.sm, minWidth: 180 }} />}
    </View>
  );
}
/** Lightweight placeholders for network-backed lists. */
export function LoadingCards({ count = 3 }: { count?: number }) {
  return (
    <View accessibilityLabel="Loading content" style={{ gap: space.md }}>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={[s.card, { minHeight: 82, gap: 10 }]}>
          <View style={{ width: index % 2 ? "48%" : "64%", height: 13, borderRadius: 7, backgroundColor: c.high }} />
          <View style={{ width: "82%", height: 10, borderRadius: 5, backgroundColor: c.high }} />
          <View style={{ width: "34%", height: 10, borderRadius: 5, backgroundColor: c.high }} />
        </View>
      ))}
    </View>
  );
}
/**
 * Lays children out in equal columns that fit the available width:
 * one column on phones, more on tablets and desktops.
 */
export function Grid({
  children,
  minItemWidth = 260,
  gap = space.lg,
  maxColumns = 4,
}: {
  children: React.ReactNode;
  minItemWidth?: number;
  gap?: number;
  maxColumns?: number;
}) {
  const [width, setWidth] = useState(0);
  const items = React.Children.toArray(children);
  const columns = width
    ? Math.max(1, Math.min(maxColumns, Math.floor((width + gap) / (minItemWidth + gap))))
    : 1;
  const itemWidth = width ? (width - gap * (columns - 1)) / columns : undefined;
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: "row", flexWrap: "wrap", gap }}
    >
      {items.map((child, index) => (
        <View key={index} style={{ width: itemWidth ?? "100%" }}>
          {child}
        </View>
      ))}
    </View>
  );
}
export function Wave({ large }: { large?: boolean }) {
  return (
    <Row style={{ justifyContent: "center", gap: large ? 6 : 3, height: large ? 58 : 25 }}>
      {[12, 24, 38, 54, 28, 48, 36, 44, 56, 32, 23, 13].map((h, i) => (
        <View
          key={i}
          style={{
            width: 4,
            borderRadius: 4,
            height: large ? h : h / 3,
            backgroundColor: c.mint,
            opacity: i % 3 === 0 ? 0.4 : 1,
          }}
        />
      ))}
    </Row>
  );
}
/** Modal bottom sheet with a grab handle; centred card on wide screens. */
export function BottomSheet({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { isTablet } = useLayout();
  return (
    <Modal transparent visible={visible} animationType={isTablet ? "fade" : "slide"} onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: isTablet ? "center" : "flex-end", alignItems: "center", backgroundColor: c.scrim }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View
          style={[
            {
              width: "100%",
              maxWidth: 560,
              maxHeight: "88%",
              backgroundColor: c.background,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              borderBottomLeftRadius: isTablet ? 24 : 0,
              borderBottomRightRadius: isTablet ? 24 : 0,
              paddingBottom: isTablet ? space.lg : Math.max(insets.bottom, space.lg),
            },
            elevation.lg,
          ]}
        >
          {!isTablet && <View style={{ alignSelf: "center", width: 40, height: 5, borderRadius: 3, backgroundColor: c.highest, marginTop: 8 }} />}
          {title ? (
            <Row style={{ paddingHorizontal: space.xl, paddingTop: space.lg, justifyContent: "space-between" }}>
              <T variant="title" style={{ flex: 1 }}>{title}</T>
              <IconButton plain icon="x" label="Close" onPress={onClose} />
            </Row>
          ) : null}
          <ScrollView contentContainerStyle={{ padding: space.xl, paddingTop: space.md, gap: space.md }}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
/** Small status pill: coloured dot plus label. */
export function StatusPill({ status, onPhoto = false }: { status: string; onPhoto?: boolean }) {
  const color = presenceColor(status);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        alignSelf: "flex-start",
        borderRadius: radius.pill,
        paddingHorizontal: 10,
        paddingVertical: 5,
        backgroundColor: onPhoto ? "rgba(255,255,255,0.94)" : c.surface,
      }}
    >
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
      <T size={11} mono color={c.text}>{presenceText(status)}</T>
    </View>
  );
}
function CallPriceButton({
  type,
  person,
  enabled,
  onPhoto,
}: {
  type: "audio" | "video";
  person: Person;
  enabled: boolean;
  onPhoto: boolean;
}) {
  const hearts = callDiamondsPerMinute(type);
  const primary = type === "audio";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${type === "audio" ? "Audio" : "Video"} call with ${person.name}, ${hearts} hearts (${callCoinsPerMinute(type)} coins) per minute`}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => {
        haptic();
        go(`/calls/outgoing/${person.id}?type=${type}`);
      }}
      style={(state) => {
        const { pressed, hovered } = state as InteractionState;
        return [
          pointer,
          {
            flex: 1,
            minHeight: 44,
            borderRadius: radius.pill,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            overflow: "hidden",
            backgroundColor: primary ? c.mint : onPhoto ? "rgba(255,255,255,0.95)" : c.low,
            borderWidth: primary ? 0 : 1,
            borderColor: onPhoto ? "transparent" : c.line,
            opacity: enabled ? (pressed ? 0.85 : 1) : 0.5,
          },
          hovered && enabled && ({ filter: "brightness(1.05)" } as ViewStyle),
        ];
      }}
    >
      {primary && <BrandGradient />}
      <Icon name={primary ? "phone" : "video"} size={15} color={primary ? c.ink : c.mint} />
      <DiamondMark size={12} color={primary ? c.ink : c.mint} />
      <T size={12.5} bold color={primary ? c.ink : c.mint}>
        {callHeartsLabel(type)}
      </T>
    </Pressable>
  );
}
export function UserCard({ person, grid = false }: { person: Person; grid?: boolean; index?: number }) {
  const d = useDemo();
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const showPhoto = Boolean(person.photo && failedPhoto !== person.photo);
  const hostPhone = person.id.startsWith("phone_")
    ? `+${person.id.slice("phone_".length)}`
    : "";
  const hostCapabilities = usePhoneHostCallCapabilities(hostPhone);
  const effectiveStatus = getEffectivePresenceStatus(person, {
    active: d.active,
    available: person.status !== "Offline" || d.available,
  });
  const available = effectiveStatus === "Available";
  const callTypes = hostCapabilities
    ? (["audio", "video"] as const).filter((type) => hostCapabilities[type])
    : [];
  if (grid) {
    return (
      <View style={s.photoCard}>
        {showPhoto ? (
          <Image
            source={{ uri: person.photo }}
            resizeMode="cover"
            accessibilityLabel={`${person.name} profile photo`}
            style={StyleSheet.absoluteFill}
            onError={() => setFailedPhoto(person.photo ?? null)}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.plum, alignItems: "center", justifyContent: "center" }]}>
            <T bold size={56} color="rgba(255,255,255,0.4)">{initialsOf(person.name)}</T>
          </View>
        )}
        <GradientFill spec={gradients.photoShade} />
        <View style={{ position: "absolute", top: 12, left: 12 }}>
          <StatusPill status={effectiveStatus} onPhoto />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${person.name}`}
          onPress={() => go(`/user/${person.id}`)}
          style={[StyleSheet.absoluteFill, pointer]}
        />
        <View pointerEvents="box-none" style={{ gap: 10, padding: 14 }}>
          <View pointerEvents="none" style={{ gap: 2 }}>
            <T variant="headline" color="#fff" numberOfLines={1}>{person.name}, {person.age}</T>
            <T size={12.5} color={c.overlayText} numberOfLines={1}>
              {[person.city, ...person.languages].filter(Boolean).join(" · ")}
            </T>
            {person.ratingAvg ? (
              <T size={12} bold color="#ffffff">★ {person.ratingAvg.toFixed(1)} <T size={11} color={c.overlayText}>({person.ratingCount})</T></T>
            ) : null}
            {!available && person.lastSeenAt ? (
              <T size={11} color={c.overlayText}>Last seen {formatLastSeen(person.lastSeenAt)}</T>
            ) : null}
            {!available && formatUsualHours(person.usualOnlineStart, person.usualOnlineEnd) ? (
              <T size={11} color={c.overlayText}>{formatUsualHours(person.usualOnlineStart, person.usualOnlineEnd)}</T>
            ) : null}
          </View>
          {callTypes.length ? (
            <View pointerEvents="box-none" style={{ flexDirection: "row", gap: space.sm }}>
              {callTypes.map((type) => (
                <CallPriceButton key={type} type={type} person={person} enabled={available} onPhoto />
              ))}
            </View>
          ) : null}
        </View>
      </View>
    );
  }
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${person.name}`}
        onPress={() => go(`/user/${person.id}`)}
        style={pointer}
      >
        <Row style={{ alignItems: "flex-start", gap: space.md }}>
          <Avatar person={person} size={64} square />
          <View style={{ flex: 1, gap: 4 }}>
            <T variant="headline" numberOfLines={1}>
              {person.name}, {person.age}
            </T>
            <T size={12.5} color={c.secondary} numberOfLines={1}>
              {[person.city, ...person.languages].filter(Boolean).join(" · ")}
            </T>
            <Row style={{ gap: space.sm, flexWrap: "wrap" }}>
              <StatusPill status={effectiveStatus} />
              {person.ratingAvg ? (
                <T size={12} bold color={c.text}>★ {person.ratingAvg.toFixed(1)} <T size={11} color={c.muted}>({person.ratingCount})</T></T>
              ) : null}
              {!available && person.lastSeenAt ? (
                <T size={11} color={c.muted}>Last seen {formatLastSeen(person.lastSeenAt)}</T>
              ) : null}
            </Row>
            {!available && formatUsualHours(person.usualOnlineStart, person.usualOnlineEnd) ? (
              <T size={11} color={c.muted}>{formatUsualHours(person.usualOnlineStart, person.usualOnlineEnd)}</T>
            ) : null}
          </View>
        </Row>
      </Pressable>
      {person.interests.length ? (
        <Row style={{ flexWrap: "wrap", gap: 6 }}>
          {person.interests.map((x) => (
            <Chip key={x} title={x} />
          ))}
        </Row>
      ) : null}
      {available && callTypes.length ? (
        <Row style={{ gap: space.sm }}>
          {callTypes.map((type) => (
            <CallPriceButton key={type} type={type} person={person} enabled onPhoto={false} />
          ))}
        </Row>
      ) : available && hostCapabilities ? (
        <Notice tone="info" title="Calls are paused">This Host isn’t accepting calls right now. You can still send a message.</Notice>
      ) : null}
    </Card>
  );
}

type TabItem = { name: string; icon: IconName; path: string; badge?: number };

function NavBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View pointerEvents="none" style={s.navBadge}>
      <T size={9.5} bold color="#fff">{count > 99 ? "99+" : count}</T>
    </View>
  );
}

/** Left navigation used on desktop-width screens instead of the bottom tab bar. */
function Sidebar({ tabs, active }: { tabs: TabItem[]; active?: string }) {
  const d = useDemo();
  const pathname = usePathname();
  const extra: TabItem[] = [
    { name: "Notifications", icon: "bell", path: "/notifications", badge: d.unreadNotificationCount },
    { name: "Profile", icon: "user", path: "/profile" },
  ];
  const item = (tab: TabItem) => {
    const selected = active ? active === tab.name : pathname === tab.path;
    return (
      <Pressable
        key={tab.name}
        accessibilityRole="tab"
        accessibilityLabel={tab.name}
        accessibilityState={{ selected }}
        onPress={() => router.replace(tab.path as never)}
        style={(state) => {
          const { hovered } = state as InteractionState;
          return [
            s.sideItem,
            pointer,
            { backgroundColor: selected ? c.high : hovered ? c.surface : "transparent", overflow: "hidden" },
          ];
        }}
      >
        <View>
          <Icon name={tab.icon} size={19} color={selected ? c.mint : c.secondary} />
          <NavBadge count={tab.badge ?? 0} />
        </View>
        <T size={14.5} mono={selected} color={selected ? c.mint : c.text}>{tab.name}</T>
      </Pressable>
    );
  };
  return (
    <View style={s.sidebar}>
      <Pressable accessibilityRole="button" onPress={() => router.replace("/explore" as never)} style={[s.row, pointer, { paddingHorizontal: 10, paddingBottom: space.xl }]}>
        <AasaiTalkMark size={34} />
        <T variant="headline">Aasai Talk</T>
      </Pressable>
      <View style={{ gap: 4 }}>{tabs.map(item)}</View>
      <View style={{ flex: 1 }} />
      <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: c.line, paddingTop: space.md }}>
        {extra.map(item)}
      </View>
    </View>
  );
}

/** Phone bottom navigation bar, respecting the device's safe area. */
function TabBar({ tabs, active, bottomInset }: { tabs: TabItem[]; active: string; bottomInset: number }) {
  return (
    <View style={[s.tabBar, elevation.lg, { bottom: Math.max(bottomInset, 10) }]}>
      {tabs.map((tab) => {
        const selected = active === tab.name;
        return (
          <Pressable
            key={tab.name}
            accessibilityRole="tab"
            accessibilityLabel={tab.name}
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) haptic("selection");
              router.replace(tab.path as never);
            }}
            style={[s.tab, pointer]}
          >
            <View>
              <View style={s.tabIndicator}>
                {selected && <BrandGradient />}
                <Icon name={tab.icon} color={selected ? c.ink : c.secondary} size={20} />
              </View>
              <NavBadge count={tab.badge ?? 0} />
            </View>
            <T size={11} mono={selected} color={selected ? c.mint : c.secondary}>
              {tab.name}
            </T>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Top-of-page notices on the main tabs: a newer app build, and call alerts
 * that are off on this Android phone (calls would be missed when closed).
 */
function AppNotices() {
  const auth = useAuth();
  const update = useAppUpdate();
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [alerts, setAlerts] = useState<AndroidCallAlertStatus>("unsupported");
  const [fixing, setFixing] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "android" || !auth.demoPhone) return;
    let active = true;
    const check = () => {
      void getAndroidCallAlertStatus()
        .then((status) => {
          if (active) setAlerts(status);
        })
        .catch(() => undefined);
    };
    // Give sign-in registration a moment before judging the token.
    const first = setTimeout(check, 4000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      active = false;
      clearTimeout(first);
      subscription.remove();
    };
  }, [auth.demoPhone]);
  const turnOnAlerts = async () => {
    setFixing(true);
    try {
      setAlerts(await fixAndroidCallAlerts(await auth.getIdentityToken()));
    } catch (error) {
      console.warn("Unable to turn on call alerts:", error);
    } finally {
      setFixing(false);
    }
  };
  const showUpdate = update.updateAvailable && !updateDismissed && update.release;
  const showAlerts = alerts === "off" || alerts === "blocked" || alerts === "not_registered";
  if (!showUpdate && !showAlerts) return null;
  return (
    <View style={{ gap: space.sm, marginBottom: space.sm }}>
      {showUpdate && update.release ? (
        <Notice
          tone="info"
          title="A new version of Aasai Talk is ready"
          actions={<>
            <Button title="Download update" icon="download" size="sm" onPress={() => openAppDownload(update.release!.download_url)} />
            <Button title="Later" variant="secondary" size="sm" onPress={() => setUpdateDismissed(true)} />
          </>}
        >
          {update.release.release_notes || "Update to get the latest fixes and features."}
        </Notice>
      ) : null}
      {showAlerts ? (
        <Notice
          tone="warning"
          title="Call alerts are off"
          actions={
            <Button
              title={fixing ? "Turning on…" : alerts === "blocked" ? "Open Settings" : "Turn on call alerts"}
              icon="bell"
              size="sm"
              disabled={fixing}
              onPress={() => void turnOnAlerts()}
            />
          }
        >
          {alerts === "blocked"
            ? "Notifications are blocked for Aasai Talk, so you'll miss calls while the app is closed. Turn them on in Settings."
            : "You'll miss calls while the app is closed. Turn on call alerts so your phone rings."}
        </Notice>
      ) : null}
    </View>
  );
}

/** Blocks the app when the installed build is older than the minimum allowed. */
export function UpdateRequiredGate({ children }: { children: React.ReactNode }) {
  const update = useAppUpdate();
  const d = useDemo();
  // Never cut off a call in progress; block once it has ended.
  if (!update.updateRequired || !update.release || d.active) return <>{children}</>;
  return (
    <View style={{ flex: 1, backgroundColor: c.background, alignItems: "center", justifyContent: "center", padding: space.lg, gap: space.md }}>
      <AasaiTalkMark size={56} />
      <T variant="title" style={{ textAlign: "center" }}>Please update Aasai Talk</T>
      <T color={c.secondary} style={{ textAlign: "center", maxWidth: 360 }}>
        This version is no longer supported. Download the latest version
        {update.release.latest_label ? ` (${update.release.latest_label})` : ""} to keep calling and chatting safely.
      </T>
      {update.release.release_notes ? (
        <T size={13} color={c.secondary} style={{ textAlign: "center", maxWidth: 360 }}>{update.release.release_notes}</T>
      ) : null}
      <Button title="Download update" icon="download" onPress={() => openAppDownload(update.release!.download_url)} />
    </View>
  );
}

export function Shell({
  title,
  tab,
  children,
  publicPage = false,
  immersive,
  fullscreen = false,
  footer,
  scroll = true,
  refreshing,
  onRefresh,
  scrollToEndToken,
  stickyContentHeader,
  wide = false,
  aside,
  onHostAvailabilityChange,
}: {
  title?: string;
  tab?: string;
  children: React.ReactNode;
  publicPage?: boolean;
  immersive?: boolean;
  fullscreen?: boolean;
  footer?: React.ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** @deprecated Pages no longer show a timed skeleton. Kept for compatibility. */
  skipSkeleton?: boolean;
  /** Change this value to bring a conversation to its latest message. */
  scrollToEndToken?: string;
  /** Content that remains visible above a scrolling conversation. */
  stickyContentHeader?: React.ReactNode;
  /** Let the content use the full desktop width (grids, two-pane layouts). */
  wide?: boolean;
  /** Secondary column shown beside the content on desktop (e.g. a list). */
  aside?: React.ReactNode;
  /** Called whenever the host's Online switch in the header changes or reloads. */
  onHostAvailabilityChange?: (online: boolean) => void;
}) {
  const d = useDemo();
  const auth = useAuth();
  const insets = useSafeAreaInsets();
  const { width: viewportWidth, isDesktop, isTablet } = useLayout();
  const scrollRef = useRef<ScrollView>(null);
  const isApprovedHost = d.hostStatus === "approved";
  const isHostAccount = d.profile.gender === "Female";
  const canBuyCoins = d.profile.gender === "Male" && d.paid && !isApprovedHost;
  const [hostAvailability, setHostAvailability] = useState<boolean | null>(null);
  const [hostAvailabilityBusy, setHostAvailabilityBusy] = useState(false);
  const [hostAvailabilityError, setHostAvailabilityError] = useState("");
  const showHostAvailability =
    !immersive &&
    !fullscreen &&
    !publicPage &&
    !title &&
    isApprovedHost &&
    isHostAccount;
  const availabilityRequestRef = useRef(false);
  const refreshHostAvailability = React.useCallback(async () => {
    if (!auth.demoPhone || availabilityRequestRef.current) return;
    availabilityRequestRef.current = true;
    try {
      const acceptingCalls = await fetchHostCallAvailability(
        await auth.getIdentityToken(),
      );
      setHostAvailability(acceptingCalls);
      setHostAvailabilityError("");
    } catch (error) {
      setHostAvailabilityError(
        error instanceof Error
          ? error.message
          : "Unable to load your call availability.",
      );
    } finally {
      availabilityRequestRef.current = false;
    }
  }, [auth.demoPhone, auth.getIdentityToken]);
  useEffect(() => {
    if (!showHostAvailability) {
      setHostAvailability(null);
      setHostAvailabilityError("");
      return;
    }
    void refreshHostAvailability();
    const interval = setInterval(() => void refreshHostAvailability(), 10000);
    return () => clearInterval(interval);
  }, [refreshHostAvailability, showHostAvailability]);
  const availabilityListenerRef = useRef(onHostAvailabilityChange);
  availabilityListenerRef.current = onHostAvailabilityChange;
  useEffect(() => {
    if (hostAvailability !== null) availabilityListenerRef.current?.(hostAvailability);
  }, [hostAvailability]);
  const toggleHostAvailability = async () => {
    if (hostAvailability === null) {
      await refreshHostAvailability();
      return;
    }
    if (!auth.demoPhone || hostAvailabilityBusy) return;
    const next = !hostAvailability;
    haptic("selection");
    setHostAvailabilityBusy(true);
    setHostAvailabilityError("");
    try {
      const token = await auth.getIdentityToken();
      if (next) prepareCallAudio();
      await setHostCallAvailability(token, next);
      setHostAvailability(next);
    } catch (error) {
      setHostAvailabilityError(
        error instanceof Error
          ? error.message
          : "Unable to update your call availability.",
      );
    } finally {
      setHostAvailabilityBusy(false);
    }
  };
  useEffect(() => {
    if (!scrollToEndToken) return;
    let layoutFrame = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      layoutFrame = requestAnimationFrame(() =>
        scrollRef.current?.scrollToEnd({ animated: true }),
      );
      retryTimer = setTimeout(() => {
        cancelAnimationFrame(layoutFrame);
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 120);
    });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(layoutFrame);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [scrollToEndToken]);
  useEffect(() => {
    // Keep a conversation's composer and newest message visible when the
    // software keyboard reduces the available screen height.
    if (!scrollToEndToken) return;
    const event = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const subscription = Keyboard.addListener(event, () => {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    });
    return () => subscription.remove();
  }, [scrollToEndToken]);
  const compact = viewportWidth < 380;
  const tabs: TabItem[] = [
    { name: isHostAccount ? "Dashboard" : "Explore", icon: isHostAccount ? "grid" : "compass", path: "/explore" },
    ...(isHostAccount && isApprovedHost
      ? [{ name: "Explore", icon: "compass", path: "/host/explore" } as TabItem]
      : []),
    ...(!isHostAccount || isApprovedHost ? [{ name: "Calls", icon: "phone", path: "/calls" } as TabItem] : []),
    { name: "Messages", icon: "message-square", path: "/messages", badge: d.unreadMessageCount },
    ...(canBuyCoins ? [{ name: "Wallet", icon: "credit-card", path: "/wallet" } as TabItem] : []),
  ];
  const signedIn = Boolean(auth.authenticated && auth.demoPhone);
  const showSidebar = isDesktop && !fullscreen && !immersive && !publicPage && signedIn && Boolean(tab || title);
  const showTabBar = Boolean(tab) && !showSidebar;
  const contentMaxWidth = fullscreen ? undefined : wide ? 1180 : isTablet ? 760 : undefined;
  // The tab bar floats above the bottom edge: its height plus the gap below.
  const tabBarHeight = 66 + Math.max(insets.bottom, 10);
  const safeChildren = React.Children.toArray(children).filter(
    (child) => typeof child !== "string",
  );
  const background = fullscreen ? c.night : c.background;

  const header = !fullscreen && (
    <View style={[s.header, showSidebar && { paddingHorizontal: space.xl, minHeight: 72 }]}>
      <View style={[s.headerInner, contentMaxWidth ? { maxWidth: contentMaxWidth } : null]}>
        {title ? (
          <>
            {!publicPage && (
              <IconButton
                plain
                icon="arrow-left"
                label="Go back"
                onPress={() =>
                  back(title === "Create your profile" ? "/auth/login" : "/explore")
                }
              />
            )}
            <T variant="headline" numberOfLines={1} style={{ flex: 1 }}>
              {title}
            </T>
          </>
        ) : showSidebar ? (
          <T variant="title" numberOfLines={1} style={{ flex: 1 }}>
            {tab ?? "Aasai Talk"}
          </T>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => go("/explore")}
            style={[s.row, pointer, { flex: 1 }]}
          >
            <AasaiTalkMark size={30} />
            <T variant="headline" numberOfLines={1} style={{ flexShrink: 1 }}>
              Aasai Talk
            </T>
          </Pressable>
        )}
        {!immersive && !publicPage && (
          <>
            {canBuyCoins && !title && (
              <Pressable
                onPress={() => go("/wallet")}
                style={[s.balance, pointer, { paddingHorizontal: compact ? 9 : 12 }]}
                accessibilityLabel={`Open wallet. Available balance: ${coins(d.balance)}`}
              >
                <CoinStack size={compact ? 14 : 16} />
                <T mono size={compact ? 12 : 13}>
                  {d.balance.toLocaleString("en-IN")}
                </T>
              </Pressable>
            )}
            {showHostAvailability && (
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel={
                  hostAvailability === null
                    ? "Host call availability is being checked"
                    : `Host calls ${hostAvailability ? "online" : "offline"}`
                }
                accessibilityState={{
                  disabled: hostAvailabilityBusy,
                  checked: hostAvailability === true,
                }}
                disabled={hostAvailabilityBusy}
                onPress={() => void toggleHostAvailability()}
                style={[
                  s.availability,
                  pointer,
                  {
                    borderColor: hostAvailability ? "#a8ddc1" : c.line,
                    backgroundColor: hostAvailability ? c.successSurface : c.low,
                    opacity: hostAvailabilityBusy ? 0.6 : 1,
                  },
                ]}
              >
                <T mono size={12} color={hostAvailability ? c.success : c.secondary}>
                  {hostAvailabilityBusy
                    ? "Updating"
                    : hostAvailability === null
                      ? "Checking"
                      : hostAvailability
                        ? "Online"
                        : "Offline"}
                </T>
                <View style={[s.switchTrack, { backgroundColor: hostAvailability ? c.success : c.highest }]}>
                  <View style={[s.switchThumb, { alignSelf: hostAvailability ? "flex-end" : "flex-start" }]} />
                </View>
              </Pressable>
            )}
            {!title && !showSidebar && (
              <View>
                <IconButton plain icon="bell" label="Notifications" onPress={() => go("/notifications")} />
                <NavBadge count={d.unreadNotificationCount} />
              </View>
            )}
            {!showSidebar && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="My profile"
                onPress={() => go("/profile")}
                style={[pointer, { padding: 2 }]}
              >
                <Avatar size={34} />
              </Pressable>
            )}
          </>
        )}
      </View>
    </View>
  );

  const body = (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: background }}>
      {header}
      {showHostAvailability && hostAvailabilityError ? (
        <View style={[s.centered, { paddingHorizontal: space.lg, paddingTop: space.sm, maxWidth: contentMaxWidth }]}>
          <Notice error>{hostAvailabilityError}</Notice>
        </View>
      ) : null}
      {tab && !immersive && !publicPage && Platform.OS === "android" ? (
        <View style={[s.centered, { paddingHorizontal: space.lg, paddingTop: space.sm, maxWidth: contentMaxWidth }]}>
          <AppNotices />
        </View>
      ) : null}
      {d.active && !immersive && !publicPage && (
        <Pressable
          onPress={() =>
            go(
              `/calls/${d.active!.type}/${d.active!.person}${d.active!.status === "Connected" ? `?session=${d.active!.id}` : ""}`,
            )
          }
          style={[s.ongoing, pointer, contentMaxWidth ? { maxWidth: contentMaxWidth - 32, alignSelf: "center", width: "100%" } : null]}
        >
          <View style={s.ongoingDot} />
          <T size={13} mono color={c.success} style={{ flex: 1 }} numberOfLines={1}>
            {personFor(d.active.person).name} ·{" "}
            {d.profile.gender !== "Male" || d.active.incoming
              ? duration(d.active.seconds)
              : talkTime(
                  Math.max(0, (d.active.availableSeconds ?? 0) - d.active.seconds),
                )}
          </T>
          <T size={12} bold color={c.success}>Return to call</T>
          <Icon name="chevron-right" size={16} color={c.success} />
        </Pressable>
      )}
      {stickyContentHeader && (
        <View style={s.sticky}>
          <View style={[s.centered, { maxWidth: contentMaxWidth }]}>{stickyContentHeader}</View>
        </View>
      )}
      {scroll ? (
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1, minHeight: 0 }}
          onContentSizeChange={() => {
            if (scrollToEndToken) {
              requestAnimationFrame(() =>
                scrollRef.current?.scrollToEnd({ animated: true }),
              );
            }
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={Boolean(refreshing)}
                onRefresh={onRefresh}
                tintColor={c.mint}
                colors={[c.mint]}
              />
            ) : undefined
          }
          contentContainerStyle={[
            s.content,
            showSidebar && { paddingHorizontal: space.xl, paddingTop: space.xl },
            { flexGrow: 1, paddingBottom: showTabBar ? tabBarHeight + space.lg : space.xl },
          ]}
        >
          <View style={[s.centered, { gap: space.md, flexGrow: 1, maxWidth: contentMaxWidth }]}>
            {safeChildren}
          </View>
        </ScrollView>
      ) : (
        <View
          style={[
            fullscreen ? { flex: 1, minHeight: 0 } : s.content,
            { flex: 1 },
            showTabBar && { paddingBottom: tabBarHeight },
          ]}
        >
          <View style={[s.centered, { flex: 1, minHeight: 0, gap: space.md, maxWidth: contentMaxWidth }]}>
            {safeChildren}
          </View>
        </View>
      )}
      {footer && (
        <View
          style={
            fullscreen
              ? [s.immersiveFooter, { paddingBottom: Math.max(insets.bottom, space.lg) }]
              : [s.footer, { paddingBottom: Math.max(insets.bottom, space.lg) }]
          }
        >
          {fullscreen && <GradientFill spec={gradients.callFooterShade} />}
          <View style={[s.centered, { maxWidth: fullscreen ? undefined : contentMaxWidth }]}>{footer}</View>
        </View>
      )}
      {showTabBar && <TabBar tabs={tabs} active={tab!} bottomInset={insets.bottom} />}
    </View>
  );

  return (
    <SafeAreaView
      edges={showTabBar || footer ? ["top", "left", "right"] : ["top", "left", "right", "bottom"]}
      style={[s.safe, { backgroundColor: background }]}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {showSidebar ? (
          <View style={{ flex: 1, flexDirection: "row" }}>
            <Sidebar tabs={tabs} active={tab} />
            {aside ? <View style={s.aside}>{aside}</View> : null}
            {body}
          </View>
        ) : (
          body
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export const s = StyleSheet.create({
  safe: { flex: 1, minHeight: 0, backgroundColor: c.background },
  centered: { width: "100%", alignSelf: "center" },
  header: {
    minHeight: 60,
    paddingHorizontal: space.lg,
    backgroundColor: c.background,
    justifyContent: "center",
  },
  headerInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    alignSelf: "center",
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  content: { padding: space.lg, gap: space.md },
  card: {
    backgroundColor: c.low,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: c.line,
    padding: space.lg,
    gap: space.md,
    ...elevation.sm,
  },
  group: {
    backgroundColor: c.low,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: c.line,
    overflow: "hidden",
  },
  divider: { height: 1, backgroundColor: c.divider, marginLeft: 62 },
  button: {
    overflow: "hidden",
    minHeight: 50,
    borderRadius: radius.md,
    paddingHorizontal: 18,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  iconButton: {
    width: touch,
    height: touch,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.low,
    borderWidth: 1,
    borderColor: c.line,
  },
  chip: {
    overflow: "hidden",
    paddingVertical: 4,
    borderRadius: radius.pill,
    justifyContent: "center",
    alignItems: "center",
  },
  inputWrap: {
    flexDirection: "row",
    borderWidth: 1.5,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  prefix: {
    alignSelf: "stretch",
    justifyContent: "center",
    paddingHorizontal: 14,
    borderRightWidth: 1,
    borderRightColor: c.line,
    backgroundColor: c.high,
  },
  input: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: c.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  setting: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: 60,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: c.line,
  },
  settingIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 24,
    backgroundColor: c.high,
    alignItems: "center",
    justifyContent: "center",
  },
  balance: {
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    backgroundColor: c.low,
    borderWidth: 1,
    borderColor: "#f6e3a8",
    borderRadius: radius.pill,
    minHeight: 36,
  },
  availability: {
    minHeight: 36,
    paddingLeft: 12,
    paddingRight: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  switchTrack: { width: 34, height: 22, borderRadius: 11, padding: 3, justifyContent: "center" },
  switchThumb: { width: 16, height: 16, borderRadius: 8, backgroundColor: "#ffffff" },
  photoCard: {
    width: "100%",
    aspectRatio: 3 / 4,
    borderRadius: 24,
    overflow: "hidden",
    backgroundColor: c.plum,
    justifyContent: "flex-end",
  },
  tabBar: {
    position: "absolute",
    left: space.md,
    right: space.md,
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: space.xs,
    backgroundColor: c.low,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: c.line,
    maxWidth: 560,
    alignSelf: "center",
  },
  tab: {
    flex: 1,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  tabIndicator: {
    width: 52,
    height: 30,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  navBadge: {
    position: "absolute",
    top: -2,
    right: 6,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: c.mint,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: c.low,
  },
  sidebar: {
    width: 248,
    paddingHorizontal: space.md,
    paddingVertical: space.xl,
    borderRightWidth: 1,
    borderRightColor: c.line,
    backgroundColor: c.low,
  },
  aside: {
    width: 340,
    borderRightWidth: 1,
    borderRightColor: c.line,
    backgroundColor: c.background,
  },
  sideItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: 46,
    paddingHorizontal: 12,
    borderRadius: radius.md,
  },
  ongoing: {
    marginHorizontal: space.lg,
    marginTop: space.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: c.successSurface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "#c7ebda",
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  ongoingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.success },
  sticky: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    backgroundColor: c.background,
    borderBottomWidth: 1,
    borderBottomColor: c.line,
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: c.background,
    borderTopWidth: 1,
    borderTopColor: c.line,
  },
  immersiveFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.md,
    paddingTop: 40,
    backgroundColor: "transparent",
  },
});
