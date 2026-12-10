import { useAuth } from "@/data/auth";
import {
    acceptPhoneCallVideoUpgrade,
    fetchPhoneCallHistory,
    fetchPhoneCallSummary,
    fetchPhoneCallState,
    fetchPhoneHostCallCapabilities,
    requestPhoneCallVideoUpgrade,
    settlePhoneCall,
    startHostMemberCall,
    startPhoneCall,
    subscribeToPhoneCall,
    updatePhoneCall,
    closePhoneCall,
} from "@/data/call-sessions";
import { onCallAudioReady, startCallSound, stopAllCallSounds, stopCallSound } from "@/data/call-sounds";
import { fetchDirectoryProfiles, formatLastSeen, type DirectoryStatus } from "@/data/directory";
import { fetchHostMaleMembers } from "@/data/host-members";
import { usePhoneHostCallCapabilities } from "@/hooks/use-phone-host-call-capabilities";
import { fetchHostCurrentSlabs } from "@/data/host-metrics";
import { setPhoneBlock, submitPhoneSafetyReport } from "@/data/phone-safety";
import { sendPushEvent } from "@/data/push-notifications";
import { endAndroidCallUi } from "@/data/android-incoming-calls";
import type { CallNetworkQuality } from "@/data/zego";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, AppState, Modal, Platform, Pressable, useWindowDimensions, Vibration, View } from "react-native";
import {
    Avatar,
    back,
    Badge,
    Button,
    Card,
    Chips,
    Empty,
    go,
    Icon,
    IconButton,
    LoadingCards,
    Notice,
    Row,
    Section,
    Setting,
    Shell,
    T,
    Wave,
  SettingsGroup,
  BottomSheet,
  useLayout,
} from "./components";
import { coins, duration, people, personFor, talkTime, useDemo } from "./store";
import { colors as c, feedback, space } from "./theme";
import { useLanguage } from "./language";
import { ZegoMedia } from "./zego-media";
import { AudioCallStage, CallControl, CallControls, CallTopBar } from "./call-stage";

/**
 * WebRTC is provided by a third-party engine. Keep a media-render failure from
 * unmounting the complete call screen (which previously appeared as a blank
 * browser page immediately after accepting a call).
 */
class CallMediaBoundary extends Component<
  { children: ReactNode; fallback?: ReactNode; onFailure: (message: string) => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[Call media] render failure", error);
    this.props.onFailure("Your call could not start. Check your microphone and camera permissions, then try again.");
  }

  render() {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}

type CallScreenProps = {
  mode: string;
  id: string;
  type?: string;
  sessionId?: string;
  participantName?: string;
  /** Comma-separated directory IDs already invited in this automatic request. */
  attemptedIds?: string;
  autoAnswer?: boolean;
  autoReject?: boolean;
};

/** How long the other person can be silent and unreachable before the call ends. */
const OTHER_PERSON_LOST_END_MS = 45000;
const hostPhoneFromId = (id: string) =>
  id.startsWith("phone_") ? `+${id.slice("phone_".length)}` : "";

/** The call route must never fail to a browser-white page. */
class CallScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[Call screen] unexpected render failure", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Shell title="Your call">
        <Notice error>
          We could not open this call. Please return to calls and try again.
        </Notice>
        <Button title="Back to calls" icon="arrow-left" onPress={() => back("/calls")} />
      </Shell>
    );
  }
}

export function CallScreen(props: CallScreenProps) {
  return (
    <CallScreenBoundary>
      <CallScreenAccessGate {...props} />
    </CallScreenBoundary>
  );
}

function CallScreenAccessGate(props: CallScreenProps) {
  const d = useDemo();
  if (
    d.profile.gender === "Female" &&
    d.hostStatus !== "approved" &&
    props.mode === "outgoing"
  )
    return (
      <Shell title="Calls">
        <Notice error>An approved Host account is required to start calls.</Notice>
        <Button title="Go to Host dashboard" onPress={() => go("/explore")} />
      </Shell>
    );
  return <CallScreenContent {...props} />;
}

