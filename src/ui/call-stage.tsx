import { useEffect, useState, type ReactNode } from "react";
import { Animated, Image, Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { Avatar, haptic, Icon, type IconName, T } from "./components";
import { colors as c, cssGradient } from "./theme";

type StagePerson = { id: string; name: string; photo?: string; color?: string };

const glass = "rgba(255,255,255,0.14)";
const glassBorder = "rgba(255,255,255,0.18)";

/** Round call control with a caption, for the dark in-call screens. */
export function CallControl({
  icon,
  label,
  onPress,
  selected = false,
  danger = false,
  disabled = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  /** Toggled state (muted, speaker on, camera off): shown as a light button. */
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const size = danger ? 64 : 56;
  return (
    <View style={{ alignItems: "center", gap: 7, minWidth: 64 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected, disabled }}
        disabled={disabled}
        onPress={() => {
          haptic(danger ? "warning" : "light");
          onPress();
        }}
        style={({ pressed }) => ({
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: danger ? "#e5484d" : selected ? "#ffffff" : glass,
          borderWidth: danger || selected ? 0 : 1,
          borderColor: glassBorder,
          opacity: disabled ? 0.45 : 1,
          transform: [{ scale: pressed ? 0.92 : 1 }],
          ...(Platform.OS === "web" ? ({ cursor: "pointer", backdropFilter: "blur(14px)" } as ViewStyle) : null),
        })}
      >
        <Icon name={icon} size={danger ? 26 : 22} color={selected && !danger ? c.night : "#ffffff"} />
      </Pressable>
      <T size={11} color="rgba(255,255,255,0.82)" numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

/** Row of call controls. */
export function CallControls({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        width: "100%",
        maxWidth: 520,
        alignSelf: "center",
        flexDirection: "row",
        alignItems: "flex-start",
        justifyContent: "space-evenly",
        paddingTop: 8,
      }}
    >
      {children}
    </View>
  );
}

const networkLabel: Record<string, string> = {
  excellent: "Excellent",
  good: "Good",
  poor: "Weak",
  disconnected: "No signal",
};

function SignalBars({ quality }: { quality: string }) {
  const level = quality === "excellent" ? 4 : quality === "good" ? 3 : quality === "poor" ? 1 : 0;
  const color = level >= 3 ? "#5ee3a1" : level === 1 ? "#ffc85c" : "#ff8a8a";
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 12 }}>
      {[4, 7, 10, 12].map((height, index) => (
        <View
          key={height}
          style={{
            width: 3,
            height,
            borderRadius: 1.5,
            backgroundColor: index < level ? color : "rgba(255,255,255,0.3)",
          }}
        />
      ))}
    </View>
  );
}

/** Small translucent pill used on the call screens. */
function Pill({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        paddingHorizontal: 12,
        height: 34,
        borderRadius: 17,
        backgroundColor: "rgba(0,0,0,0.32)",
        borderWidth: 1,
        borderColor: glassBorder,
      }}
    >
      {children}
    </View>
  );
}

/** Timer, network and safety controls shown at the top of a connected call. */
export function CallTopBar({
  person,
  showPerson,
  label,
  timer,
  network,
  onSafety,
}: {
  person: StagePerson;
  /** Show the person's avatar and name (video calls). */
  showPerson: boolean;
  label: string;
  timer: string;
  network: string;
  onSafety: () => void;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[
        {
          position: "absolute",
          zIndex: 4,
          top: 0,
          left: 0,
          right: 0,
          paddingHorizontal: 16,
          paddingTop: 14,
          paddingBottom: 28,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        },
        cssGradient("linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 100%)"),
      ]}
    >
      {showPerson ? (
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ borderRadius: 22, borderWidth: 2, borderColor: "rgba(255,255,255,0.6)" }}>
            <Avatar person={person as never} size={40} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T size={16} bold color="#ffffff" numberOfLines={1}>
              {person.name}
            </T>
            <T size={12} color="rgba(255,255,255,0.78)" numberOfLines={1}>
              {label}
            </T>
          </View>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Pill>
            <Icon name="phone" size={13} color="#ffffff" />
            <T size={12} bold color="#ffffff">{label}</T>
          </Pill>
        </View>
      )}
      <Pill>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#ff5a5f" }} />
        <T mono size={13} bold color="#ffffff">{timer}</T>
        {network !== "unknown" ? <SignalBars quality={network} /> : null}
      </Pill>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Safety options"
        onPress={onSafety}
        hitSlop={6}
        style={({ pressed }) => ({
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.32)",
          borderWidth: 1,
          borderColor: glassBorder,
        })}
      >
        <Icon name="shield" size={17} color="#ffffff" />
      </Pressable>
    </View>
  );
}

/** Full-screen audio call: blurred photo backdrop, breathing avatar, name and status. */
export function AudioCallStage({
  person,
  status,
  network,
  speaking,
  children,
}: {
  person: StagePerson;
  status: string;
  network: string;
  /** Animate the rings while the call is live. */
  speaking: boolean;
  /** Media element and in-call prompts. */
  children?: ReactNode;
}) {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!speaking) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1600, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1600, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, speaking]);
  const avatarSize = 148;
  const ring = (extra: number, from: number, to: number) => ({
    position: "absolute" as const,
    width: avatarSize + extra,
    height: avatarSize + extra,
    borderRadius: (avatarSize + extra) / 2,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [from, to] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.06] }) }],
  });
  return (
    <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
      {person.photo ? (
        <Image
          source={{ uri: person.photo }}
          blurRadius={Platform.OS === "web" ? 0 : 40}
          resizeMode="cover"
          style={[
            StyleSheet.absoluteFill,
            { opacity: 0.55 },
            Platform.OS === "web" ? ({ filter: "blur(36px)", transform: [{ scale: 1.2 }] } as never) : null,
          ]}
        />
      ) : null}
      <View
        style={[
          StyleSheet.absoluteFill,
          cssGradient("linear-gradient(180deg, rgba(40,18,33,0.72) 0%, rgba(18,10,16,0.9) 55%, #0c080b 100%)"),
        ]}
      />
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, paddingTop: 70, paddingBottom: 150, gap: 18 }}>
        <View style={{ width: avatarSize + 96, height: avatarSize + 96, alignItems: "center", justifyContent: "center" }}>
          <Animated.View style={ring(96, 0.35, 0.9)} />
          <Animated.View style={ring(48, 0.6, 1)} />
          <View style={{ borderRadius: avatarSize, borderWidth: 3, borderColor: "rgba(255,255,255,0.85)" }}>
            <Avatar person={person as never} size={avatarSize} />
          </View>
        </View>
        <View style={{ alignItems: "center", gap: 6, maxWidth: "100%" }}>
          <T size={28} bold color="#ffffff" numberOfLines={1} style={{ letterSpacing: -0.4 }}>
            {person.name}
          </T>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            {network !== "unknown" ? <SignalBars quality={network} /> : null}
            <T size={14} color="rgba(255,255,255,0.8)" numberOfLines={1}>
              {network !== "unknown" ? `${status} · ${networkLabel[network] ?? network} network` : status}
            </T>
          </View>
        </View>
        {children}
      </View>
    </View>
  );
}
