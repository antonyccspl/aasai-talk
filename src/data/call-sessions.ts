import { AppState, Platform } from "react-native";
import { supabase, withSupabaseRequestTimeout } from "./supabase";

// Polling sets the server load when many people are online. Push alerts
// still ring at once; these checks are the backup and keep screens in sync.
// For anyone without call alerts (the browser, or notifications turned off)
// the open-app check is the only way a call reaches them, so it stays quick.
const INCOMING_CALL_POLL_VISIBLE_MS = 1500;
const INCOMING_CALL_POLL_BACKGROUND_MS = 8000;
const CALL_STATE_POLL_MS = 1000;
/** A live call changes rarely, so it is checked less often than ringing. */
const CONNECTED_CALL_STATE_POLL_MS = 3000;

export function appIsVisible() {
  if (Platform.OS === "web")
    return typeof document === "undefined" || document.visibilityState === "visible";
  return AppState.currentState === "active";
}

/** Calls onResume whenever the app returns to the foreground. */
export function onAppResume(onResume: () => void) {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") onResume();
  });
  const handleVisibility = () => {
    if (document.visibilityState === "visible") onResume();
  };
  if (Platform.OS === "web" && typeof document !== "undefined")
    document.addEventListener("visibilitychange", handleVisibility);
  return () => {
    subscription.remove();
    if (Platform.OS === "web" && typeof document !== "undefined")
      document.removeEventListener("visibilitychange", handleVisibility);
  };
}

export type CallType = "audio" | "video";
export type CallSessionStatus =
  "ringing" | "connected" | "ended" | "missed" | "rejected" | "cancelled";

export type CallSession = {
  id: string;
  roomId: string;
  status: CallSessionStatus;
  callType: CallType;
};

export type PhoneCallSummary = {
  id: string;
  call_type: CallType;
  status: CallSessionStatus;
  duration_seconds: number;
  coins_charged: number;
  connected: boolean;
  counterpart_username?: string;
  counterpart_display_name?: string | null;
  counterpart_avatar_url?: string | null;
  counterpart_is_host?: boolean;
};

export type PhoneCallNotification = {
  id: string;
  other_phone: string;
  call_type: "audio" | "video";
  status: "missed" | "rejected";
  created_at: string;
};

export type PhoneCallHistoryItem = {
  id: string;
  other_phone: string;
  call_type: CallType;
  status: Exclude<CallSessionStatus, "ringing" | "connected">;
  duration_seconds: number;
  incoming: boolean;
  created_at: string;
  counterpart_username: string;
  counterpart_display_name: string | null;
  counterpart_avatar_url: string | null;
  counterpart_is_host: boolean;
  counterpart_last_seen_at: string | null;
};

export async function fetchPhoneCallHistory(phone: string, limit = 50) {
  if (!/^\+91\d{10}$/.test(phone)) return [] as PhoneCallHistoryItem[];
  const { data, error } = await supabase.rpc("get_phone_call_history", {
    input_phone: phone,
    input_limit: limit,
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data) || !data.every((row) => {
    if (!row || typeof row !== "object") return false;
    const value = row as Record<string, unknown>;
    return typeof value.id === "string" && typeof value.other_phone === "string" &&
      (value.call_type === "audio" || value.call_type === "video") &&
      ["ended", "missed", "rejected", "cancelled"].includes(String(value.status)) &&
      typeof value.duration_seconds === "number" && Number.isSafeInteger(value.duration_seconds) && value.duration_seconds >= 0 &&
      typeof value.incoming === "boolean" && typeof value.created_at === "string" &&
      typeof value.counterpart_username === "string" &&
      (value.counterpart_display_name === null || typeof value.counterpart_display_name === "string") &&
      (value.counterpart_avatar_url === null || typeof value.counterpart_avatar_url === "string") &&
      typeof value.counterpart_is_host === "boolean" &&
      (value.counterpart_last_seen_at === null || typeof value.counterpart_last_seen_at === "string");
  })) throw new Error("Invalid call history returned by the server.");
  return data as PhoneCallHistoryItem[];
}

