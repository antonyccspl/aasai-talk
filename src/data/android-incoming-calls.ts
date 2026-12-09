import * as SecureStore from "expo-secure-store";
import { AppState, PermissionsAndroid, Platform } from "react-native";
import { callAlertsAllowedInBackground, requestCallAlertsInBackground } from "./call-sounds";

type CallKeepModule = typeof import("react-native-callkeep");
type AndroidCallAction = {
  action: "answer" | "end";
  callId: string;
};

const callUuidPattern = /^[0-9a-f-]{36}$/i;
const listeners = new Set<(action: AndroidCallAction) => void>();
const pendingActions: AndroidCallAction[] = [];
const seenActions = new Set<string>();
const answeredCalls = new Set<string>();
let callKeepEventsRegistered = false;

function callKeepModule(): CallKeepModule {
  return require("react-native-callkeep") as CallKeepModule;
}

function publishCallAction(action: AndroidCallAction) {
  if (!callUuidPattern.test(action.callId)) return;
  if (action.action === "answer") answeredCalls.add(action.callId);
  const key = `${action.action}:${action.callId}`;
  if (seenActions.has(key)) return;
  seenActions.add(key);
  if (listeners.size === 0) {
    pendingActions.push(action);
    return;
  }
  for (const listener of listeners) listener(action);
}

function handleInitialCallEvent(event: { name: string; data: unknown }) {
  if (
    !event.data ||
    typeof event.data !== "object" ||
    !("callUUID" in event.data) ||
    typeof event.data.callUUID !== "string"
  )
    return;
  if (event.name === "RNCallKeepPerformAnswerCallAction") {
    publishCallAction({ action: "answer", callId: event.data.callUUID });
  } else if (event.name === "RNCallKeepPerformEndCallAction") {
    publishCallAction({ action: "end", callId: event.data.callUUID });
  }
}

export function registerAndroidCallKeepEvents() {
  if (Platform.OS !== "android" || callKeepEventsRegistered) return;
  callKeepEventsRegistered = true;
  const callKeep = callKeepModule().default;
  callKeep.addEventListener("answerCall", ({ callUUID }) => {
    publishCallAction({ action: "answer", callId: callUUID });
  });
  callKeep.addEventListener("endCall", ({ callUUID }) => {
    publishCallAction({ action: "end", callId: callUUID });
  });
  void callKeep.getInitialEvents()
    .then((events) => {
      events.forEach(handleInitialCallEvent);
      callKeep.clearInitialEvents();
    })
    .catch((error: unknown) => {
      console.warn("Unable to read pending Android call actions:", error);
    });
}

/** True once the host answered this call on the Android call screen. */
export function androidCallWasAnswered(callId: string) {
  return answeredCalls.has(callId);
}

export function subscribeToAndroidCallActions(
  listener: (action: AndroidCallAction) => void,
) {
  listeners.add(listener);
  while (pendingActions.length) {
    const action = pendingActions.shift();
    if (action) listener(action);
  }
  return () => listeners.delete(listener);
}

const callKeepAndroidOptions = {
  alertTitle: "Allow incoming calls",
  alertDescription: "Enable Aasai Talk in Android Phone accounts to show incoming calls over other apps.",
  cancelButton: "Cancel",
  okButton: "Continue",
  additionalPermissions: [],
  selfManaged: false,
  endCallsWhenReactNativeStops: false,
  foregroundService: {
    channelId: "com.aasaitalk.calls",
    channelName: "Aasai Talk calls",
    notificationTitle: "Aasai Talk call in progress",
    notificationIcon: "ic_launcher",
    foregroundServiceType: 132,
  },
};

/**
 * Sets up the Android Phone account for the full-screen call screen. This can
 * show permission prompts and the "Allow incoming calls" dialog, so call it
 * only from a button. Returns whether the full-screen call screen is ready.
 */
export async function setupAndroidCallAccount() {
  if (Platform.OS !== "android")
    throw new Error("Android call alerts are only available on Android.");
  const callKeep = callKeepModule().default;
  try {
    await callKeep.setup({
      ios: { appName: "Aasai Talk" },
      android: callKeepAndroidOptions,
    });
  } catch {
    // The member closed the "Allow incoming calls" dialog. Calls still ring
    // through the notification fallback.
  }
  return androidCallScreenReady();
}

