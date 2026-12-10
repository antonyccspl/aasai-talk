import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import { AppState, Linking, Platform } from "react-native";
import {
  androidCallWasAnswered,
  endAndroidCallUi,
  registerAndroidCallAccountQuietly,
  setupAndroidCallAccount,
  showAndroidIncomingCallUi,
} from "./android-incoming-calls";
import { cancelNativeIncomingCall, showNativeIncomingCall, startCallSound, stopCallSound } from "./call-sounds";
import { supabasePublishableKey, supabaseUrl } from "./supabase-config";

export type PushPreferences = {
  calls: boolean;
  messages: boolean;
  wallet: boolean;
  announcements: boolean;
};

const tokenStorageKey = "aasai-expo-push-token";
const pushyTokenStorageKey = "aasai-pushy-device-token";
const callUuidPattern = /^[0-9a-f-]{36}$/i;
let androidPushListenerRegistered = false;
const ringingCallTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Same key as the in-app incoming screen, so the two never ring together. */
const incomingRingKey = (callId: string) => `incoming-call-${callId}`;

const incomingCallChannelId = "incoming-calls";
const incomingCallNotificationId = (callId: string) => `incoming-call-${callId}`;

/**
 * Shows the incoming-call notification used when the full-screen call screen
 * is not available. The ringtone plays separately (it respects silent mode),
 * so the channel itself is silent. Tapping opens the app, which shows the
 * incoming-call screen for the ringing call.
 */