export async function fetchPhoneCallNotifications(phone: string) {
  if (!/^\+91\d{10}$/.test(phone)) return [] as PhoneCallNotification[];
  const { data, error } = await supabase.rpc("get_phone_call_notifications", {
    input_phone: phone,
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data) || !data.every((row) => {
    if (!row || typeof row !== "object") return false;
    const value = row as Record<string, unknown>;
    return typeof value.id === "string" && typeof value.other_phone === "string" &&
      (value.call_type === "audio" || value.call_type === "video") &&
      (value.status === "missed" || value.status === "rejected") &&
      typeof value.created_at === "string";
  })) throw new Error("Invalid call notifications returned by the server.");
  return data as PhoneCallNotification[];
}

export async function fetchPhoneUnreadNotificationCount(phone: string) {
  if (!/^\+91\d{10}$/.test(phone)) return 0;
  const { data, error } = await supabase.rpc("get_phone_notification_unread_count", { input_phone: phone });
  if (error) throw new Error(error.message);
  if (typeof data !== "number" || data < 0) throw new Error("Invalid notification count returned by the server.");
  return data;
}

export async function markPhoneCallNotificationRead(sessionId: string, phone: string) {
  const { error } = await supabase.rpc("mark_phone_call_notification_read", {
    input_session_id: sessionId,
    input_phone: phone,
  });
  if (error) throw new Error(error.message);
}

export type HostCallCapabilities = { audio: boolean; video: boolean };
export type PhoneCallState = {
  status: CallSessionStatus;
  callType: CallType;
  videoUpgradeRequestedBy?: string;
  remainingCoins?: number;
};

export async function fetchPhoneHostCallCapabilities(
  hostPhone: string,
): Promise<HostCallCapabilities> {
  const { data, error } = await supabase.rpc(
    "get_phone_host_call_capabilities",
    {
      input_host_phone: hostPhone,
    },
  );
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object")
    throw new Error("Invalid Host call capabilities.");
  const row = data as Record<string, unknown>;
  if (typeof row.audio !== "boolean" || typeof row.video !== "boolean")
    throw new Error("Invalid Host call capabilities.");
  return { audio: row.audio, video: row.video };
}

export async function requestPhoneCallVideoUpgrade(
  sessionId: string,
  phone: string,
) {
  const { error } = await supabase.rpc("request_phone_call_video_upgrade", {
    input_session_id: sessionId,
    input_phone: phone,
  });
  if (error) throw new Error(error.message);
}

export async function acceptPhoneCallVideoUpgrade(
  sessionId: string,
  phone: string,
) {
  const { data, error } = await supabase.rpc(
    "accept_phone_call_video_upgrade",
    {
      input_session_id: sessionId,
      input_phone: phone,
    },
  );
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object")
    throw new Error("Video upgrade was not accepted.");
  const row = data as Record<string, unknown>;
  if (row.call_type !== "video" || typeof row.coins_per_minute !== "number")
    throw new Error("Invalid video switch response.");
  return {
    callType: "video" as const,
    coinsPerMinute: row.coins_per_minute,
    ...(typeof row.remaining_coins === "number"
      ? { remainingCoins: row.remaining_coins }
      : {}),
  };
}

export async function fetchPhoneCallState(
  sessionId: string,
  phone: string,
): Promise<PhoneCallState> {
  const { data, error } = await withSupabaseRequestTimeout((signal) =>
    supabase
      .rpc("get_phone_call_state", {
        input_session_id: sessionId,
        input_phone: phone,
      })
      .abortSignal(signal),
  );
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object") throw new Error("Invalid call state.");
  const row = data as Record<string, unknown>;
  if (
    ![
      "ringing",
      "connected",
      "ended",
      "missed",
      "rejected",
      "cancelled",
    ].includes(String(row.status)) ||
    (row.call_type !== "audio" && row.call_type !== "video")
  )
    throw new Error("Invalid call state.");
  const requestedBy = row.video_upgrade_requested_by;
  const remainingCoins = row.remaining_coins;
  if (
    requestedBy !== null &&
    requestedBy !== undefined &&
    typeof requestedBy !== "string"
  )
    throw new Error("Invalid video upgrade request.");
  if (
    remainingCoins !== null &&
    remainingCoins !== undefined &&
    typeof remainingCoins !== "number"
  )
    throw new Error("Invalid caller wallet balance.");
  return {
    status: row.status as CallSessionStatus,
    callType: row.call_type,
    ...(typeof requestedBy === "string"
      ? { videoUpgradeRequestedBy: requestedBy }
      : {}),
    ...(typeof remainingCoins === "number" ? { remainingCoins } : {}),
  };
}