function CallScreenContent({
  mode,
  id,
  type = "audio",
  sessionId = "",
  participantName,
  attemptedIds = "",
  autoAnswer = false,
  autoReject = false,
}: CallScreenProps) {
  const d = useDemo();
  const auth = useAuth();
  const getIdentityToken = auth.getIdentityToken;
  const isMalePayer = d.profile.gender === "Male";
  const { height: viewportHeight } = useWindowDimensions();
  const directoryPerson = people.find((person) => person.id === id);
  const basePerson = directoryPerson
    ? participantName
      ? { ...directoryPerson, name: participantName }
      : directoryPerson
    : {
        id,
        name: participantName
          ? participantName
          : "Aasai Talk member",
        status: "Available" as const,
        photo: undefined,
        color: c.mint,
        age: 0,
        gender: "",
        city: "",
        languages: [],
        interests: [],
        bio: "",
      };
  const requestedVideo = mode === "video" || type === "video";
  const activeForThisCall =
    d.active?.person === id && (!sessionId || d.active.id === sessionId);
  const video = activeForThisCall ? d.active?.type === "video" : requestedVideo;
  const callAvatarSize = Math.round(Math.min(136, Math.max(104, viewportHeight * 0.18)));
  const videoStageHeight = Math.round(Math.max(240, Math.min(420, viewportHeight - 360)));
  const incoming = mode === "incoming";
  const availableSeconds = d.active?.availableSeconds;
  const remainingTalkSeconds = Math.max(
    0,
    (availableSeconds ?? 0) - (d.active?.seconds ?? 0),
  );
  const connectedRoute = (mode === "audio" || mode === "video") && !!sessionId;
  const outgoing =
    mode === "outgoing" ||
    ((mode === "audio" || mode === "video") && !connectedRoute);
  const hostInitiated =
    outgoing && d.profile.gender === "Female" && d.hostStatus === "approved";
  const [state, setState] = useState(
    incoming ? "Incoming" : outgoing ? "Ringing" : "Connected",
  );
  const ringing = state === "Incoming" || state === "Ringing";
  const fullscreenVideo = video && !ringing;
  // Connected audio and video calls use the dark full-screen layout.
  const immersiveCall = !ringing;
  // The paying member is warned in the last minute so they can top up
  // without the call ending.
  const lowTalkTime =
    immersiveCall &&
    activeForThisCall &&
    d.profile.gender === "Male" &&
    !d.active?.incoming &&
    d.active?.status === "Connected" &&
    availableSeconds !== undefined &&
    remainingTalkSeconds > 0 &&
    remainingTalkSeconds <= 60;
  const callTimer =
    d.profile.gender !== "Male" || d.active?.incoming
      ? duration(d.active?.seconds ?? 0)
      : talkTime(remainingTalkSeconds);
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(true);
  const [front, setFront] = useState(true);
  // Browsers: only offer Flip when there is a second camera (phones). Laptops
  // with one webcam would get an error. The app always has two cameras.
  const [canFlipCamera, setCanFlipCamera] = useState(Platform.OS !== "web");
  useEffect(() => {
    if (Platform.OS !== "web" || !video || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    void navigator.mediaDevices.enumerateDevices()
      .then((devices) => {
        if (active)
          setCanFlipCamera(devices.filter((device) => device.kind === "videoinput").length > 1);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [video]);
  const [route, setRoute] = useState(
    d.active?.speaker === undefined
      ? "Speaker"
      : d.active.speaker
        ? "Speaker"
        : "Earpiece",
  );
  // The app-level listener begins an incoming ringtone before this screen is
  // rendered. Reuse its key so a Host hears one continuous alert.
  const soundKey = useRef(
    incoming && sessionId
      ? `incoming-call-${sessionId}`
      : `call-sound-${Date.now()}-${Math.random()}`,
  ).current;
  const fallbackRef = useRef(false);
  const fallbackHandlerRef = useRef<() => Promise<void>>(async () => {});
  const [soundError, setSoundError] = useState("");
  useEffect(() => onCallAudioReady(() => setSoundError("")), []);
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  const [callError, setCallError] = useState("");
  // Shown while an unanswered or unreachable call moves to the next Host.
  const [handoffMessage, setHandoffMessage] = useState("");
  const [policyViolation, setPolicyViolation] = useState(false);
  const [hostUnavailable, setHostUnavailable] = useState<DirectoryStatus | null>(null);
  const [safetyVisible, setSafetyVisible] = useState(false);
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [safetyError, setSafetyError] = useState("");
  const [safetyConfirmation, setSafetyConfirmation] = useState("");
  const [mediaStatus, setMediaStatus] = useState("Getting your call ready…");
  const [mediaRetryKey, setMediaRetryKey] = useState(0);
  const [networkQuality, setNetworkQuality] = useState<CallNetworkQuality>("unknown");
  const [showVideoSafetyReminder, setShowVideoSafetyReminder] = useState(true);
  const [cameraSwitchError, setCameraSwitchError] = useState("");
  const resumeSafetyScanRef = useRef<(() => void) | null>(null);
  const connectingRef = useRef(false);
  const actionRef = useRef(false);
  const autoAnswerSessionRef = useRef("");
  const closedRef = useRef(false);
  const policyEndingRef = useRef(false);
  const [actionPending, setActionPending] = useState(false);
  const [hostCapabilities, setHostCapabilities] = useState<{
    audio: boolean;
    video: boolean;
  } | null>(null);
  const ringingPulse = useRef(new Animated.Value(0)).current;
  const blocked = d.blocked.includes(id);
  // `tried` is present only for an automatic unanswered-call handoff. During
  // that brief transition the prior ringing session is safe to replace. Once
  // the replacement session belongs to this person, however, it must not be
  // started a second time: their ringing presence is correctly shown as Busy.
  const replacingPreviousAttempt =
    !!attemptedIds && !!d.active && d.active.person !== id;
  const conflict = !!d.active && d.active.person !== id && !replacingPreviousAttempt;
  const activeCallId = d.active?.id ?? "";
  const mediaSessionId = /^[0-9a-f-]{36}$/.test(activeCallId)
    ? activeCallId
    : "";
  // Hosts calling or called by members are not in the host directory, so take
  // the other person's name and photo from the call itself.
  const lookupSessionId = mediaSessionId || (/^[0-9a-f-]{36}$/.test(sessionId) ? sessionId : "");
  const [counterpartInfo, setCounterpartInfo] = useState<{ name?: string; photo?: string }>({});
  useEffect(() => {
    if (!lookupSessionId || !auth.demoPhone) return;
    let active = true;
    fetchPhoneCallSummary(lookupSessionId, auth.demoPhone)
      .then((summary) => {
        if (!active) return;
        setCounterpartInfo({
          name: summary.counterpart_display_name?.trim() || undefined,
          photo: summary.counterpart_avatar_url || undefined,
        });
      })
      .catch((error) => console.warn("Unable to load call participant:", error));
    return () => {
      active = false;
    };
  }, [lookupSessionId, auth.demoPhone]);
  const p = {
    ...basePerson,
    name: counterpartInfo.name || basePerson.name,
    photo: counterpartInfo.photo || basePerson.photo,
  };
  const attemptedSet = new Set(
    attemptedIds
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  const activePhone = auth.demoPhone;
  const setActiveCall = d.setActive;
  const safetyTargetPhone = id.startsWith("phone_")
    ? `+${id.slice("phone_".length)}`
    : "";
  const hostPhone =
    d.profile.gender === "Female" && d.hostStatus === "approved"
      ? auth.demoPhone
      : id.startsWith("phone_")
        ? `+${id.slice("phone_".length)}`
        : "";
  const audioStatus = hostUnavailable
    ? hostUnavailable === "Busy" ? "Busy on another call" : "Offline"
    : muted
      ? "Microphone muted"
      : mediaStatus === "Connected"
        ? "Connected"
        : mediaStatus;
  const canSwitchToVideo =
    !video &&
    d.active?.status === "Connected" &&
    hostCapabilities?.video === true &&
    !d.active?.videoUpgradeRequestedBy;
  const videoRequestFromMe =
    !!d.active?.videoUpgradeRequestedBy &&
    d.active.videoUpgradeRequestedBy === auth.demoPhone;
  const videoRequestForMe =
    !!d.active?.videoUpgradeRequestedBy && !videoRequestFromMe;
  const onMediaStatus = useCallback(
    (status: string) => setMediaStatus(status),
    [],
  );
  const onMediaNetworkQuality = useCallback(
    (quality: CallNetworkQuality) => setNetworkQuality(quality),
    [],
  );
  const onMediaError = useCallback(
    (message: string) => {
      void stopAllCallSounds();
      if (/network|connect|room|restored/i.test(message)) {
        setCallError("Your connection dropped. Check your internet, then try reconnecting.");
        setMediaStatus("Reconnect failed");
        setNetworkQuality("disconnected");
        return;
      }
      const friendlyMessage = /microphone|camera|permission/i.test(message)
        ? "Please allow microphone and camera access, then try the call again."
        : /audio|sound/i.test(message)
          ? "Sound needs permission before this call can continue. Please allow it and try again."
          : "We couldn’t connect your call. Please try again.";
      setCallError(friendlyMessage);
      setMediaStatus("Call unavailable");
      if (mediaSessionId && activePhone) {
        void updatePhoneCall(mediaSessionId, activePhone, "ended")
          .then(() =>
              !isMalePayer
              ? undefined
              : settlePhoneCall(mediaSessionId, activePhone),
          )
          .catch((error) =>
            console.error("Failed to close unavailable media call:", error),
          );
      }
      setActiveCall((current) => {
        if (!current || current.id !== mediaSessionId) return current;
        return null;
      });
    },
    [activePhone, isMalePayer, setActiveCall, mediaSessionId],
  );
  const onCameraSwitchError = useCallback((requestedFront: boolean) => {
    setFront((current) =>
      current === requestedFront ? !requestedFront : current,
    );
    setCameraSwitchError(
      "Could not switch cameras. Check camera permissions and try again.",
    );
  }, []);
  function onMediaSafetyViolation(resumeScanning: () => void) {
    if (policyEndingRef.current || closedRef.current) return;
    policyEndingRef.current = true;
    resumeSafetyScanRef.current = resumeScanning;
    setPolicyViolation(true);
    setMediaStatus("Safety alert");
  }
  function continueAfterSafetyAlert() {
    if (closedRef.current) return;
    resumeSafetyScanRef.current?.();
    resumeSafetyScanRef.current = null;
    policyEndingRef.current = false;
    setPolicyViolation(false);
    setMediaStatus("Connected");
  }
  const reportCallIssue = async (reason: string) => {
    if (!auth.demoPhone || !safetyTargetPhone || safetyBusy) return;
    setSafetyBusy(true);
    setSafetyError("");
    try {
      await submitPhoneSafetyReport(
        await auth.getIdentityToken(),
        safetyTargetPhone,
        reason,
        `Reported during ${video ? "video" : "audio"} call${mediaSessionId ? ` ${mediaSessionId}` : ""}.`,
      );
      setSafetyVisible(false);
      setSafetyConfirmation("Report sent to the safety team.");
    } catch (error) {
      setSafetyError(error instanceof Error ? error.message : "Unable to send this report.");
    } finally {
      setSafetyBusy(false);
    }
  };
  const blockCallParticipant = async () => {
    if (!auth.demoPhone || !safetyTargetPhone || safetyBusy) return;
    setSafetyBusy(true);
    setSafetyError("");
    try {
      await setPhoneBlock(await auth.getIdentityToken(), safetyTargetPhone, true);
      d.setBlocked((current) => current.includes(id) ? current : [...current, id]);
      setSafetyVisible(false);
      await end(incoming ? "Rejected" : "Cancelled");
    } catch (error) {
      setSafetyError(error instanceof Error ? error.message : "Unable to block this person.");
    } finally {
      setSafetyBusy(false);
    }
  };
  useEffect(() => {
    if (!hostPhone) return;
    let mounted = true;
    void fetchPhoneHostCallCapabilities(hostPhone)
      .then((value) => {
        if (mounted) setHostCapabilities(value);
      })
      .catch((error) =>
        console.warn("Failed to load Host call capabilities:", error),
      );
    return () => {
      mounted = false;
    };
  }, [hostPhone]);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (value) =>
      setForeground(value === "active"),
    );
    return () => listener.remove();
  }, []);
  useEffect(() => {
    const shouldRing =
      foreground &&
      !actionPending &&
      !closedRef.current &&
      !callError &&
      ringing &&
      (incoming ? !!sessionId : outgoing && d.active?.status === "Ringing");
    let disposed = false;
    if (shouldRing) {
      setSoundError("");
      void startCallSound(soundKey, incoming, route === "Speaker").catch(
        (error) => {
          if (!disposed)
            setSoundError(
              error instanceof Error
                ? error.message
                : "Call sound is unavailable.",
            );
        },
      );
    } else void stopCallSound(soundKey);
    return () => {
      disposed = true;
      void stopCallSound(soundKey);
    };
  }, [
    foreground,
    incoming,
    outgoing,
    sessionId,
    d.active?.status,
    actionPending,
    callError,
    route,
    ringing,
    soundKey,
  ]);
  useEffect(() => {
    setState(incoming ? "Incoming" : outgoing ? "Ringing" : "Connected");
  }, [incoming, outgoing, sessionId]);
  useEffect(() => {
    if (!ringing) {
      ringingPulse.stopAnimation();
      ringingPulse.setValue(0);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(ringingPulse, {
          toValue: 1,
          duration: 850,
          useNativeDriver: true,
        }),
        Animated.timing(ringingPulse, {
          toValue: 0,
          duration: 850,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [ringing, ringingPulse]);
  useEffect(() => {
    if (
      mode !== "incoming" ||
      state !== "Incoming" ||
      actionPending ||
      !foreground
    )
      return;
    Vibration.vibrate([0, 700, 500], true);
    return () => {
      Vibration.cancel();
    };
  }, [mode, state, actionPending, foreground]);
  useEffect(() => {
    if (d.active?.person === id && !incoming)
      d.setActive((x) => (x ? { ...x, status: state } : x));
  }, [state, incoming, d.active?.person, id]);
  useEffect(() => {
    if (!incoming || !autoReject || !sessionId || !auth.demoPhone) return;
    void end("Rejected");
  }, [incoming, autoReject, sessionId, auth.demoPhone]);
  // When the other phone loses the call (app closed, crashed or offline),
  // their sound stops reaching us. End the call after a short wait so
  // nobody keeps paying, and the Host is not shown as busy, for a call
  // that is no longer running.
  const everConnectedRef = useRef(false);
  useEffect(() => {
    if (mediaStatus === "Connected") everConnectedRef.current = true;
    if (
      !everConnectedRef.current ||
      ringing ||
      !mediaStatus.startsWith("Waiting for the other participant")
    )
      return;
    const timer = setTimeout(() => void end("Ended"), OTHER_PERSON_LOST_END_MS);
    return () => clearTimeout(timer);
  }, [mediaStatus, ringing]);

  async function end(status = "Ended") {
    if (closedRef.current) return;
    closedRef.current = true;
    if (sessionId && (autoAnswer || d.active?.incoming))
      endAndroidCallUi(sessionId);
    Vibration.cancel();
    await Promise.all([stopCallSound(soundKey), stopAllCallSounds()]);
    setActionPending(true);
    const activeSessionId =
      sessionId ||
      (d.active && /^[0-9a-f-]{36}$/.test(d.active.id) ? d.active.id : "");
    let settledCharge: number | undefined;
    let callStatusUpdated = false;
    if (auth.demoPhone && activeSessionId) {
      try {
        await closePhoneCall(
          activeSessionId,
          auth.demoPhone,
          status === "Ended"
            ? "ended"
            : status === "Rejected"
              ? "rejected"
              : status === "Missed"
                ? "missed"
                : "cancelled",
          d.active?.seconds ?? 0,
        );
        callStatusUpdated = true;
        if (isMalePayer) {
          const settlement = await settlePhoneCall(
            activeSessionId,
            auth.demoPhone,
          );
          const summary = await fetchPhoneCallSummary(
            activeSessionId,
            auth.demoPhone,
          );
          settledCharge = summary.coins_charged;
          await d
            .refreshWalletBalance()
            .catch((error) =>
              console.error(
                "Failed to refresh the settled wallet balance:",
                error,
              ),
            );
        }
      } catch (error) {
        console.error("Failed to close and settle call:", error);
      }
    }
    if (callStatusUpdated && auth.demoPhone && activeSessionId) {
      void auth.getIdentityToken()
        .then((token) => sendPushEvent(token, "call_ended", activeSessionId))
        .catch((error: unknown) =>
          console.warn("Unable to notify the other device that the call ended:", error),
        );
    }
    if (d.active) d.finishCall(status, settledCharge);
    else
      d.setCalls((v) => [
        {
          id: `demo-${Date.now()}`,
          person: id,
          type: video ? "video" : "audio",
          status,
          seconds: 0,
          incoming,
        },
        ...v,
      ]);
    router.replace(`/calls/result/${id}?status=${status}` as never);
  }
  async function switchToVideo() {
    const requesterPhone = auth.demoPhone;
    if (
      !canSwitchToVideo ||
      !mediaSessionId ||
      !requesterPhone ||
      actionPending
    )
      return;
    setActionPending(true);
    setCallError("");
    setMediaStatus("Video request sent");
    try {
      await requestPhoneCallVideoUpgrade(mediaSessionId, requesterPhone);
      d.setActive((current) => {
        if (!current || current.id !== mediaSessionId) return current;
        return { ...current, videoUpgradeRequestedBy: requesterPhone };
      });
    } catch (error) {
      setCallError(
        error instanceof Error
          ? error.message
          : "Unable to switch this call to video.",
      );
      setMediaStatus("Connected");
    } finally {
      setActionPending(false);
    }
  }
  async function acceptVideoUpgrade() {
    if (
      !videoRequestForMe ||
      !mediaSessionId ||
      !auth.demoPhone ||
      actionPending
    )
      return;
    setActionPending(true);
    setCallError("");
    setMediaStatus("Starting video…");
    try {
      const result = await acceptPhoneCallVideoUpgrade(
        mediaSessionId,
        auth.demoPhone,
      );
      d.setActive((current) => {
        if (!current || current.id !== mediaSessionId) return current;
        if (!isMalePayer) return { ...current, type: result.callType };
        const remainingCoins = result.remainingCoins ?? d.balance;
        const remainder = 60 - (current.seconds % 60);
        return {
          ...current,
          type: result.callType,
          coinsPerMinute: result.coinsPerMinute,
          availableSeconds:
            current.seconds +
            remainder +
            Math.floor(remainingCoins / result.coinsPerMinute) * 60,
        };
      });
      if (isMalePayer && typeof result.remainingCoins === "number")
        d.setBalance(result.remainingCoins);
      router.replace(
        `/calls/video/${id}?session=${mediaSessionId}&type=video&name=${encodeURIComponent(p.name)}` as never,
      );
    } catch (error) {
      setCallError(
        error instanceof Error
          ? error.message
          : "Unable to accept the video request.",
      );
      setMediaStatus("Connected");
    } finally {
      setActionPending(false);
    }
  }
  async function connect() {
    if (blocked || conflict || hostUnavailable || actionRef.current || closedRef.current) return;
    setCallError("");
    // An automatic handoff may mount before React has finished clearing the
    // unanswered call. The new invitation must replace that stale ringing
    // state instead of being silently blocked by it.
    if (d.active && !incoming && !replacingPreviousAttempt) return;
    if (!auth.demoPhone || !id.startsWith("phone_"))
      return go("/status/unavailable");
    const targetPhone = hostPhoneFromId(id);
    let session;
    let callCoinsPerMinute: number | undefined;
    actionRef.current = true;
    setActionPending(true);
    try {
      if (!incoming) {
        if (hostInitiated) {
          const members = await fetchHostMaleMembers();
          const currentMember = members.find(
            (member) => member.phone === targetPhone,
          );
          if (!currentMember || currentMember.availability !== "Available") {
            const unavailableStatus =
              currentMember?.availability ?? "Offline";
            setHostUnavailable(unavailableStatus);
            setCallError(
              unavailableStatus === "Busy"
                ? `${p.name.split(" ")[0]} is busy on another call.`
                : `${p.name.split(" ")[0]} is offline.`,
            );
            return;
          }
          const firstMinuteCost = video ? 40 : 20;
          if (currentMember.availableCoins < firstMinuteCost) {
            setCallError(
              `${p.name} needs at least ${firstMinuteCost} coins for the first ${video ? "video" : "audio"} call minute.`,
            );
            return;
          }
        } else {
          const directory = await fetchDirectoryProfiles();
          const currentHost = directory.find((person) => person.id === id);
          if (!currentHost || currentHost.status !== "Available") {
            const unavailableStatus = currentHost?.status ?? "Offline";
            setHostUnavailable(unavailableStatus);
            setCallError(
              unavailableStatus === "Busy"
                ? `${p.name.split(" ")[0]} is busy on another call.`
                : `${p.name.split(" ")[0]} is offline.`,
            );
            return;
          }
        }
      }
      if (!incoming && isMalePayer && d.paid) {
        const hostSlabs = await fetchHostCurrentSlabs(targetPhone);
        const slab = hostSlabs.find(
          (row) => row.call_type === (video ? "VIDEO" : "AUDIO"),
        );
        callCoinsPerMinute = slab
          ? Math.ceil(slab.diamonds_per_minute * slab.coins_per_diamond)
          : undefined;
        if (!callCoinsPerMinute || d.balance < callCoinsPerMinute) {
          go("/wallet/low-balance");
          return;
        }
      }
      if (incoming && sessionId) {
        await Promise.all([stopCallSound(soundKey), stopAllCallSounds()]);
        // Stop the sound state before the asynchronous server update finishes.
        // Otherwise the browser effect can restart the ringtone in that gap.
        setState("Connected");
        await updatePhoneCall(sessionId, auth.demoPhone, "connected");
        session = {
          id: sessionId,
          roomId: "",
          status: "connected" as const,
          callType: video ? ("video" as const) : ("audio" as const),
        };
      } else {
        session = hostInitiated
          ? await startHostMemberCall(
              hostPhoneFromId(id),
              video ? "video" : "audio",
            )
          : await startPhoneCall(
              auth.demoPhone,
              targetPhone,
              video ? "video" : "audio",
            );
        try {
          await sendPushEvent(await auth.getIdentityToken(), "incoming_call", session.id);
          const current = await fetchPhoneCallState(session.id, auth.demoPhone);
          if (current.status !== "ringing" && current.status !== "connected")
            throw new Error("This call has already ended.");
          session.status = current.status;
        } catch (error) {
          await updatePhoneCall(session.id, auth.demoPhone, "cancelled").catch(console.warn);
          throw error;
        }
      }
    } catch (error) {
      console.error("Failed to start call session:", error);
      const detail = error instanceof Error ? error.message : "";
      if (hostInitiated && /host is offline/i.test(detail)) {
        setHostUnavailable(null);
        setCallError("Go online from the Dashboard before starting calls.");
        return;
      }
      if (
        !hostInitiated &&
        /unreachable|could not reach|could not be delivered|host is offline|host is busy|already ended/i.test(detail)
      ) {
        // The Host's phone did not get the call alert (closed app, no device,
        // or a provider failure). Waiting on them cannot succeed, so move the
        // caller straight on to the next available Host.
        setHandoffMessage(`${p.name.split(" ")[0]} can’t be reached right now. Finding another available Host…`);
        void continueWithAnotherAvailablePerson();
        return;
      }
      if (/host is offline|host is busy|member is offline|member is already on a call/i.test(detail)) {
        const busy = /busy/i.test(detail);
        if (attemptedIds) {
          // A person can become busy in the short gap between directory
          // refresh and invitation creation. Continue the same automatic
          // search instead of leaving the caller on a failed attempt.
          void continueWithAnotherAvailablePerson();
          return;
        }
        setHostUnavailable(busy ? "Busy" : "Offline");
        setCallError(busy
          ? `${p.name.split(" ")[0]} is busy on another call.`
          : `${p.name.split(" ")[0]} is offline.`);
      } else setCallError(detail || "We could not start this call. Please try again.");
      return;
    } finally {
      actionRef.current = false;
      setActionPending(false);
    }
    if (closedRef.current) {
      // Cancel may have been pressed while session creation was in flight.
      await updatePhoneCall(session.id, auth.demoPhone, "cancelled").catch(
        console.warn,
      );
      return;
    }
    Vibration.cancel();
    d.setActive({
      id: session.id,
      person: id,
      type: video ? "video" : "audio",
      status: incoming || session.status === "connected" ? "Connected" : "Ringing",
      seconds: 0,
      incoming,
      speaker: route === "Speaker",
      availableSeconds:
        !incoming && isMalePayer && callCoinsPerMinute
          ? Math.floor(d.balance / callCoinsPerMinute) * 60
          : undefined,
      coinsPerMinute: !incoming && isMalePayer ? callCoinsPerMinute : undefined,
    });
    if (incoming || session.status === "connected")
      router.replace(
        `/calls/${video ? "video" : "audio"}/${id}?session=${session.id}&type=${video ? "video" : "audio"}&name=${encodeURIComponent(p.name)}` as never,
      );
  }
  useEffect(() => {
    if (
      !incoming ||
      !autoAnswer ||
      autoReject ||
      !sessionId ||
      autoAnswerSessionRef.current === sessionId
    )
      return;
    autoAnswerSessionRef.current = sessionId;
    void connect();
  }, [autoAnswer, incoming, sessionId]);
  const continueWithAnotherAvailablePerson = useCallback(async () => {
    if (fallbackRef.current || closedRef.current || !outgoing || hostInitiated) return;
    fallbackRef.current = true;
    Vibration.cancel();
    await Promise.all([stopCallSound(soundKey), stopAllCallSounds()]);
    try {
      const directory = await fetchDirectoryProfiles();
      const eligible = directory.filter(
        (person) =>
          person.id !== id &&
          person.status === "Available" &&
          !d.blocked.includes(person.id) &&
          !attemptedSet.has(person.id),
      );
      // The public directory intentionally does not expose private host
      // settings. Check only the requested media capability before redirecting
      // a caller, so a video request is never sent to an audio-only person.
      const shuffled = [...eligible].sort(() => Math.random() - 0.5);
      let next = null as (typeof eligible)[number] | null;
      for (const candidate of shuffled) {
        const candidatePhone = candidate.id.startsWith("phone_")
          ? `+${candidate.id.slice("phone_".length)}`
          : "";
        if (!candidatePhone) continue;
        try {
          const capability = await fetchPhoneHostCallCapabilities(candidatePhone);
          if (video ? capability.video : capability.audio) {
            next = candidate;
            break;
          }
        } catch {
          // A profile can change while the list is open. Skip it and continue
          // looking instead of exposing an internal capability error.
        }
      }
      if (!next) {
        closedRef.current = true;
        d.finishCall("Missed");
        router.replace(
          `/calls/result/${id}?status=${encodeURIComponent("No one available")}` as never,
        );
        return;
      }

      closedRef.current = true;
      d.finishCall("Missed");
      const tried = [...attemptedSet, id].join(",");
      router.replace(
        `/calls/outgoing/${next.id}?type=${video ? "video" : "audio"}&tried=${encodeURIComponent(tried)}` as never,
      );
    } catch (error) {
      fallbackRef.current = false;
      setHandoffMessage("");
      setCallError(
        error instanceof Error
          ? error.message
          : "We could not find another available person.",
      );
    }
  }, [attemptedIds, d, hostInitiated, id, outgoing, soundKey, video]);
  const finishUnansweredHostCall = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    d.finishCall("Missed");
    router.replace(
      `/calls/result/${id}?status=${encodeURIComponent("No answer")}` as never,
    );
  }, [d.finishCall, id]);
  // The active-call store updates every second while a call is ringing. Keep the
  // timeout callback in a ref so those updates do not restart the response window.
  useEffect(() => {
    fallbackHandlerRef.current = continueWithAnotherAvailablePerson;
  }, [continueWithAnotherAvailablePerson]);
  useEffect(() => {
    if (!outgoing || sessionId || hostUnavailable || connectingRef.current) return;
    connectingRef.current = true;
    void connect().finally(() => {
      connectingRef.current = false;
    });
  }, [outgoing, sessionId, id, type, hostUnavailable, attemptedIds, d.active?.id]);
  useEffect(() => {
    const activeId = sessionId || mediaSessionId;
    const callerPhone = auth.demoPhone;
    if (
      !outgoing ||
      !activeId ||
      !callerPhone ||
      state !== "Ringing" ||
      closedRef.current
    )
      return;
    const timeout = setTimeout(() => {
      void (async () => {
        try {
          await updatePhoneCall(activeId, callerPhone, "missed");
          // Stop the ringing on the other phone before trying someone else.
          void getIdentityToken()
            .then((token) => sendPushEvent(token, "call_ended", activeId))
            .catch((error: unknown) => console.warn("Unable to stop the other phone ringing:", error));
          const latest = await fetchPhoneCallState(activeId, callerPhone);
          if (latest.status === "missed") {
            if (hostInitiated) finishUnansweredHostCall();
            else {
              setHandoffMessage(`${p.name.split(" ")[0]} didn’t answer. Finding another available Host…`);
              await fallbackHandlerRef.current();
            }
          }
        } catch (error) {
          console.warn("Unable to continue the unanswered call:", error);
        }
      })();
    // Give the person a full response window before trying someone else.
    // A ringing request also makes their directory card appear busy, which
    // must not be treated as a declined call while this timer is running.
    }, 60_000);
    return () => clearTimeout(timeout);
  }, [
    auth.demoPhone,
    finishUnansweredHostCall,
    getIdentityToken,
    p.name,
    hostInitiated,
    mediaSessionId,
    outgoing,
    sessionId,
    state,
  ]);
  useEffect(() => {
    const activeId =
      sessionId ||
      (d.active && /^[0-9a-f-]{36}$/.test(d.active.id) ? d.active.id : "");
    if (!activeId || !auth.demoPhone) return;
    return subscribeToPhoneCall(activeId, auth.demoPhone, async (status) => {
      if (status === "connected" && outgoing) {
        await stopCallSound(soundKey);
        if (closedRef.current) return;
        d.setActive((current) =>
          current ? { ...current, status: "Connected" } : current,
        );
        router.replace(
          `/calls/${video ? "video" : "audio"}/${id}?session=${activeId}&type=${video ? "video" : "audio"}&name=${encodeURIComponent(p.name)}` as never,
        );
      } else if (status === "missed" && outgoing) {
        if (hostInitiated) finishUnansweredHostCall();
        else {
          setHandoffMessage(`${p.name.split(" ")[0]} didn’t answer. Finding another available Host…`);
          void continueWithAnotherAvailablePerson();
        }
      } else if (status !== "ringing" && status !== "connected") {
        if (closedRef.current) return;
        closedRef.current = true;
        Vibration.cancel();
        void Promise.all([stopCallSound(soundKey), stopAllCallSounds()]);
        setCallError(`Call ${status}.`);
        d.finishCall(status);
        router.replace(`/calls/result/${id}?status=${status}` as never);
      }
    });
  }, [
    outgoing,
    sessionId,
    d.active?.id,
    id,
    video,
    auth.demoPhone,
    hostInitiated,
    finishUnansweredHostCall,
    continueWithAnotherAvailablePerson,
  ]);
  if (!ringing && (blocked || conflict))
    return (
      <Shell title="Call unavailable">
        <Notice error>
          {blocked
            ? "Unblock this person before starting a call."
            : "Another call is already active."}
        </Notice>
        <Button title="Back to Explore" onPress={() => go("/explore")} />
      </Shell>
    );
  return (
    <Shell
      title={incoming ? "Incoming call" : video ? "Video call" : "Audio call"}
      immersive
      fullscreen={immersiveCall}
      scroll={!immersiveCall}
      skipSkeleton
      footer={
        ringing ? (
          incoming ? (
            <View style={{ gap: 8 }}>
              <Row>
                <Button
                  title="Decline"
                  icon="phone-off"
                  variant="danger"
                  disabled={actionPending}
                  style={{ flex: 1 }}
                  onPress={() => end("Rejected")}
                />
                <Button
                  title={actionPending ? "Connecting…" : "Accept"}
                  icon={video ? "video" : "phone"}
                  disabled={
                    blocked || conflict || actionPending || closedRef.current
                  }
                  style={{ flex: 1 }}
                  onPress={connect}
                />
              </Row>
              <Button
                title="Safety options"
                icon="shield"
                variant="secondary"
                onPress={() => setSafetyVisible(true)}
              />
            </View>
            ) : hostUnavailable ? (
              <Button
                title="Back to people"
                icon="arrow-left"
                onPress={() => back("/search")}
              />
            ) : (
            <View style={{ gap: 10 }}>
              {/* Browsers cannot switch between loudspeaker and earpiece. */}
              {Platform.OS !== "web" && <Button
                title={route === "Speaker" ? "Speaker on" : "Speaker off"}
                icon={route === "Speaker" ? "volume-2" : "headphones"}
                variant="secondary"
                onPress={() => {
                  const next = route !== "Speaker";
                  setRoute(next ? "Speaker" : "Earpiece");
                  d.setActive((current) =>
                    current ? { ...current, speaker: next } : current,
                  );
                }}
              />}
              {callError && !handoffMessage && !d.active && (
                <Button
                  title="Try again"
                  disabled={actionPending}
                  onPress={connect}
                />
              )}
              <Button
                title="Safety options"
                icon="shield"
                variant="secondary"
                onPress={() => setSafetyVisible(true)}
              />
              <Button
                title="Cancel call"
                icon="phone-off"
                variant="danger"
                onPress={() => end("Cancelled")}
              />
            </View>
          )
        ) : (
          <CallControls>
            {video && canFlipCamera && (
              <CallControl
                label="Flip"
                icon="refresh-cw"
                onPress={() => {
                  setCameraSwitchError("");
                  setFront((current) => !current);
                }}
              />
            )}
            <CallControl
              label={muted ? "Unmute" : "Mute"}
              icon={muted ? "mic-off" : "mic"}
              selected={muted}
              onPress={() => setMuted(!muted)}
            />
            {Platform.OS !== "web" && (
              <CallControl
                label="Speaker"
                icon={route === "Speaker" ? "volume-2" : "headphones"}
                selected={route === "Speaker"}
                onPress={() => {
                  const next = route !== "Speaker";
                  setRoute(next ? "Speaker" : "Earpiece");
                  d.setActive((current) =>
                    current ? { ...current, speaker: next } : current,
                  );
                }}
              />
            )}
            {video ? (
              <CallControl
                label={camera ? "Camera" : "Camera off"}
                icon={camera ? "video" : "video-off"}
                selected={!camera}
                onPress={() => setCamera(!camera)}
              />
            ) : canSwitchToVideo ? (
              <CallControl label="Video" icon="video" onPress={() => void switchToVideo()} />
            ) : (
              <CallControl label="Chat" icon="message-circle" onPress={() => go(`/chat/${id}`)} />
            )}
            <CallControl label="End" icon="phone-off" danger onPress={() => end()} />
          </CallControls>
        )
      }
    >
      {immersiveCall && <StatusBar hidden={fullscreenVideo} style="light" animated />}
      {!immersiveCall && <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ gap: 4 }}>
          <T mono size={11} color={c.mint} bold>
            {video ? "VIDEO CALL" : "AUDIO CALL"}
          </T>
        </View>
        <Badge
          text={
            outgoing && d.active?.status === "Ringing"
              ? `Contacting ${hostInitiated ? "member" : "Host"}…`
              : state
          }
          warning={!!hostUnavailable}
        />
      </Row>}
      {!immersiveCall && networkQuality !== "unknown" && (
        <Badge
          text={`Network ${networkQuality}`}
          warning={networkQuality === "poor" || networkQuality === "disconnected"}
        />
      )}
      {video && !ringing ? (
        <View
          style={{
            width: "100%",
            gap: fullscreenVideo ? 0 : 10,
            flex: fullscreenVideo ? 1 : undefined,
            minHeight: fullscreenVideo ? 0 : undefined,
            backgroundColor: fullscreenVideo ? c.night : "transparent",
          }}
        >
          {!fullscreenVideo && showVideoSafetyReminder && (
            <View
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 10,
                backgroundColor: c.successSurface,
                padding: 14,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: c.line,
                borderLeftWidth: 4,
                borderLeftColor: c.mint,
              }}
            >
              <T size={13} color={c.secondary} style={{ flex: 1, lineHeight: 20 }}>
                Keep video respectful: nudity and sexual content are not allowed. Turn off your camera, end the call, or use Safety to report a concern.
              </T>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss video safety reminder"
                hitSlop={10}
                onPress={() => setShowVideoSafetyReminder(false)}
                style={({ pressed }) => ({
                  width: 30,
                  height: 30,
                  marginTop: -4,
                  marginRight: -4,
                  borderRadius: 15,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: pressed ? c.high : "transparent",
                })}
              >
                <Icon name="x" size={19} color={c.secondary} />
              </Pressable>
            </View>
          )}
          <View
            style={{
              width: "100%",
              height: fullscreenVideo ? undefined : videoStageHeight,
              flex: fullscreenVideo ? 1 : undefined,
              minHeight: fullscreenVideo ? 0 : undefined,
              backgroundColor: c.night,
              borderColor: fullscreenVideo ? "transparent" : c.line,
              borderWidth: fullscreenVideo ? 0 : 1,
              overflow: "hidden",
              padding: 0,
              borderRadius: fullscreenVideo ? 0 : 26,
            }}
          >
          {!ringing && mediaSessionId && auth.demoPhone && (
            <CallMediaBoundary
              key={`${mediaSessionId}-${mediaRetryKey}`}
              onFailure={onMediaError}
              fallback={<View style={{ flex: 1, backgroundColor: c.night }} />}
            >
              <ZegoMedia
                sessionId={mediaSessionId}
                phone={auth.demoPhone}
                video
                muted={muted}
                camera={camera}
                front={front}
                speaker={route === "Speaker"}
                onStatus={onMediaStatus}
                onNetworkQuality={onMediaNetworkQuality}
                onError={onMediaError}
                onCameraSwitchError={onCameraSwitchError}
                onSafetyViolation={onMediaSafetyViolation}
                videoPlaceholder={
                  <View
                    style={{
                      alignItems: "center",
                      gap: 10,
                      paddingHorizontal: 30,
                    }}
                  >
                    <View
                      style={{
                        padding: 6,
                        borderRadius: 99,
                        backgroundColor: "rgba(255,255,255,0.12)",
                      }}
                    >
                      <Avatar person={p} size={callAvatarSize * 0.8} />
                    </View>
                    <T bold size={22} color="#ffffff">
                      {p.name}
                    </T>
                    <T
                      size={13}
                      color="rgba(255,255,255,0.75)"
                      style={{ textAlign: "center" }}
                    >
                      {camera ? "Waiting for their video…" : "Your camera is off"}
                    </T>
                  </View>
                }
              />
            </CallMediaBoundary>
          )}
          {fullscreenVideo && (
            <>
              {showVideoSafetyReminder && (
                <View
                  accessibilityLiveRegion="polite"
                  style={{
                    position: "absolute",
                    zIndex: 3,
                    top: 84,
                    left: 16,
                    right: 140,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: 14,
                    backgroundColor: "rgba(15,10,38,0.72)",
                    borderWidth: 1,
                    borderColor: "rgba(255,255,255,0.16)",
                  }}
                >
                  <Icon name="shield" size={16} color="#ffb8e0" />
                  <T
                    size={11}
                    color="#ffffff"
                    style={{ flex: 1, lineHeight: 15 }}
                  >
                    Keep video respectful. Use Safety to report a concern.
                  </T>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss video safety reminder"
                    hitSlop={8}
                    onPress={() => setShowVideoSafetyReminder(false)}
                    style={{ padding: 3 }}
                  >
                    <Icon name="x" size={17} color="#ffffff" />
                  </Pressable>
                </View>
              )}
              {(mediaStatus === "Reconnecting" ||
                mediaStatus === "Reconnect failed") && (
                <View
                  style={{
                    position: "absolute",
                    zIndex: 3,
                    top: "42%",
                    left: 24,
                    right: 24,
                    alignItems: "center",
                    gap: 10,
                    padding: 16,
                    borderRadius: 18,
                    backgroundColor: "rgba(15,10,38,0.8)",
                  }}
                >
                  <T size={14} bold color="#ffffff">
                    {mediaStatus === "Reconnecting"
                      ? "Reconnecting your call…"
                      : "Connection interrupted"}
                  </T>
                  {mediaStatus === "Reconnect failed" && (
                    <Button
                      title="Reconnect"
                      variant="secondary"
                      icon="refresh-cw"
                      onPress={() => {
                        setCallError("");
                        setMediaStatus("Reconnecting");
                        setMediaRetryKey((value) => value + 1);
                      }}
                    />
                  )}
                </View>
              )}
              {(callError || safetyConfirmation) && (
                <View
                  accessibilityLiveRegion="polite"
                  style={{
                    position: "absolute",
                    zIndex: 3,
                    top: "34%",
                    left: 24,
                    right: 24,
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    borderRadius: 16,
                    backgroundColor: "rgba(15,10,38,0.82)",
                    borderWidth: 1,
                    borderColor: callError
                      ? "rgba(255,120,140,0.6)"
                      : "rgba(93,220,173,0.55)",
                  }}
                >
                  <T size={13} color="#ffffff" style={{ textAlign: "center" }}>
                    {callError || safetyConfirmation}
                  </T>
                </View>
              )}
              {!!cameraSwitchError && (
                <View
                  accessibilityLiveRegion="polite"
                  style={{
                    position: "absolute",
                    zIndex: 3,
                    top: 280,
                    right: 18,
                    maxWidth: 250,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: 14,
                    backgroundColor: "rgba(15,10,38,0.82)",
                    borderWidth: 1,
                    borderColor: "rgba(255,120,140,0.6)",
                  }}
                >
                  <T size={11} color="#ffffff" style={{ textAlign: "center" }}>
                    {cameraSwitchError}
                  </T>
                </View>
              )}
            </>
          )}
          </View>
          {!fullscreenVideo && <View
            style={{
              minHeight: 58,
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 18,
              backgroundColor: c.low,
              borderWidth: 1,
              borderColor: c.line,
            }}
          >
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.successSurface,
              }}
            >
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.success }} />
            </View>
            <View style={{ flex: 1, gap: 1, minWidth: 0 }}>
              <T bold size={14} numberOfLines={1}>{p.name}</T>
              <T size={12} color={c.secondary} numberOfLines={1}>
                {mediaStatus === "Connected" ? "Connected" : mediaStatus}
              </T>
            </View>
          </View>}
        </View>
      ) : !ringing ? (
        <AudioCallStage
          person={p}
          status={audioStatus}
          network={networkQuality}
          speaking={mediaStatus === "Connected" && !muted}
        >
          {mediaSessionId && auth.demoPhone && (
            <CallMediaBoundary key={`${mediaSessionId}-${mediaRetryKey}`} onFailure={onMediaError}>
              <ZegoMedia
                sessionId={mediaSessionId}
                phone={auth.demoPhone}
                video={false}
                muted={muted}
                camera={false}
                front
                speaker={route === "Speaker"}
                onStatus={onMediaStatus}
                onNetworkQuality={onMediaNetworkQuality}
                onError={onMediaError}
                onSafetyViolation={onMediaSafetyViolation}
              />
            </CallMediaBoundary>
          )}
          <View style={{ width: "100%", maxWidth: 420, gap: 10 }}>
          {!fullscreenVideo && !ringing && (mediaStatus === "Reconnecting" || mediaStatus === "Reconnect failed") && (
            <Card style={{ gap: 6 }}>
              <T bold>{mediaStatus === "Reconnecting" ? "Reconnecting your call" : "Connection interrupted"}</T>
              <T size={13} color={c.secondary}>
                {mediaStatus === "Reconnecting" ? "Stay on this screen while we restore your call." : "Check your internet connection, then reconnect when you are ready."}
              </T>
              <Button title="Reconnect" variant="secondary" icon="refresh-cw" onPress={() => {
                setCallError("");
                setMediaStatus("Reconnecting");
                setMediaRetryKey((value) => value + 1);
              }} />
            </Card>
          )}
          {!ringing && !video && videoRequestFromMe && (
            <Notice>
              Video request sent. Waiting for the other participant to accept.
            </Notice>
          )}
          {!ringing && !video && videoRequestForMe && (
            <Card style={{ gap: 10 }}>
              <T bold>Switch this call to video?</T>
              <T size={12} color={c.secondary}>
                Video calls may use a different number of coins. You can continue or stay on audio.
              </T>
              <Button
                title={actionPending ? "Accepting video…" : "Accept video"}
                icon="video"
                disabled={actionPending}
                onPress={acceptVideoUpgrade}
              />
            </Card>
          )}
            {soundError ? <Notice tone="warning" title="Your browser paused call sound">{soundError}</Notice> : null}
            {safetyConfirmation ? <Notice tone="success" title="Report received">{safetyConfirmation}</Notice> : null}
            {callError ? <Notice error>{callError}</Notice> : null}
          </View>
        </AudioCallStage>
      ) : (
        <View
          style={{
            position: "relative",
            width: "100%",
            alignItems: "center",
            gap: ringing ? 12 : 14,
            paddingVertical: ringing ? 28 : 24,
            paddingHorizontal: 20,
          }}
        >
          {!ringing && mediaSessionId && auth.demoPhone && (
            <CallMediaBoundary key={`${mediaSessionId}-${mediaRetryKey}`} onFailure={onMediaError}>
              <ZegoMedia
                sessionId={mediaSessionId}
                phone={auth.demoPhone}
                video={false}
                muted={muted}
                camera={false}
                front
                speaker={route === "Speaker"}
                onStatus={onMediaStatus}
                onNetworkQuality={onMediaNetworkQuality}
                onError={onMediaError}
                onSafetyViolation={onMediaSafetyViolation}
              />
            </CallMediaBoundary>
          )}
          {ringing && (
            <Animated.View
              pointerEvents="none"
              style={{
                position: "absolute",
                width: callAvatarSize + 74,
                height: callAvatarSize + 74,
                borderRadius: 999,
                backgroundColor: c.high,
                opacity: ringingPulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.08, 0.24],
                }),
                transform: [
                  {
                    scale: ringingPulse.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.9, 1.18],
                    }),
                  },
                ],
              }}
            />
          )}
          <View
            style={{
              padding: 7,
              borderRadius: 999,
              backgroundColor: c.low,
              borderWidth: 5,
              borderColor: c.high,
            }}
          >
            <Avatar person={p} size={ringing ? callAvatarSize : callAvatarSize * 0.9} />
          </View>
          <T size={ringing ? 21 : 20} bold numberOfLines={1}>
            {p.name}
          </T>
          <T size={13} color={c.mint} numberOfLines={1}>
            {handoffMessage
              ? "Finding another Host…"
              : hostUnavailable
              ? hostUnavailable === "Busy" ? "Busy on another call" : "Offline"
              : ringing
              ? `${video ? "Video" : "Audio"} call · ${outgoing && d.active?.status === "Ringing" ? `contacting ${hostInitiated ? "member" : "host"}` : state.toLowerCase()}`
              : muted
                ? "Your microphone is muted"
                : state === "Connected"
                  ? mediaStatus === "Connected"
                    ? "You’re connected."
                    : mediaStatus
                  : state}
          </T>
        </View>
      )}
      {!immersiveCall && soundError ? (
        <>
          <Notice tone="warning" title="Your browser paused call sound">{soundError}</Notice>
          {Platform.OS === "web" && ringing && !actionPending ? (
            <Button title="Play ringtone" icon="volume-2" onPress={() => {
              void startCallSound(soundKey, incoming, route === "Speaker")
                .then(() => setSoundError(""))
                .catch(() => setSoundError("Sound is blocked. Allow site sound and check your device volume, then tap Play ringtone."));
            }} />
          ) : null}
        </>
      ) : null}
      {!immersiveCall && safetyConfirmation ? <Notice tone="success" title="Report received">{safetyConfirmation}</Notice> : null}
      {!immersiveCall && (blocked || conflict) ? (
        <Notice error>
          {blocked
            ? "This person is blocked. Unblock them from their profile before calling."
            : "You already have an ongoing call. Return to that call to end it first."}
        </Notice>
      ) : !immersiveCall && handoffMessage ? (
        <Notice tone="info" title="Connecting you to someone else">{handoffMessage}</Notice>
      ) : !immersiveCall && callError ? (
        <Notice error>{callError}</Notice>
      ) : null}
      {lowTalkTime && (
        <View
          pointerEvents="box-none"
          accessibilityLiveRegion="polite"
          style={{ position: "absolute", zIndex: 5, top: 80, left: 16, right: 16, alignItems: "center" }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, width: "100%", maxWidth: 440, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: "rgba(20,12,36,0.9)", borderWidth: 1, borderColor: feedback.warning.border }}>
            <Icon name="alert-triangle" size={18} color={feedback.warning.border} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T size={13} bold color="#ffffff">Less than a minute left</T>
              <T size={12} color="rgba(255,255,255,0.8)">Add coins to keep talking. Your call stays connected.</T>
            </View>
            <Button title="Add coins" size="sm" onPress={() => go("/wallet")} />
          </View>
        </View>
      )}
      {immersiveCall && (
        <CallTopBar
          person={p}
          showPerson={video}
          label={video ? (mediaStatus === "Connected" ? "Video call" : mediaStatus) : "Audio call"}
          timer={callTimer}
          network={networkQuality}
          onSafety={() => setSafetyVisible(true)}
        />
      )}
      <Modal
        transparent
        visible={policyViolation}
        animationType="fade"
        onRequestClose={continueAfterSafetyAlert}
      >
        <View
          accessibilityLiveRegion="assertive"
          style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: c.scrim }}
        >
          <View style={{ width: "100%", maxWidth: 420, gap: 16, padding: 24, borderRadius: 24, backgroundColor: c.low, borderWidth: 1, borderColor: feedback.error.border }}>
            <View style={{ width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", backgroundColor: feedback.error.iconBackground }}>
              <Icon name="shield" size={28} color={c.error} />
            </View>
            <T size={22} bold color={c.error}>Safety alert</T>
            <T size={15} color={feedback.error.text}>
              Nudity or explicit sexual content was detected in this video call. This violates Aasai Talk’s safety policy.
            </T>
            <T size={13} color={feedback.error.text}>
              You can end the call or choose to continue.
            </T>
            <Button
              title="Keep call going"
              onPress={continueAfterSafetyAlert}
            />
            <Button
              title="End call"
              variant="danger"
              onPress={() => {
                setPolicyViolation(false);
                resumeSafetyScanRef.current = null;
                void end("Ended");
              }}
            />
          </View>
        </View>
      </Modal>
      <BottomSheet visible={safetyVisible} title="Call safety" onClose={() => setSafetyVisible(false)}>
        <T size={13.5} color={c.secondary}>End the call any time. You can report or block this person without continuing the conversation.</T>
        <SettingsGroup title="Report a problem" footer="Reports include your selected reason and basic call details only. Audio and video calls are not recorded or stored.">
          {[
            "Poor audio quality",
            "Poor video quality",
            "Nudity or sexual content",
            "Call dropped or could not connect",
            "Abusive or unsafe behavior",
            "Spam or inappropriate contact",
            "Other call issue",
          ].map((reason) => (
            <Setting
              key={reason}
              title={reason}
              icon="flag"
              onPress={safetyBusy ? undefined : () => void reportCallIssue(reason)}
            />
          ))}
        </SettingsGroup>
        {safetyError ? <Notice error>{safetyError}</Notice> : null}
        <Button
          title="Block this person and end call"
          icon="slash"
          variant="danger"
          loading={safetyBusy}
          onPress={() => void blockCallParticipant()}
        />
        <Button
          title="Close"
          variant="ghost"
          disabled={safetyBusy}
          onPress={() => setSafetyVisible(false)}
        />
      </BottomSheet>
    </Shell>
  );
}
export function CallsList() {
  const auth = useAuth();
  const d = useDemo();
  const { translate } = useLanguage();
  const isHost = d.hostStatus === "approved";
  // On desktop the header already shows the page name.
  const { isDesktop } = useLayout();
  const [filter, setFilter] = useState("All");
  const [menuCall, setMenuCall] = useState<string | null>(null);
  const [history, setHistory] = useState<Awaited<ReturnType<typeof fetchPhoneCallHistory>>>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const loadHistory = useCallback(async () => {
    if (!auth.demoPhone) {
      setHistory([]);
      return;
    }
    const rows = await fetchPhoneCallHistory(auth.demoPhone);
    setHistory(rows);
    setHistoryError("");
  }, [auth.demoPhone]);
  useEffect(() => {
    let active = true;
    const load = () => {
      void loadHistory()
        .catch((error) => {
          console.warn("Unable to load call history:", error);
          if (active) setHistoryError("We couldn't load your calls. Please check your connection and try again.");
        })
        .finally(() => { if (active) setHistoryLoading(false); });
    };
    load();
    const timer = setInterval(load, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [loadHistory]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try { await loadHistory(); }
    catch (error) {
      console.warn("Unable to refresh call history:", error);
      setHistoryError("We couldn't refresh your calls. Please check your connection and try again.");
    }
    finally { setRefreshing(false); }
  }, [loadHistory]);
  const list = history.filter(
    (x) =>
      filter === "All" ||
      x.call_type === filter.toLowerCase() ||
      x.status === filter.toLowerCase() ||
      (filter === "Incoming" && x.incoming) ||
      (filter === "Outgoing" && !x.incoming),
  );
  const dayLabel = (value: string) => {
    const date = new Date(value);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return translate("Today");
    if (date.toDateString() === yesterday.toDateString()) return translate("Yesterday");
    return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" });
  };
  const groups: { label: string; calls: typeof list }[] = [];
  for (const call of list) {
    const label = dayLabel(call.created_at);
    const group = groups.at(-1);
    if (group?.label === label) group.calls.push(call);
    else groups.push({ label, calls: [call] });
  }
  return (
    <Shell tab="Calls" refreshing={refreshing} onRefresh={refresh}>
      <View style={{ gap: 2 }}>
        {isDesktop ? null : <T variant="title">Calls</T>}
        <T variant="callout" color={c.secondary}>A little history. A reason to reconnect.</T>
      </View>
      <Chips
        compact
        items={["All", "Audio", "Video", "Missed", "Incoming", "Outgoing"]}
        selected={filter}
        onChange={setFilter}
      />
      {historyError ? <Notice tone="error">{historyError}</Notice> : null}
      {historyLoading ? <LoadingCards count={3} /> : groups.map((group) => (
        <SettingsGroup key={group.label} title={group.label}>
          {group.calls.map((call) => {
            const personId = `phone_${call.other_phone.replace("+", "")}`;
            const directoryPerson = people.find((item) => item.id === personId);
            const person = directoryPerson ?? {
              id: personId,
              name: isHost
                ? call.counterpart_display_name || (call.counterpart_username ? `@${call.counterpart_username}` : "Caller")
                : call.counterpart_display_name || "Conversation",
              age: 0,
              gender: "",
              city: "",
              languages: [],
              interests: [],
              bio: "",
              status: "Offline" as const,
              color: c.mint,
              ...(call.counterpart_avatar_url ? { photo: call.counterpart_avatar_url } : {}),
            };
            const canCallPerson = person.status === "Available";
            const missed = call.status !== "ended";
            const statusLabel = translate(call.status[0].toUpperCase() + call.status.slice(1));
            return (
              <View key={call.id}>
                <Row style={{ paddingHorizontal: 14, paddingVertical: 10, gap: space.md }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`View call details with ${person.name}`}
                    onPress={() => go(`/calls/detail/${call.id}`)}
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.md, minWidth: 0 }}
                  >
                    <Avatar person={person} size={46} />
                    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                      <T bold size={15} numberOfLines={1} color={missed ? c.danger : c.text}>
                        {person.name}
                      </T>
                      <Row style={{ gap: 5 }}>
                        <Icon
                          name={call.incoming ? "arrow-down-left" : "arrow-up-right"}
                          size={13}
                          color={missed ? c.danger : c.success}
                        />
                        <Icon name={call.call_type === "video" ? "video" : "phone"} size={12} color={c.muted} />
                        <T size={12.5} color={c.secondary} numberOfLines={1} style={{ flexShrink: 1 }}>
                          {missed
                            ? statusLabel
                            : `${duration(call.duration_seconds)} · ${new Date(call.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
                        </T>
                      </Row>
                      {!isHost && call.counterpart_is_host && call.counterpart_last_seen_at && !canCallPerson ? (
                        <T size={11} color={c.muted}>Last seen {formatLastSeen(call.counterpart_last_seen_at)}</T>
                      ) : null}
                    </View>
                  </Pressable>
                  {!isHost && canCallPerson && (
                    <CallHistoryActions key={person.id} personId={person.id} personName={person.name} />
                  )}
                  <IconButton
                    plain
                    icon="more-horizontal"
                    label={`More actions for ${person.name}`}
                    active={menuCall === call.id}
                    onPress={() => setMenuCall((v) => (v === call.id ? null : call.id))}
                  />
                </Row>
                {menuCall === call.id && (
                  <Row style={{ gap: 8, paddingHorizontal: 14, paddingBottom: 12 }}>
                    <Button title="Message" icon="message-circle" variant="secondary" size="sm" style={{ flex: 1 }} onPress={() => go(`/chat/${person.id}`)} />
                    <Button title="Details" icon="file-text" variant="secondary" size="sm" style={{ flex: 1 }} onPress={() => go(`/calls/detail/${call.id}`)} />
                    <Button title="Report" icon="flag" variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => go(`/report/${person.id}`)} />
                  </Row>
                )}
              </View>
            );
          })}
        </SettingsGroup>
      ))}
      {!historyLoading && !historyError && !list.length && (
        <Empty
          icon="phone"
          title={filter === "All" ? "No calls here yet" : "No matching calls"}
          message={filter === "All" ? "A hello could be the start of something good." : "Try another filter to see more calls."}
          action={filter === "All" ? "Explore people" : "Show all calls"}
          onPress={() => filter === "All" ? go("/explore") : setFilter("All")}
        />
      )}
    </Shell>
  );
}

function CallHistoryActions({
  personId,
  personName,
}: {
  personId: string;
  personName: string;
}) {
  const hostPhone = personId.startsWith("phone_")
    ? `+${personId.slice("phone_".length)}`
    : "";
  const capabilities = usePhoneHostCallCapabilities(hostPhone);
  if (!capabilities || (!capabilities.audio && !capabilities.video)) return null;
  return (
    <>
      {capabilities.audio && (
        <IconButton
          plain
          icon="phone"
          label={`Audio call ${personName}`}
          onPress={() => go(`/calls/outgoing/${personId}?type=audio`)}
        />
      )}
      {capabilities.video && (
        <IconButton
          plain
          icon="video"
          label={`Video call ${personName}`}
          onPress={() => go(`/calls/outgoing/${personId}?type=video`)}
        />
      )}
    </>
  );
}

export function CallDetail({
  id,
  result,
  status,
}: {
  id: string;
  result?: boolean;
  status?: string;
}) {
  const d = useDemo();
  const auth = useAuth();
  const hostViewer = d.hostStatus === "approved";
  // Only male members pay for calls, whichever side started the call.
  const memberPays = d.paid && d.profile.gender === "Male" && !hostViewer;
  const localCall =
    d.calls.find((x) => x.id === id) ||
    d.calls.find((x) => x.person === id);
  const call = localCall ?? {
    id,
    person: id,
    type: "audio" as const,
    status: status || "Ended",
    seconds: 0,
    incoming: hostViewer,
  };
  const [summary, setSummary] = useState<Awaited<
    ReturnType<typeof fetchPhoneCallSummary>
  > | null>(null);
  const [summaryError, setSummaryError] = useState("");
  const p = personFor(call.person);
  const hostPhone = call.person.startsWith("phone_")
    ? `+${call.person.slice("phone_".length)}`
    : "";
  const callCapabilities = usePhoneHostCallCapabilities(hostPhone);
  const sessionId = /^[0-9a-f-]{36}$/.test(call.id) ? call.id : "";
  useEffect(() => {
    if (!sessionId || !auth.demoPhone) return;
    let active = true;
    void fetchPhoneCallSummary(sessionId, auth.demoPhone)
      .then((value) => {
        if (active) {
          setSummary(value);
          setSummaryError("");
        }
      })
      .catch((error) => {
        console.error("Failed to load call summary:", error);
        if (active) setSummaryError("Call details could not be loaded. Pull to refresh and try again.");
      });
    if (!call.incoming) {
      void d.refreshWalletBalance().catch((error) =>
        console.error("Failed to refresh the caller wallet for the receipt:", error),
      );
    }
    return () => {
      active = false;
    };
  }, [auth.demoPhone, call.incoming, d.refreshWalletBalance, sessionId]);
  const displaySeconds = summary?.duration_seconds ?? call.seconds;
  const displayCoins = summary?.coins_charged ?? call.chargedCoins;
  const displayStatus = summary?.status ?? status ?? call.status;
  const noOneAvailable = status === "No one available";
  const counterpartName = hostViewer
    ? summary?.counterpart_display_name ||
      (summary?.counterpart_username ? `@${summary.counterpart_username}` : "Caller")
    : summary?.counterpart_is_host
      ? summary.counterpart_display_name || p.name
      : p.name;
  const counterpart = {
    ...p,
    name: counterpartName,
    photo: summary?.counterpart_avatar_url ?? p.photo,
  };
  const canCallAgain =
    d.profile.gender === "Male" && d.hostStatus !== "approved" && p.status === "Available";
  const callAgainType = summary?.call_type ?? call.type;
  if (result && noOneAvailable)
    return (
      <Shell title="Find someone new">
        <Empty
          icon="users"
          title="No one is available right now"
          message="We tried every available Host, but no one could take your call. No coins were used. Try again in a few minutes."
          action="Browse people"
          onPress={() => router.replace("/search" as never)}
        />
        <Button title="Back to calls" variant="secondary" onPress={() => router.replace("/calls" as never)} />
      </Shell>
    );
  return (
    <Shell title={result ? "Call summary" : "Call details"}>
      <View style={{ alignItems: "center", gap: 12, padding: 14 }}>
        <Avatar person={counterpart} size={84} />
        <T size={23} bold>
          {result ? `Call ${displayStatus.toLowerCase()}` : counterpartName}
        </T>
        <T color={c.secondary}>
          {counterpartName} · {summary?.call_type ?? call.type} call
        </T>
        <Badge text={displayStatus.charAt(0).toUpperCase() + displayStatus.slice(1).toLowerCase()} tone={/missed|rejected/i.test(displayStatus) ? "warning" : /cancelled/i.test(displayStatus) ? "info" : "success"} />
      </View>
      {summaryError ? <Notice error>{summaryError}</Notice> : null}
      <Card>
        <Setting
          title="Duration"
          detail={duration(displaySeconds)}
          icon="clock"
        />
      {memberPays && (
          <Setting
            title="Amount"
            detail={
              summary
                ? `${displayCoins ?? 0} coins spent`
                : displaySeconds
                  ? "Loading call details…"
                  : "0 coins · not connected"
            }
            icon="credit-card"
          />
        )}
        {memberPays && (
          <Setting
            title="Available coins"
            detail={coins(d.balance)}
            icon="credit-card"
          />
        )}
      </Card>
      <Button
        title="Send a message"
        icon="message-circle"
        onPress={() => go(hostViewer ? "/messages" : `/chat/${p.id}`)}
      />
      {canCallAgain && callCapabilities?.[callAgainType] === true && (
        <Button
          title="Call again"
          variant="secondary"
          icon="phone"
          onPress={() => go(`/calls/outgoing/${p.id}?type=${callAgainType}`)}
        />
      )}
      {memberPays && d.balance < 20 && (
        <Notice tone="warning" title="Your balance is running low">Add coins to make another call.</Notice>
      )}
      {!hostViewer && d.profile.gender === "Male" && p.status !== "Available" && (
        <Notice tone={p.status === "Busy" ? "warning" : "info"} title={p.status === "Busy" ? "Host is on another call" : "Host is offline"}>
          {p.status === "Busy" ? "Try again in a little while, or send a message." : "You can send a message now or call when they’re back online."}
        </Notice>
      )}
      <Button
        title="Report a problem"
        variant="secondary"
        onPress={() => go(`/report/${p.id}`)}
      />
      {d.later && (
        <Button
          title="Rate call"
          variant="secondary"
          onPress={() => go(`/rate/${p.id}`)}
        />
      )}
      <Button
        title="Back to calls"
        variant="secondary"
        onPress={() => router.replace("/calls" as never)}
      />
    </Shell>
  );
}