async function showIncomingCallNotification(callId: string, title: string, body: string) {
  const Notifications = notificationsModule();
  await Notifications.setNotificationChannelAsync(incomingCallChannelId, {
    name: "Incoming calls",
    importance: Notifications.AndroidImportance.MAX,
    sound: null,
    vibrationPattern: [0, 800, 600, 800, 600, 800],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.scheduleNotificationAsync({
    identifier: incomingCallNotificationId(callId),
    content: {
      title,
      body,
      priority: Notifications.AndroidNotificationPriority.MAX,
      data: { type: "incoming_call", eventId: callId },
    },
    trigger: { channelId: incomingCallChannelId },
  });
}

function stopBackgroundRinging(callId: string) {
  const timer = ringingCallTimers.get(callId);
  if (timer) clearTimeout(timer);
  ringingCallTimers.delete(callId);
  endAndroidCallUi(callId);
  void cancelNativeIncomingCall(callId);
  void stopCallSound(incomingRingKey(callId)).catch(() => undefined);
  void notificationsModule()
    .dismissNotificationAsync(incomingCallNotificationId(callId))
    .catch(() => undefined);
}

function iosNeedsHomeScreenInstall() {
  const isIOS =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isInstalled =
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator &&
      (navigator as Navigator & { standalone?: boolean }).standalone === true);
  return isIOS && !isInstalled;
}

function notificationsModule() {
  return require("expo-notifications") as typeof import("expo-notifications");
}

function pushyModule() {
  return require("pushy-react-native") as typeof import("pushy-react-native");
}

function parsePushyPayload(value: string | object): Record<string, unknown> | null {
  let payload: unknown = value;
  if (typeof value === "string") {
    try {
      payload = JSON.parse(value);
    } catch (error) {
      console.warn("Ignoring an invalid Pushy notification payload:", error);
      return null;
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return null;
  return payload as Record<string, unknown>;
}

export function registerAndroidPushListener() {
  if (Platform.OS !== "android" || androidPushListenerRegistered) return;
  androidPushListenerRegistered = true;
  const Pushy = pushyModule().default;
  Pushy.toggleFCM(false);
  Pushy.setNotificationListener(async (value) => {
    const payload = parsePushyPayload(value);
    if (!payload) return;
    if (payload.type === "call_ended") {
      if (typeof payload.eventId === "string" && callUuidPattern.test(payload.eventId))
        stopBackgroundRinging(payload.eventId);
      return;
    }
    if (payload.type === "incoming_call") {
      const callId = payload.eventId;
      const expiresAt = typeof payload.expiresAt === "string"
        ? Date.parse(payload.expiresAt)
        : Number.NaN;
      if (
        typeof callId !== "string" ||
        !callUuidPattern.test(callId) ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= Date.now() ||
        (payload.callType !== "audio" && payload.callType !== "video")
      )
        return;
      // The app is open: the in-app incoming screen rings instead.
      if (AppState.currentState === "active") return;
      const callerName = typeof payload.callerName === "string" && payload.callerName.trim()
        ? payload.callerName.slice(0, 80)
        : "Aasai Talk member";
      let shown = false;
      try {
        shown = await showAndroidIncomingCallUi(callId, callerName, payload.callType);
      } catch (error) {
        console.error("Unable to display the Android incoming-call screen:", error);
      }
      if (!shown) {
        // No full-screen call screen (Phone account off or not allowed):
        // ring through a call notification that loops the phone's ringtone.
        // It needs no audio focus, so it rings while the app is closed.
        const title = payload.callType === "video" ? "Incoming video call" : "Incoming call";
        const body = `${callerName} is calling you. Tap to answer.`;
        const ringing = await showNativeIncomingCall(callId, title, body, expiresAt);
        if (!ringing) {
          void startCallSound(incomingRingKey(callId), true, true).catch((error: unknown) =>
            console.warn("Unable to play the incoming-call ringtone:", error),
          );
          await showIncomingCallNotification(callId, title, body).catch((error: unknown) => {
            console.warn("Unable to show the call notification; using Pushy instead:", error);
            Pushy.notify(title, body, payload);
          });
        }
      }
      // If the caller's app never sends "call ended", stop ringing when the
      // call expires so the phone does not ring forever.
      const existing = ringingCallTimers.get(callId);
      if (existing) clearTimeout(existing);
      ringingCallTimers.set(
        callId,
        setTimeout(() => {
          // An answered call is live: leave it to the call screen.
          if (androidCallWasAnswered(callId)) {
            ringingCallTimers.delete(callId);
            return;
          }
          stopBackgroundRinging(callId);
        }, Math.max(1000, expiresAt - Date.now())),
      );
      return;
    }
    if (payload.type === "host_online") {
      const title = typeof payload.title === "string" ? payload.title.slice(0, 80) : "A Host is online now";
      const body = typeof payload.message === "string" ? payload.message.slice(0, 120) : "Tap to call or send a message.";
      const route = typeof payload.route === "string" && /^\/user\/phone_\d{8,15}$/.test(payload.route)
        ? payload.route
        : "/explore";
      // A local notification carries the route, so a tap opens the Host.
      try {
        await notificationsModule().scheduleNotificationAsync({
          content: { title, body, sound: "default", data: { route, type: "host_online" } },
          trigger: null,
        });
      } catch {
        Pushy.notify(title, body, payload);
      }
      return;
    }
    Pushy.notify(
      typeof payload.title === "string" ? payload.title : "Aasai Talk",
      typeof payload.message === "string"
        ? payload.message
        : "You have a new notification.",
      payload,
    );
  });
}

export function startAndroidPushListener() {
  if (Platform.OS !== "android") return;
  const Pushy = pushyModule().default;
  Pushy.toggleFCM(false);
  Pushy.toggleForegroundService(true);
  Pushy.listen();
}

async function requestPushAction(idToken: string, action: string, payload: Record<string, unknown> = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/functions/v1/push-notifications`, {
    method: "POST",
    headers: {
      apikey: supabasePublishableKey,
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, ...payload }),
    signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
      ? body.error
      : `Push notification setup failed (${response.status}).`;
    throw new Error(message);
  }
  return body;
}

export async function registerPushDevice(idToken: string, preferences: PushPreferences) {
  if (Platform.OS === "web") return null;
  if (Platform.OS === "android") {
    const oldExpoToken = await SecureStore.getItemAsync(tokenStorageKey);
    if (oldExpoToken) {
      await requestPushAction(idToken, "unregister", {
        provider: "expo",
        push_token: oldExpoToken,
      });
      await SecureStore.deleteItemAsync(tokenStorageKey);
    }
    let permission = await notificationsModule().getPermissionsAsync();
    if (!permission.granted)
      permission = await notificationsModule().requestPermissionsAsync();
    if (!permission.granted) return null;

    // The full-screen call screen is optional: without it calls still ring
    // through the notification fallback, so never block registration on it.
    await setupAndroidCallAccount();
    return registerAndroidPushToken(idToken, preferences);
  }
  const Notifications = notificationsModule();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return null;

  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== "string" || !projectId)
    throw new Error("Push notifications need this app to be linked to an EAS project.");

  const expoPushToken = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  await requestPushAction(idToken, "register", {
    push_token: expoPushToken,
    provider: "expo",
    platform: Platform.OS,
    preferences,
  });
  await SecureStore.setItemAsync(tokenStorageKey, expoPushToken);
  return expoPushToken;
}

async function registerAndroidPushToken(idToken: string, preferences: PushPreferences) {
  const Pushy = pushyModule().default;
  Pushy.toggleFCM(false);
  Pushy.toggleForegroundService(true);
  Pushy.listen();
  const pushToken = await Pushy.register();
  if (!pushToken)
    throw new Error("Pushy did not return a device token.");
  await SecureStore.setItemAsync(pushyTokenStorageKey, pushToken);
  await requestPushAction(idToken, "register", {
    push_token: pushToken,
    provider: "pushy",
    platform: "android",
    preferences,
  });
  return pushToken;
}

/**
 * Registers this Android device for background call alerts after sign-in,
 * without the user having to find the setting. Asks for notification
 * permission only while Android still allows asking; shows no other prompt.
 * Existing notification preferences on the server are kept.
 */
export async function ensureAndroidCallAlerts(idToken: string) {
  if (Platform.OS !== "android") return null;
  const Notifications = notificationsModule();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain)
    permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) return null;
  registerAndroidCallAccountQuietly();
  return registerAndroidPushToken(idToken, {
    calls: true,
    messages: true,
    wallet: true,
    announcements: true,
  });
}

export type AndroidCallAlertStatus = "unsupported" | "on" | "off" | "blocked" | "not_registered";

/**
 * Whether this Android phone can ring for calls while the app is closed:
 * notifications allowed and a Pushy device token registered.
 */
export async function getAndroidCallAlertStatus(): Promise<AndroidCallAlertStatus> {
  if (Platform.OS !== "android") return "unsupported";
  const permission = await notificationsModule().getPermissionsAsync();
  if (!permission.granted) return permission.canAskAgain ? "off" : "blocked";
  const token = await SecureStore.getItemAsync(pushyTokenStorageKey);
  return token ? "on" : "not_registered";
}

/**
 * Turns call alerts on: asks for permission when Android still allows it,
 * otherwise opens the app's system settings, then registers the device.
 */
export async function fixAndroidCallAlerts(idToken: string): Promise<AndroidCallAlertStatus> {
  if (Platform.OS !== "android") return "unsupported";
  const Notifications = notificationsModule();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain)
    permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    await Linking.openSettings();
    return "blocked";
  }
  await ensureAndroidCallAlerts(idToken);
  return getAndroidCallAlertStatus();
}

export function requestBrowserCallPushPermission() {
  if (Platform.OS !== "web")
    return Promise.reject(new Error("Browser call alerts are only available on the web."));
  if (iosNeedsHomeScreenInstall())
    return Promise.reject(new Error("On iPhone or iPad, first add Aasai Talk to your Home Screen, open it from the new icon, and enable alerts there. Safari tabs cannot receive background call alerts."));
  if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window))
    return Promise.reject(new Error("This browser does not support background call alerts."));
  if (!("Notification" in window))
    return Promise.reject(new Error("This browser does not support notifications."));
  if (Notification.permission === "granted") return Promise.resolve();
  if (Notification.permission === "denied")
    return Promise.reject(new Error("Notifications are blocked for this site. Allow them in your browser settings, then try again."));
  return Notification.requestPermission().then((permission) => {
    if (permission !== "granted")
      throw new Error("Allow notifications to receive call alerts while the browser is minimized.");
  });
}

function decodeApplicationServerKey(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export async function registerBrowserCallPush(idToken: string) {
  if (Platform.OS !== "web")
    throw new Error("Browser call alerts are only available on the web.");
  if (iosNeedsHomeScreenInstall())
    throw new Error("On iPhone or iPad, first add Aasai Talk to your Home Screen, open it from the new icon, and enable alerts there. Safari tabs cannot receive background call alerts.");
  const result = await requestPushAction(idToken, "web_vapid_key");
  if (!result || typeof result !== "object" || !("public_key" in result) || typeof result.public_key !== "string")
    throw new Error("Background call alerts are not configured yet.");

  const registration = await navigator.serviceWorker.register("/service-worker.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeApplicationServerKey(result.public_key),
    });
  }
  await requestPushAction(idToken, "register_web", {
    subscription: subscription.toJSON(),
  });
}

export type BrowserCallPushStatus = "unsupported" | "install" | "blocked" | "off" | "on";

/** Whether this browser can receive background call alerts, and if they are on. */
export async function getBrowserCallPushStatus(): Promise<BrowserCallPushStatus> {
  if (Platform.OS !== "web") return "unsupported";
  if (iosNeedsHomeScreenInstall()) return "install";
  if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  return subscription ? "on" : "off";
}

export async function sendBrowserCallPushTest(idToken: string) {
  const result = await requestPushAction(idToken, "test_web");
  if (!result || typeof result !== "object" || !("sent" in result) || result.sent !== true)
    throw new Error("The browser test alert was not accepted.");
}

export async function sendAndroidCallPushTest(idToken: string) {
  if (Platform.OS !== "android")
    throw new Error("Android call-alert tests are only available on Android.");
  const result = await requestPushAction(idToken, "test_pushy");
  if (
    !result ||
    typeof result !== "object" ||
    !("sent" in result) ||
    typeof result.sent !== "number" ||
    result.sent < 1
  )
    throw new Error("The Android call-alert test was not accepted.");
}

export async function fetchAndroidIncomingCallDetails(
  idToken: string,
  callId: string,
) {
  if (!callUuidPattern.test(callId))
    throw new Error("The incoming call is invalid.");
  const result = await requestPushAction(idToken, "incoming_call_details", {
    session_id: callId,
  });
  if (!result || typeof result !== "object" || !("active" in result) ||
      typeof result.active !== "boolean")
    throw new Error("The incoming call details could not be loaded.");
  if (!result.active) return null;
  if (
    !("caller_phone" in result) ||
    typeof result.caller_phone !== "string" ||
    !("caller_name" in result) ||
    typeof result.caller_name !== "string" ||
    !("call_type" in result) ||
    (result.call_type !== "audio" && result.call_type !== "video")
  )
    throw new Error("The server returned invalid incoming call details.");
  return {
    callerPhone: result.caller_phone,
    callerName: result.caller_name,
    callType: result.call_type,
  } as const;
}

export async function unregisterBrowserCallPush(idToken: string) {
  if (
    Platform.OS !== "web"
    || !("serviceWorker" in navigator)
    || !("PushManager" in window)
  ) return;
  const registration = await navigator.serviceWorker.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  await requestPushAction(idToken, "unregister_web", { endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export async function updatePushPreferences(idToken: string, preferences: PushPreferences) {
  await requestPushAction(idToken, "preferences", { preferences });
}

export async function fetchPushPreferences(idToken: string): Promise<PushPreferences> {
  const result = await requestPushAction(idToken, "get_preferences");
  if (!result || typeof result !== "object" || !("preferences" in result))
    throw new Error("The notification preferences could not be loaded.");
  const preferences = result.preferences;
  if (
    !preferences ||
    typeof preferences !== "object" ||
    !("calls" in preferences) ||
    !("messages" in preferences) ||
    !("wallet" in preferences) ||
    !("announcements" in preferences) ||
    typeof preferences.calls !== "boolean" ||
    typeof preferences.messages !== "boolean" ||
    typeof preferences.wallet !== "boolean" ||
    typeof preferences.announcements !== "boolean"
  )
    throw new Error("The server returned invalid notification preferences.");
  return {
    calls: preferences.calls,
    messages: preferences.messages,
    wallet: preferences.wallet,
    announcements: preferences.announcements,
  };
}

export async function unregisterPushDevice(idToken: string) {
  if (Platform.OS === "web") return;
  if (Platform.OS === "android") {
    const pushyToken = await SecureStore.getItemAsync(pushyTokenStorageKey);
    if (pushyToken) {
      await requestPushAction(idToken, "unregister", {
        provider: "pushy",
        push_token: pushyToken,
      });
      const Pushy = pushyModule().default;
      Pushy.unregister();
      Pushy.toggleForegroundService(false);
      await SecureStore.deleteItemAsync(pushyTokenStorageKey);
    }
    const oldExpoToken = await SecureStore.getItemAsync(tokenStorageKey);
    if (oldExpoToken) {
      await requestPushAction(idToken, "unregister", {
        provider: "expo",
        push_token: oldExpoToken,
      });
      await SecureStore.deleteItemAsync(tokenStorageKey);
    }
    return;
  }
  const expoPushToken = await SecureStore.getItemAsync(tokenStorageKey);
  if (!expoPushToken) return;
  await requestPushAction(idToken, "unregister", {
    provider: "expo",
    push_token: expoPushToken,
  });
  await SecureStore.deleteItemAsync(tokenStorageKey);
}

export async function sendPushEvent(
  idToken: string,
  event: "incoming_call" | "call_ended" | "message" | "wallet",
  eventId: string,
  source?: "call" | "message",
) {
  let result;
  try {
    result = await requestPushAction(idToken, "send", { event, event_id: eventId, ...(source ? { source } : {}) });
  } catch (error) {
    if (event !== "incoming_call") throw error;
    // A failed HTTP response must not cancel a call already received or answered.
    const delivery = await requestPushAction(idToken, "call_delivery", { event_id: eventId }).catch(() => null);
    if (delivery && typeof delivery === "object" && "received" in delivery && delivery.received === true) return;
    throw new Error("We couldn't reach them. Please try again shortly.");
  }
  if (event === "incoming_call" && (!result || typeof result !== "object" || (!("received" in result) || result.received !== true) && (!("sent" in result) || typeof result.sent !== "number" || result.sent < 1)))
    throw new Error("They can't be reached right now. Ask them to open Aasai Talk or turn on call notifications, then try again.");
}

/** A local device check confirms permission, channel setup, presentation, and routing. */
export async function showPushTestNotification(kind: "call" | "message" | "missed" | "safety") {
  if (Platform.OS === "web") throw new Error("Notification checks are available in the app.");
  const Notifications = notificationsModule();
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted)
    throw new Error("Allow notifications in your settings, then try the test again.");
  const content = {
    call: { title: "Incoming call", body: "A caller is trying to reach you.", route: "/calls" },
    message: { title: "New message", body: "You have a new conversation waiting.", route: "/notifications" },
    missed: { title: "Missed call", body: "You can view the call details in Calls.", route: "/calls" },
    safety: { title: "Safety update", body: "Your report has been received for review.", route: "/notifications" },
  }[kind];
  await Notifications.scheduleNotificationAsync({
    content: { ...content, sound: "default", data: { route: content.route, type: "test" } },
    trigger: null,
  });
}
