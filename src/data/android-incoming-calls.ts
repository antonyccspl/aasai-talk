import { AppState, Platform } from "react-native";

type CallKeepModule = typeof import("react-native-callkeep");
type AndroidCallAction = {
  action: "answer" | "end";
  callId: string;
};

const callUuidPattern = /^[0-9a-f-]{36}$/i;
const listeners = new Set<(action: AndroidCallAction) => void>();
const pendingActions: AndroidCallAction[] = [];
const seenActions = new Set<string>();
let callKeepEventsRegistered = false;

function callKeepModule(): CallKeepModule {
  return require("react-native-callkeep") as CallKeepModule;
}

function publishCallAction(action: AndroidCallAction) {
  if (!callUuidPattern.test(action.callId)) return;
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

export async function setupAndroidCallAccount() {
  if (Platform.OS !== "android")
    throw new Error("Android call alerts are only available on Android.");
  const callKeep = callKeepModule().default;
  await callKeep.setup({
    ios: { appName: "Aasai Talk" },
    android: {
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
    },
  });
  if (!(await callKeep.checkPhoneAccountEnabled()))
    throw new Error("Enable Aasai Talk in Android Phone accounts, then tap Enable call alerts again.");
}

export function showAndroidIncomingCallUi(
  callId: string,
  callerName: string,
  callType: "audio" | "video",
) {
  if (
    Platform.OS !== "android" ||
    AppState.currentState === "active" ||
    !callUuidPattern.test(callId)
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

export function endAndroidCallUi(uuid: string) {
  if (Platform.OS !== "android" || !callUuidPattern.test(uuid)) return;
  callKeepModule().default.endCall(uuid);
}
