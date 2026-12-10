import {
  askToKeepCallAlertsRunning,
  endAndroidCallUi,
  requestCallMediaPermissionsOnce,
  subscribeToAndroidCallActions,
} from "@/data/android-incoming-calls";
import { reportScreenError, uploadLastCrashReport } from "@/data/crash-reports";
import { AuthProvider, useAuth } from "@/data/auth";
import {
  chargePhoneCallMinute,
  settlePhoneCall,
  subscribeToIncomingCalls,
  subscribeToPhoneCallState,
  updatePhoneCall,
} from "@/data/call-sessions";
import { cancelNativeIncomingCall, startCallSound, stopCallSound } from "@/data/call-sounds";
import { fetchHostCurrentSlabs } from "@/data/host-metrics";
import {
  sendPresenceHeartbeat,
  acknowledgeIncomingCall,
} from "@/data/host-presence";
import {
  ensureAndroidCallAlerts,
  fetchAndroidIncomingCallDetails,
  sendPushEvent,
} from "@/data/push-notifications";
import { SampleWorkspaceProvider } from "@/data/sample-workspace";
import { fetchPhoneWalletBalance } from "@/data/wallet";
import { LanguageProvider } from "@/ui/language";
import { DemoProvider, people, useDemo } from "@/ui/store";
import { CallFeedbackPrompt } from "@/ui/call-feedback";
import { UpdateRequiredGate } from "@/ui/components";
import { colors, elevation, fonts, radius } from "@/ui/theme";
import { GradientFill, gradients } from "@/ui/gradient";
import { Feather } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Figtree_400Regular, Figtree_600SemiBold, Figtree_700Bold, Figtree_800ExtraBold, useFonts } from "@expo-google-fonts/figtree";
import type { NotificationResponse } from "expo-notifications";
import { router, Stack, usePathname, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, AppState, Platform, Pressable, Text, View } from "react-native";

const phoneCallId = (value: string) => /^[0-9a-f-]{36}$/.test(value);