export async function fetchPhoneCallSummary(sessionId: string, phone: string) {
  const { data, error } = await supabase.rpc("get_phone_call_summary", {
    input_session_id: sessionId,
    input_phone: phone,
  });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object")
    throw new Error("Invalid call summary.");
  const row = data as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    (row.call_type !== "audio" && row.call_type !== "video") ||
    ![
      "ringing",
      "connected",
      "ended",
      "missed",
      "rejected",
      "cancelled",
    ].includes(String(row.status)) ||
    typeof row.duration_seconds !== "number" ||
    !Number.isSafeInteger(row.duration_seconds) ||
    row.duration_seconds < 0 ||
    typeof row.coins_charged !== "number" ||
    !Number.isSafeInteger(row.coins_charged) ||
    row.coins_charged < 0 ||
    typeof row.connected !== "boolean" ||
    (row.counterpart_username !== undefined && typeof row.counterpart_username !== "string") ||
    (row.counterpart_display_name !== undefined && row.counterpart_display_name !== null && typeof row.counterpart_display_name !== "string") ||
    (row.counterpart_avatar_url !== undefined && row.counterpart_avatar_url !== null && typeof row.counterpart_avatar_url !== "string") ||
    (row.counterpart_is_host !== undefined && typeof row.counterpart_is_host !== "boolean")
  )
    throw new Error("Invalid call summary.");
  return row as PhoneCallSummary;
}

export async function startPhoneCall(
  callerPhone: string,
  hostPhone: string,
  callType: CallType,
): Promise<CallSession> {
  const { error: cleanupError } = await supabase.rpc(
    "clear_stale_phone_calls",
    {
      input_phone: callerPhone,
    },
  );
  if (cleanupError) console.warn("Failed to clear stale calls:", cleanupError);
  const { data, error } = await supabase.rpc("start_phone_call", {
    input_caller_phone: callerPhone,
    input_host_phone: hostPhone,
    input_call_type: callType,
  });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object")
    throw new Error("Call was not created.");
  const row = data as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    typeof row.room_id !== "string" ||
    (row.status !== "ringing" && row.status !== "connected") ||
    (row.call_type !== "audio" && row.call_type !== "video")
  )
    throw new Error("Invalid call session returned by the server.");
  return {
    id: row.id,
    roomId: row.room_id,
    status: row.status,
    callType: row.call_type,
  };
}

export async function updatePhoneCall(
  sessionId: string,
  phone: string,
  status: Exclude<CallSessionStatus, "ringing">,
  durationSeconds = 0,
) {
  const { error } = await supabase.rpc("update_phone_call", {
    input_session_id: sessionId,
    input_phone: phone,
    input_status: status,
    input_duration_seconds: durationSeconds,
  });
  if (error) throw new Error(error.message);
  // A cancelled invitation must never be treated as an accepted call.
  if (status === "connected") {
    const { data: current, error: statusError } = await supabase.rpc(
      "get_phone_call_status",
      {
        input_session_id: sessionId,
        input_phone: phone,
      },
    );
    if (statusError) throw new Error(statusError.message);
    if (current !== "connected")
      throw new Error("This call has already ended.");
  }
}

/**
 * Ends a call on the server, retrying briefly. A failed request would leave
 * the call open, keeping the Host busy until the server cleans it up.
 */