/** Registers the Phone account without any prompt, for automatic setup. */
export function registerAndroidCallAccountQuietly() {
  if (Platform.OS !== "android") return;
  try {
    callKeepModule().default.registerPhoneAccount({
      ios: { appName: "Aasai Talk" },
      android: callKeepAndroidOptions,
    });
  } catch (error) {
    console.warn("Unable to register the Android Phone account:", error);
  }
}

/**
 * True when Android will show the full-screen call screen: the Phone account
 * is enabled and its permissions are granted. Otherwise displayIncomingCall
 * is silently ignored, so callers must use the notification fallback.
 */
export async function androidCallScreenReady() {
  if (Platform.OS !== "android") return false;
  try {
    return (await callKeepModule().default.checkPhoneAccountEnabled()) === true;
  } catch {
    return false;
  }
}

export async function showAndroidIncomingCallUi(
  callId: string,
  callerName: string,
  callType: "audio" | "video",
) {
  if (
    Platform.OS !== "android" ||
    AppState.currentState === "active" ||
    !callUuidPattern.test(callId) ||
    !(await androidCallScreenReady())
  )
    return false;
  callKeepModule().default.displayIncomingCall(
    callId,
    "Aasai Talk",
    callerName || "Aasai Talk member",
    "generic",
    callType === "video",
  );
  return true;
}

/**
 * A call answered on Android's own call screen has its sound routed by
 * Android's phone service, which overrides the app. Ask it for the
 * loudspeaker, or for earbuds/headset/earpiece when the speaker is off.
 */
export async function setAndroidCallUiSpeaker(callId: string, on: boolean) {
  if (Platform.OS !== "android" || !answeredCalls.has(callId)) return;
  const callKeep = callKeepModule().default;
  try {
    let route = on ? "Speaker" : "Phone";
    if (!on) {
      const routes = await callKeep.getAudioRoutes().catch(() => []);
      const names = routes.map((item) => String(item?.type ?? item?.name ?? ""));
      if (names.includes("Bluetooth")) route = "Bluetooth";
      else if (names.includes("Headset")) route = "Headset";
    }
    await callKeep.setAudioRoute(callId, route);
  } catch (error) {
    console.warn("Unable to change the Android call sound output:", error);
  }
}

export function endAndroidCallUi(uuid: string) {
  if (Platform.OS !== "android" || !callUuidPattern.test(uuid)) return;
  callKeepModule().default.endCall(uuid);
}

/**
 * Asks once, right after sign-in, for the microphone and camera that calls
 * need. Without this the permission prompt appears in the middle of answering
 * a call, which confuses first-time members. Prompts only while Android still
 * allows asking; a refusal is respected and asked again only during a call.
 */
/**
 * Android 12+ needs "Nearby devices" (BLUETOOTH_CONNECT) before the call
 * engine starts: it checks for Bluetooth headsets, and without the permission
 * Android closes the app as a call is answered.
 */
export function callBluetoothPermissions() {
  if (Platform.OS !== "android" || Number(Platform.Version) < 31) return [];
  return [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];
}

export async function requestCallMediaPermissionsOnce() {
  if (Platform.OS !== "android" || AppState.currentState !== "active") return;
  const wanted = [
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    PermissionsAndroid.PERMISSIONS.CAMERA,
    ...callBluetoothPermissions(),
  ];
  const missing: typeof wanted = [];
  for (const permission of wanted) {
    if (!(await PermissionsAndroid.check(permission))) missing.push(permission);
  }
  if (!missing.length) return;
  await PermissionsAndroid.requestMultiple(missing);
}

const batteryPromptKey = "aasai-battery-prompt-at";

/**
 * Android's battery saver can pause the call-alert connection while the
 * phone sleeps, so calls stop ringing. If it applies to this app, show
 * Android's one-tap "always run in background" prompt - at most once a day,
 * so a member who declines is not nagged.
 */
export async function askToKeepCallAlertsRunning() {
  if (Platform.OS !== "android" || AppState.currentState !== "active") return;
  if (await callAlertsAllowedInBackground()) return;
  const last = Number(await SecureStore.getItemAsync(batteryPromptKey));
  if (Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) return;
  await SecureStore.setItemAsync(batteryPromptKey, String(Date.now()));
  await requestCallAlertsInBackground();
}