function IncomingMessageBanner() {
  const { incomingMessageNotice, dismissIncomingMessageNotice, unreadMessageCount } = useDemo();
  const translateY = useRef(new Animated.Value(-180)).current;
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!incomingMessageNotice) return;
    translateY.setValue(-180);
    Animated.spring(translateY, { toValue: 0, useNativeDriver: true, damping: 18, stiffness: 220 }).start();
    const timer = setTimeout(() => {
      Animated.timing(translateY, { toValue: -180, duration: 180, useNativeDriver: true })
        .start(({ finished }) => { if (finished) dismissIncomingMessageNotice(); });
    }, 5500);
    return () => clearTimeout(timer);
  }, [dismissIncomingMessageNotice, incomingMessageNotice?.id, translateY]);

  if (!incomingMessageNotice) return null;
  const senderId = `phone_${incomingMessageNotice.senderPhone.replace(/^\+/, "")}`;
  const sender = people.find((person) => person.id === senderId);
  const name = sender?.name || "New message";
  const initials = name.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const openChat = () => {
    dismissIncomingMessageNotice();
    router.push(`/chat/${senderId}` as never);
  };
  return (
    <Animated.View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 8, left: 12, right: 12, zIndex: 1000, alignItems: "center", transform: [{ translateY }] }}>
      <View style={[{ width: "100%", maxWidth: 440, backgroundColor: colors.low, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: 12, flexDirection: "row", alignItems: "center", gap: 10 }, elevation.lg]}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open message from ${name}`} onPress={openChat} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
            <GradientFill spec={gradients.brand} />
            <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 14 }}>{initials}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: colors.text, fontSize: 14, fontFamily: fonts.bold }} numberOfLines={1}>{name}</Text>
            <Text style={{ color: colors.secondary, fontSize: 13, fontFamily: fonts.regular }} numberOfLines={1}>{incomingMessageNotice.text}</Text>
            <Text style={{ color: colors.mint, fontSize: 11, fontFamily: fonts.medium }}>Tap to reply{unreadMessageCount > 1 ? ` · ${unreadMessageCount} unread` : ""}</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss message notification"
          onPress={dismissIncomingMessageNotice}
          hitSlop={10}
          style={{ padding: 6 }}
        >
          <Feather name="x" size={18} color={colors.secondary} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

if (Platform.OS === "web" && typeof document !== "undefined" && !document.getElementById("aasai-web-styles")) {
  // Desktop-web polish: visible keyboard focus, slim scrollbars and brand
  // text selection. Mouse clicks do not show the focus ring.
  const style = document.createElement("style");
  style.id = "aasai-web-styles";
  style.textContent = `
    html, body { background: ${colors.background}; -webkit-font-smoothing: antialiased; }
    *:focus { outline: none; }
    *:focus-visible { outline: 2px solid ${colors.mint}; outline-offset: 2px; border-radius: 10px; }
    ::selection { background: ${colors.high}; color: ${colors.text}; }
    * { scrollbar-width: thin; scrollbar-color: ${colors.highest} transparent; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-thumb { background: ${colors.highest}; border-radius: 8px; }
    ::-webkit-scrollbar-track { background: transparent; }
  `;
  document.head.appendChild(style);
}

if (Platform.OS !== "web") {
  const Notifications = require("expo-notifications") as typeof import("expo-notifications");
  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const foreground = AppState.currentState === "active";
      return {
        shouldShowBanner: !foreground,
        shouldShowList: !foreground,
        shouldPlaySound: !foreground,
        shouldSetBadge: false,
      };
    },
  });
}

/** Keeps a phone call authoritative even while its screen is not mounted. */
function ActiveCallLifecycle() {
  const { active, balance, profile, setActive, setBalance, setCalls, refreshWalletBalance } =
    useDemo();
  const { demoPhone, getIdentityToken } = useAuth();
  const activeRef = useRef(active);
  const chargedMinuteRef = useRef({ callId: "", minute: 0 });
  const chargingRef = useRef(false);
  const autoEndingRef = useRef("");
  activeRef.current = active;

  const finishFromServer = (status: string) => {
    const current = activeRef.current;
    if (!current) return;
    if (current.incoming) endAndroidCallUi(current.id);
    setCalls((history) => [
      {
        ...current,
        status: `${status.slice(0, 1).toUpperCase()}${status.slice(1)}`,
      },
      ...history.filter((call) => call.id !== current.id),
    ]);
    setActive((value) => (value?.id === current.id ? null : value));
    void refreshWalletBalance().catch((error) =>
      console.error("Failed to refresh wallet after call ended:", error),
    );
  };

  useEffect(() => {
    if (!active || !demoPhone || !phoneCallId(active.id)) return;
    return subscribeToPhoneCallState(
      active.id,
      demoPhone,
      ({ status, callType, videoUpgradeRequestedBy, remainingCoins }) => {
        const previous = activeRef.current;
        if (previous?.id === active.id && previous.type !== callType) {
          setActive((current) =>
            current?.id === active.id
              ? { ...current, type: callType }
              : current,
          );
          if (
            profile.gender === "Male" &&
            callType === "video" &&
            previous.person.startsWith("phone_")
          ) {
            const hostPhone = `+${previous.person.slice("phone_".length)}`;
            void Promise.all([
              fetchHostCurrentSlabs(hostPhone),
              typeof remainingCoins === "number"
                ? Promise.resolve(remainingCoins)
                : fetchPhoneWalletBalance(demoPhone),
            ])
              .then(([slabs, currentBalance]) => {
                const rate = slabs.find((slab) => slab.call_type === "VIDEO");
                if (!rate) return;
                setBalance(currentBalance);
                const coinsPerMinute = Math.ceil(
                  rate.diamonds_per_minute * rate.coins_per_diamond,
                );
                setActive((current) => {
                  if (current?.id === active.id) current = { ...current, coinsPerMinute };
                  if (
                    !current ||
                    current.id !== active.id ||
                    profile.gender !== "Male" ||
                    current.type !== "video"
                  )
                    return current;
                  const remainder = 60 - (current.seconds % 60);
                  return {
                    ...current,
                    availableSeconds:
                      current.seconds +
                      remainder +
                      Math.floor(currentBalance / coinsPerMinute) * 60,
                  };
                });
              })
              .catch((error) =>
                console.error("Failed to recalculate video talk time:", error),
              );
          }
        }
        if (status === "connected") {
          setActive((current) =>
            current?.id === active.id
              ? {
                  ...current,
                  status: "Connected",
                  type: callType,
                  videoUpgradeRequestedBy,
                }
              : current,
          );
        } else if (status === "ringing") {
          setActive((current) =>
            current?.id === active.id
              ? { ...current, videoUpgradeRequestedBy }
              : current,
          );
        } else {
          finishFromServer(status);
        }
      },
    );
  }, [active?.id, demoPhone, profile.gender, refreshWalletBalance, setActive]);

  useEffect(() => {
    if (
      !active ||
      profile.gender !== "Male" ||
      active.status !== "Connected" ||
      !demoPhone ||
      !phoneCallId(active.id)
    )
      return;
    if (
      active.availableSeconds !== undefined &&
      active.seconds >= active.availableSeconds
    )
      return;
    if (chargedMinuteRef.current.callId !== active.id)
      chargedMinuteRef.current = { callId: active.id, minute: 0 };
    // Billing is prepaid by started minute: minute 1 at connection, minute 2
    // at 01:00, and so on. The server enforces the same boundary.
    const startedMinute = Math.floor(active.seconds / 60) + 1;
    const nextMinute = chargedMinuteRef.current.minute + 1;
    if (startedMinute < nextMinute || chargingRef.current) return;
    chargingRef.current = true;
    void chargePhoneCallMinute(active.id, demoPhone, nextMinute)
      .then(async (result) => {
        if (result.charged && !result.responseInvalid) {
          chargedMinuteRef.current = { callId: active.id, minute: nextMinute };
          if (typeof result.remaining_coins === "number")
            setBalance(result.remaining_coins);
          if (nextMinute === 1) {
            void getIdentityToken()
              .then((idToken) => sendPushEvent(idToken, "wallet", active.id, "call"))
              .catch((error) => console.warn("Unable to send wallet activity push:", error));
          }
          return;
        }
        if (!result.responseInvalid && result.insufficient_balance) {
          await updatePhoneCall(active.id, demoPhone, "ended", active.seconds);
          const settlement = await settlePhoneCall(active.id, demoPhone);
          await refreshWalletBalance();
          finishFromServer("ended");
          if (settlement.coins_charged >= 0) {
            // The next wallet refresh is authoritative after final settlement.
            console.info("Call ended for insufficient balance.");
          }
        }
      })
      .catch((error) =>
        console.error("Failed to charge started call minute:", error),
      )
      .finally(() => {
        chargingRef.current = false;
      });
  }, [
    active?.availableSeconds,
    active?.id,
    active?.incoming,
    active?.seconds,
    active?.status,
    demoPhone,
    profile.gender,
    refreshWalletBalance,
    setBalance,
  ]);

  // Coins added during a call (top-up from the wallet) extend the talk time:
  // minutes already paid plus every whole minute the balance now covers.
  // It only ever grows, so a refresh racing a minute charge can't cut it.
  useEffect(() => {
    if (
      !active ||
      profile.gender !== "Male" ||
      active.incoming ||
      active.status !== "Connected" ||
      !active.coinsPerMinute ||
      active.availableSeconds === undefined
    )
      return;
    const paidMinutes =
      chargedMinuteRef.current.callId === active.id ? chargedMinuteRef.current.minute : 0;
    const budget = paidMinutes * 60 + Math.floor(balance / active.coinsPerMinute) * 60;
    if (budget > active.availableSeconds)
      setActive((current) =>
        current?.id === active.id && (current.availableSeconds ?? 0) < budget
          ? { ...current, availableSeconds: budget }
          : current,
      );
  }, [active?.availableSeconds, active?.coinsPerMinute, active?.id, active?.incoming, active?.status, balance, profile.gender, setActive]);

  useEffect(() => {
    if (
      !active ||
      profile.gender !== "Male" ||
      active.status !== "Connected" ||
      !demoPhone ||
      !phoneCallId(active.id) ||
      active.availableSeconds === undefined ||
      active.seconds < active.availableSeconds ||
      autoEndingRef.current === active.id
    )
      return;
    autoEndingRef.current = active.id;
    void (async () => {
      try {
        await updatePhoneCall(active.id, demoPhone, "ended", active.seconds);
        await settlePhoneCall(active.id, demoPhone);
        await refreshWalletBalance();
      } catch (error) {
        console.error("Failed to end call after its talk-time budget:", error);
      } finally {
        finishFromServer("ended");
      }
    })();
  }, [
    active?.availableSeconds,
    active?.id,
    active?.incoming,
    active?.seconds,
    active?.status,
    demoPhone,
    profile.gender,
    refreshWalletBalance,
  ]);

  return null;
}

function PresenceLifecycle() {
  const { demoPhone, getIdentityToken, authenticated, loading } = useAuth();

  useEffect(() => {
    if (loading || !authenticated || !demoPhone) return;
    let mounted = true;
    let heartbeatPending = false;
    const heartbeat = async () => {
      if (
        !mounted ||
        heartbeatPending ||
        (Platform.OS !== "web" && (AppState.currentState === "background" ||
        AppState.currentState === "inactive"))
      )
        return;
      heartbeatPending = true;
      try {
        await sendPresenceHeartbeat(await getIdentityToken());
      } catch (error) {
        if (mounted) console.warn("Unable to refresh online presence:", error);
      } finally {
        heartbeatPending = false;
      }
    };
    void heartbeat();
    const interval = setInterval(() => void heartbeat(), 30000);
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void heartbeat();
    });
    const resumeHeartbeat = () => {
      if (document.visibilityState === "visible") void heartbeat();
    };
    if (Platform.OS === "web") {
      window.addEventListener("focus", resumeHeartbeat);
      window.addEventListener("pageshow", resumeHeartbeat);
      window.addEventListener("online", resumeHeartbeat);
      document.addEventListener("visibilitychange", resumeHeartbeat);
    }
    return () => {
      mounted = false;
      clearInterval(interval);
      listener.remove();
      if (Platform.OS === "web") {
        window.removeEventListener("focus", resumeHeartbeat);
        window.removeEventListener("pageshow", resumeHeartbeat);
        window.removeEventListener("online", resumeHeartbeat);
        document.removeEventListener("visibilitychange", resumeHeartbeat);
      }
    };
  }, [
    authenticated,
    demoPhone,
    getIdentityToken,
    loading,
  ]);

  return null;
}

function AppNavigator() {
  const {
    demoPhone,
    demoProfileComplete,
    loading,
    authenticated,
    getIdentityToken,
    signOut,
  } = useAuth();
  const { identityLoading, identityLoadError, accountLocked, retryIdentityLoad } = useDemo();
  const pathname = usePathname();
  const incomingSessionRef = useRef("");
  const incomingSoundKeyRef = useRef("");
  const stopIncomingStatusRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const loginRoute = pathname === "/auth/login";
    const onboardingRoute = pathname === "/auth" || pathname.startsWith("/auth/");
    const publicRoute =
      pathname === "/settings/delete-account" ||
      pathname === "/settings/policies" ||
      pathname.startsWith("/settings/policies/");
    if (
      loading ||
      identityLoading ||
      identityLoadError ||
      !authenticated ||
      !demoPhone ||
      publicRoute
    )
      return;
    if (loginRoute) {
      router.replace(demoProfileComplete ? "/explore" : "/auth/create-profile");
      return;
    }
    if (demoProfileComplete || onboardingRoute) return;
    router.replace("/auth/create-profile");
  }, [
    authenticated,
    demoPhone,
    demoProfileComplete,
    identityLoadError,
    identityLoading,
    loading,
    pathname,
  ]);
  useEffect(() => {
    if (Platform.OS === "web" || loading || !authenticated) return;
    const Notifications = require("expo-notifications") as typeof import("expo-notifications");
    let mounted = true;
    const openNotificationRoute = (response: NotificationResponse | null) => {
      const route = response?.notification.request.content.data?.route;
      if (typeof route !== "string" || !/^\/(calls|chat|wallet|notifications|user)(\/|\?|$)/.test(route)) return;
      router.push(route as never);
    };
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (mounted) openNotificationRoute(response);
    });
    const subscription = Notifications.addNotificationResponseReceivedListener(openNotificationRoute);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [authenticated, loading]);
  useEffect(() => {
    // Send the report of an earlier crash as soon as the person is signed
    // in, without waiting for the account to load: a crash while loading
    // must be reported too.
    if (Platform.OS !== "android" || loading || !authenticated || !demoPhone) return;
    void getIdentityToken()
      .then((token) => uploadLastCrashReport(token))
      .catch(() => undefined);
  }, [authenticated, demoPhone, getIdentityToken, loading]);
  useEffect(() => {
    // Register every signed-in Android device for background call alerts, so
    // a host's phone rings even when Aasai Talk is closed. Runs on each app
    // start to keep the device token current on the server.
    if (
      Platform.OS !== "android" ||
      loading ||
      identityLoading ||
      identityLoadError ||
      !authenticated ||
      !demoPhone
    )
      return;
    void getIdentityToken()
      .then(async (token) => {
        await ensureAndroidCallAlerts(token).catch((error: unknown) =>
          console.warn("Unable to register Android call alerts:", error),
        );
        await requestCallMediaPermissionsOnce().catch((error: unknown) =>
          console.warn("Unable to ask for call permissions:", error),
        );
        await askToKeepCallAlertsRunning().catch((error: unknown) =>
          console.warn("Unable to ask about battery saver:", error),
        );
      })
      .catch((error: unknown) => {
        console.warn("Unable to register Android call alerts:", error);
      });
  }, [authenticated, demoPhone, getIdentityToken, identityLoadError, identityLoading, loading]);
  useEffect(() => {
    // Wait until the account is loaded: before that the app's screens are
    // not shown yet, so opening the call screen would be lost. The first
    // check right after loading still finds a call that is already ringing.
    if (loading || identityLoading || !authenticated || !demoPhone) return;
    const acknowledgeVisibleCall = () => {
      const visible = Platform.OS === "web" ? document.visibilityState === "visible" : AppState.currentState === "active";
      if (!visible || !incomingSessionRef.current) return;
      const callId = incomingSessionRef.current;
      void getIdentityToken().then((token) => acknowledgeIncomingCall(token, callId))
        .catch((error) => console.warn("Unable to confirm incoming call receipt:", error));
    };
    const resume = AppState.addEventListener("change", acknowledgeVisibleCall);
    if (Platform.OS === "web") document.addEventListener("visibilitychange", acknowledgeVisibleCall);
    const unsubscribe = subscribeToIncomingCalls(demoPhone, (call) => {
      if (incomingSessionRef.current === call.id) return;
      if (incomingSoundKeyRef.current) {
        void stopCallSound(incomingSoundKeyRef.current);
      }
      stopIncomingStatusRef.current?.();
      incomingSessionRef.current = call.id;
      acknowledgeVisibleCall();
      // The app is showing this call now: stop the background ring notification.
      void cancelNativeIncomingCall(call.id);
      const soundKey = `incoming-call-${call.id}`;
      incomingSoundKeyRef.current = soundKey;
      // Start alerting before navigation so the recipient is notified
      // immediately, including when rendering takes a moment on mobile web.
      void startCallSound(soundKey, true, true).catch((error) =>
        console.warn("Unable to play the incoming-call alert:", error),
      );
      const stopWatching = subscribeToPhoneCallState(call.id, demoPhone, (state) => {
        if (state.status === "ringing") return;
        void cancelNativeIncomingCall(call.id);
        if (state.status !== "connected") endAndroidCallUi(call.id);
        void stopCallSound(soundKey);
        if (incomingSoundKeyRef.current === soundKey)
          incomingSoundKeyRef.current = "";
        stopWatching();
      });
      stopIncomingStatusRef.current = stopWatching;
      router.replace(
        `/calls/incoming/phone_${call.caller_phone.replace(/^\+/, "")}?type=${call.call_type}&session=${call.id}&name=${encodeURIComponent(call.caller_name || "Aasai Talk member")}` as never,
      );
    });
    return () => {
      unsubscribe();
      resume.remove();
      if (Platform.OS === "web") document.removeEventListener("visibilitychange", acknowledgeVisibleCall);
      stopIncomingStatusRef.current?.();
      stopIncomingStatusRef.current = null;
      if (incomingSoundKeyRef.current)
        void stopCallSound(incomingSoundKeyRef.current);
      incomingSoundKeyRef.current = "";
    };
  }, [demoPhone, loading, identityLoading, authenticated, getIdentityToken]);
  useEffect(() => {
    if (
      Platform.OS !== "android" ||
      loading ||
      identityLoading ||
      !authenticated ||
      !demoPhone
    )
      return;
    let active = true;
    const handleCallAction = async (action: { action: "answer" | "end"; callId: string }) => {
      const token = await getIdentityToken();
      const call = await fetchAndroidIncomingCallDetails(token, action.callId);
      if (!active) return;
      if (!call) {
        endAndroidCallUi(action.callId);
        return;
      }
      incomingSessionRef.current = action.callId;
      if (incomingSoundKeyRef.current) {
        void stopCallSound(incomingSoundKeyRef.current);
        incomingSoundKeyRef.current = "";
      }
      stopIncomingStatusRef.current?.();
      stopIncomingStatusRef.current = null;
      const callerId = `phone_${call.callerPhone.replace(/^\+/, "")}`;
      const actionParams = action.action === "answer"
        ? "&autoAnswer=true"
        : "&autoReject=true";
      router.replace(
        `/calls/incoming/${callerId}?type=${call.callType}&session=${action.callId}&name=${encodeURIComponent(call.callerName)}${actionParams}` as never,
      );
    };
    const unsubscribe = subscribeToAndroidCallActions((action) => {
      void handleCallAction(action).catch((error: unknown) => {
        console.error("Unable to open the Android incoming call:", error);
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    authenticated,
    demoPhone,
    getIdentityToken,
    identityLoading,
    loading,
  ]);
  if (authenticated && identityLoading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          backgroundColor: colors.background,
        }}
      >
        <ActivityIndicator size="large" color={colors.mint} />
        <Text style={{ color: colors.secondary, fontSize: 14, fontFamily: fonts.regular }}>
          Loading your account…
        </Text>
      </View>
    );
  }
  if (authenticated && identityLoadError && accountLocked) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          padding: 24,
          backgroundColor: colors.background,
        }}
      >
        <Text style={{ color: colors.text, fontSize: 18, fontFamily: fonts.bold, textAlign: "center" }}>
          This account is no longer active
        </Text>
        <Text style={{ color: colors.secondary, fontSize: 14, fontFamily: fonts.regular, textAlign: "center", maxWidth: 360 }}>
          It was deleted or suspended. If you think this is a mistake, contact Aasai Talk support.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void signOut().then(() => router.replace("/auth/login"))}
          style={{
            paddingHorizontal: 24,
            paddingVertical: 12,
            borderRadius: radius.md,
            backgroundColor: colors.mint,
          }}
        >
          <Text style={{ color: colors.ink, fontFamily: fonts.bold }}>Log out</Text>
        </Pressable>
      </View>
    );
  }
  if (authenticated && identityLoadError) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          padding: 24,
          backgroundColor: colors.background,
        }}
      >
        <Text style={{ color: colors.text, fontSize: 18, fontFamily: fonts.bold }}>
          We couldn’t load your account.
        </Text>
        <Text style={{ color: colors.secondary, fontSize: 14, fontFamily: fonts.regular, textAlign: "center" }}>
          Check your connection and try again.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void retryIdentityLoad()}
          style={{
            paddingHorizontal: 24,
            paddingVertical: 12,
            borderRadius: radius.md,
            backgroundColor: colors.mint,
          }}
        >
          <Text style={{ color: colors.ink, fontFamily: fonts.bold }}>
            Try again
          </Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar
        style={
          pathname === "/auth/splash" ||
          pathname === "/auth/login" ||
          pathname === "/auth/otp"
            ? "light"
            : "dark"
        }
      />
      <ActiveCallLifecycle />
      <PresenceLifecycle />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          // Native platform transitions on phones; the web keeps instant
          // route changes like a normal website.
          animation: Platform.OS === "web" ? "none" : Platform.OS === "android" ? "slide_from_right" : "default",
          gestureEnabled: true,
        }}
      />
      <IncomingMessageBanner />
      <CallFeedbackPrompt />
    </View>
  );
}

/**
 * Safety net for every screen: if a screen hits an unexpected error, show a
 * friendly "Try again" instead of closing the app, and report the error to
 * the admin portal (App health) so it can be fixed.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    console.error("Screen error:", error);
    void reportScreenError(error, "app");
  }, [error]);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 28, backgroundColor: colors.background }}>
      <View style={{ width: 64, height: 64, borderRadius: 22, overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
        <GradientFill spec={gradients.brand} />
        <Feather name="refresh-cw" size={28} color="#ffffff" />
      </View>
      <Text style={{ color: colors.text, fontSize: 20, fontFamily: fonts.bold, textAlign: "center" }}>
        Something went wrong
      </Text>
      <Text style={{ color: colors.secondary, fontSize: 14, fontFamily: fonts.regular, textAlign: "center", maxWidth: 320, lineHeight: 20 }}>
        This screen had a problem. Your account and coins are safe. Tap Try again to continue.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void retry()}
        style={{ marginTop: 6, minWidth: 180, paddingHorizontal: 24, paddingVertical: 14, borderRadius: 16, overflow: "hidden", alignItems: "center" }}
      >
        <GradientFill spec={gradients.brand} />
        <Text style={{ color: "#ffffff", fontFamily: fonts.bold, fontSize: 16 }}>Try again</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => router.replace("/explore" as never)} style={{ padding: 10 }}>
        <Text style={{ color: colors.mint, fontFamily: fonts.medium, fontSize: 14 }}>Go to home</Text>
      </Pressable>
    </View>
  );
}

export default function Layout() {
  // Load bundled fonts without blocking navigation or authentication startup.
  useFonts({
    Figtree_400Regular,
    Figtree_600SemiBold,
    Figtree_700Bold,
    Figtree_800ExtraBold,
  });
  return (
    <AuthProvider>
      <SampleWorkspaceProvider>
        <LanguageProvider>
          <DemoProvider>
            <UpdateRequiredGate>
              <AppNavigator />
            </UpdateRequiredGate>
          </DemoProvider>
        </LanguageProvider>
      </SampleWorkspaceProvider>
    </AuthProvider>
  );
}


//npx eas-cli@latest build --platform android --profile preview --clear-cache