export async function closePhoneCall(
  sessionId: string,
  phone: string,
  status: Exclude<CallSessionStatus, "ringing" | "connected">,
  durationSeconds = 0,
) {
  let lastError: unknown;
  for (const wait of [0, 1500, 4000]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      await updatePhoneCall(sessionId, phone, status, durationSeconds);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

export async function settlePhoneCall(sessionId: string, phone: string) {
  const { data, error } = await supabase.rpc("settle_phone_call", {
    input_session_id: sessionId,
    input_phone: phone,
  });
  if (error) throw error;
  return data as {
    coins_charged: number;
    diamonds_charged: number;
    diamonds_per_minute: number;
    host_earnings_paise: number;
    duration_seconds: number;
    daily_seconds: number;
  };
}

export async function startHostMemberCall(
  memberPhone: string,
  callType: CallType,
): Promise<CallSession> {
  const { data, error } = await supabase.rpc("start_host_member_call", {
    input_member_phone: memberPhone,
    input_call_type: callType,
  });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object")
    throw new Error("Call was not created.");
  const row = data as Record<string, unknown>;
  if (
    typeof row.id !== "string" ||
    typeof row.room_id !== "string" ||
    (row.status !== "ringing" && row.status !== "connected") ||
    (row.call_type !== "audio" && row.call_type !== "video")
  )
    throw new Error("Invalid call session returned by the server.");
  return {
    id: row.id,
    roomId: row.room_id,
    status: row.status,
    callType: row.call_type,
  };
}

export async function chargePhoneCallMinute(
  sessionId: string,
  phone: string,
  minuteNumber: number,
) {
  const { data, error } = await supabase.rpc("charge_phone_call_minute", {
    input_session_id: sessionId,
    input_phone: phone,
    input_minute_number: minuteNumber,
  });
  if (error) throw error;
  const candidate = Array.isArray(data) ? data[0] : data;
  if (!candidate || typeof candidate !== "object")
    return { charged: false, responseInvalid: true } as {
      charged: boolean;
      responseInvalid?: boolean;
      remaining_coins?: number;
      insufficient_balance?: boolean;
      diamonds_charged?: number;
      diamonds_required?: number;
    };
  const row = candidate as Record<string, unknown>;
  const numberValue = (value: unknown) => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (
      typeof value === "string" &&
      value.trim() !== "" &&
      Number.isFinite(Number(value))
    )
      return Number(value);
    return undefined;
  };
  const remainingCoins = numberValue(row.remaining_coins);
  const diamondsCharged = numberValue(row.diamonds_charged);
  const diamondsRequired = numberValue(row.diamonds_required);
  const charged = row.charged === true || row.charged === "true";
  if (
    remainingCoins === undefined ||
    (charged && diamondsCharged === undefined)
  ) {
    return {
      charged,
      responseInvalid: true,
      ...(diamondsCharged === undefined
        ? {}
        : { diamonds_charged: diamondsCharged }),
      ...(diamondsRequired === undefined
        ? {}
        : { diamonds_required: diamondsRequired }),
    } as {
      charged: boolean;
      responseInvalid?: boolean;
      remaining_coins?: number;
      insufficient_balance?: boolean;
      diamonds_charged?: number;
      diamonds_required?: number;
    };
  }
  return {
    ...row,
    charged,
    remaining_coins: remainingCoins,
    ...(diamondsCharged === undefined
      ? {}
      : { diamonds_charged: diamondsCharged }),
    ...(diamondsRequired === undefined
      ? {}
      : { diamonds_required: diamondsRequired }),
  } as {
    charged: boolean;
    call_active?: boolean;
    minute_complete?: boolean;
    already_charged?: boolean;
    insufficient_balance?: boolean;
    diamonds_charged?: number;
    diamonds_required?: number;
    coins_charged?: number;
    coins_required?: number;
    remaining_coins?: number;
    responseInvalid?: boolean;
  };
}

export function subscribeToIncomingCalls(
  phone: string,
  onCall: (call: {
    id: string;
    caller_phone: string;
    caller_name?: string;
    call_type: CallType;
    room_id: string;
  }) => void,
) {
  let active = true;
  let lastCallId = "";
  let polling = false;
  const notify = (value: unknown) => {
    if (!active || !value || typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    if (
      typeof row.id !== "string" ||
      row.id === lastCallId ||
      typeof row.caller_phone !== "string" ||
      (row.caller_name !== undefined && typeof row.caller_name !== "string") ||
      typeof row.room_id !== "string" ||
      (row.call_type !== "audio" && row.call_type !== "video")
    )
      return;
    lastCallId = row.id;
    onCall({
      id: row.id,
      caller_phone: row.caller_phone,
      ...(typeof row.caller_name === "string" ? { caller_name: row.caller_name } : {}),
      call_type: row.call_type,
      room_id: row.room_id,
    });
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (!active) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(
      () => void poll(),
      appIsVisible()
        ? INCOMING_CALL_POLL_VISIBLE_MS
        : INCOMING_CALL_POLL_BACKGROUND_MS,
    );
  };
  const poll = async () => {
    if (!active) return;
    if (polling) return schedule();
    polling = true;
    try {
      // A request that never answers must not stop incoming-call checks.
      const { data, error } = await withSupabaseRequestTimeout((signal) =>
        supabase
          .rpc("get_incoming_phone_call", { input_phone: phone })
          .abortSignal(signal),
      );
      if (error) console.error("Failed to poll incoming calls:", error);
      else notify(data);
    } catch (error) {
      if (active) console.warn("Incoming call refresh failed:", error);
    } finally {
      polling = false;
      schedule();
    }
  };
  // The RPC is the authorized signaling path. Direct Realtime table events
  // require table read access that phone-login Hosts intentionally do not have.
  // Background alerts are delivered by push, so polling slows while hidden and
  // checks immediately when the app returns to the foreground.
  void poll();
  const stopResume = onAppResume(() => void poll());
  let cleanedUp = false;
  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    active = false;
    if (timer) clearTimeout(timer);
    stopResume();
  };
}

export function subscribeToPhoneCall(
  sessionId: string,
  phone: string,
  onStatus: (status: CallSessionStatus) => void,
) {
  return subscribeToPhoneCallState(sessionId, phone, (state) =>
    onStatus(state.status),
  );
}

type CallStateWatcher = {
  listeners: Map<(state: PhoneCallState) => void, string>;
  lastState: PhoneCallState | null;
  lastPolledAt: number;
  polling: boolean;
  timer: ReturnType<typeof setInterval>;
};

const callStateWatchers = new Map<string, CallStateWatcher>();

const callStateKey = (state: PhoneCallState) =>
  `${state.status}:${state.callType}:${state.videoUpgradeRequestedBy ?? ""}`;

function deliverCallState(
  watcher: CallStateWatcher,
  listener: (state: PhoneCallState) => void,
  state: PhoneCallState,
) {
  const key = callStateKey(state);
  if (!watcher.listeners.has(listener) || watcher.listeners.get(listener) === key)
    return;
  watcher.listeners.set(listener, key);
  listener(state);
}

async function pollCallState(watcherKey: string, sessionId: string, phone: string) {
  const watcher = callStateWatchers.get(watcherKey);
  if (!watcher || watcher.polling) return;
  if (
    watcher.lastState?.status === "connected" &&
    Date.now() - watcher.lastPolledAt < CONNECTED_CALL_STATE_POLL_MS
  )
    return;
  watcher.polling = true;
  watcher.lastPolledAt = Date.now();
  try {
    const state = await fetchPhoneCallState(sessionId, phone);
    if (callStateWatchers.get(watcherKey) !== watcher) return;
    watcher.lastState = state;
    for (const listener of [...watcher.listeners.keys()])
      deliverCallState(watcher, listener, state);
  } catch (error) {
    if (callStateWatchers.get(watcherKey) === watcher)
      console.warn("Call status refresh failed:", error);
  } finally {
    watcher.polling = false;
  }
}

/**
 * Watches a call through the participant RPC. Phone-login participants cannot
 * SELECT call_sessions through RLS, so Realtime table events never arrive and
 * polling is the signal. Every subscriber to the same call shares one poll.
 */
export function subscribeToPhoneCallState(
  sessionId: string,
  phone: string,
  onState: (state: PhoneCallState) => void,
) {
  const watcherKey = `${sessionId}:${phone}`;
  let watcher = callStateWatchers.get(watcherKey);
  if (!watcher) {
    const created: CallStateWatcher = {
      listeners: new Map(),
      lastState: null,
      lastPolledAt: 0,
      polling: false,
      timer: setInterval(
        () => void pollCallState(watcherKey, sessionId, phone),
        CALL_STATE_POLL_MS,
      ),
    };
    callStateWatchers.set(watcherKey, created);
    watcher = created;
  }
  const current = watcher;
  const listener = (state: PhoneCallState) => onState(state);
  current.listeners.set(listener, "");
  if (current.lastState) {
    const known = current.lastState;
    queueMicrotask(() => deliverCallState(current, listener, known));
  }
  void pollCallState(watcherKey, sessionId, phone);
  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    current.listeners.delete(listener);
    if (current.listeners.size === 0 && callStateWatchers.get(watcherKey) === current) {
      clearInterval(current.timer);
      callStateWatchers.delete(watcherKey);
    }
  };
}
