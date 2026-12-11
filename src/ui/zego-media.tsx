import { fetchZegoCallToken, normalizeCallNetworkQuality, type CallNetworkQuality } from "@/data/zego";
import { callBluetoothPermissions, setAndroidCallUiSpeaker } from "@/data/android-incoming-calls";
import { resetNativeCallAudio, setNativeCallSpeaker } from "@/data/call-sounds";
import { useAuth } from "@/data/auth";
import React, { useEffect, useRef, useState } from "react";
import {
    findNodeHandle,
    PermissionsAndroid,
    Platform,
    StyleSheet,
    View,
    type View as ViewType,
} from "react-native";
import type {
    ZegoPublishChannel,
    ZegoView,
} from "zego-express-engine-reactnative/lib/ZegoExpressDefines";
import type ZegoExpressEngine from "zego-express-engine-reactnative/lib/ZegoExpressEngine";

type Props = {
  sessionId: string;
  phone: string;
  video: boolean;
  muted: boolean;
  camera: boolean;
  front: boolean;
  speaker: boolean;
  /** Shown only until the other participant's video stream arrives. */
  videoPlaceholder?: React.ReactNode;
  onStatus?: (status: string) => void;
  onNetworkQuality?: (quality: CallNetworkQuality) => void;
  onError?: (message: string) => void;
  onCameraSwitchError?: (requestedFront: boolean, error: unknown) => void;
  onSafetyViolation?: (resumeScanning: () => void) => void;
};

type ZegoModule = typeof import("zego-express-engine-reactnative");
// Zego is a process-wide singleton. Finish the previous room's cleanup before
// another screen creates it, including React development remounts.
let rtcLifecycle: Promise<void> = Promise.resolve();

function getZegoModule(): ZegoModule | null {
  if (Platform.OS === "web") return null;
  return require("zego-express-engine-reactnative") as ZegoModule;
}

export function ZegoMedia({
  sessionId,
  phone,
  video,
  muted,
  camera,
  front,
  speaker,
  videoPlaceholder,
  onStatus,
  onNetworkQuality,
  onError,
  onCameraSwitchError,
  onSafetyViolation,
}: Props) {
  const authContext = useAuth();
  const getIdentityTokenRef = useRef(authContext.getIdentityToken);
  getIdentityTokenRef.current = authContext.getIdentityToken;
  const localRef = useRef<ViewType>(null);
  const remoteRef = useRef<ViewType>(null);
  const engineRef = useRef<ZegoExpressEngine | null>(null);
  const roomRef = useRef("");
  const publishedRef = useRef(false);
  const remoteStreamRef = useRef("");
  const audioRouteQueue = useRef(Promise.resolve());
  const [remoteStream, setRemoteStream] = useState(false);
  const [textureView, setTextureView] = useState<React.ComponentType | null>(null);
  const callbacks = useRef({
    onStatus,
    onNetworkQuality,
    onError,
    onCameraSwitchError,
    onSafetyViolation,
  });
  callbacks.current = {
    onStatus,
    onNetworkQuality,
    onError,
    onCameraSwitchError,
    onSafetyViolation,
  };
  const controls = useRef({ muted, camera, front, speaker });
  controls.current = { muted, camera, front, speaker };

  useEffect(() => {
    let disposed = false;
    let engine: ZegoExpressEngine | null = null;
    const onStatus = (value: string) => { if (!disposed) callbacks.current.onStatus?.(value); };
    const onError = (value: string) => {
      if (!disposed) {
        console.error("[RTC] media failure", value);
        callbacks.current.onError?.(value);
      }
    };
    const zego = getZegoModule();
    if (!zego) {
      onStatus?.("Call service is unavailable in this app build.");
      return;
    }
    setTextureView(() => zego.ZegoTextureView);

    const start = async () => {
      try {
        if (disposed) return;
        if (Platform.OS === "android") {
          const required = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
          if (video) required.push(PermissionsAndroid.PERMISSIONS.CAMERA);
          const bluetooth = callBluetoothPermissions();
          const granted = await PermissionsAndroid.requestMultiple([...required, ...bluetooth]);
          if (required.some((permission) => granted[permission] !== PermissionsAndroid.RESULTS.GRANTED))
            throw new Error(video ? "Allow microphone and camera access to join this call." : "Allow microphone access to join this call.");
          // The call engine reads Bluetooth headsets as it starts, which
          // needs "Nearby devices". If it was declined the call still goes
          // ahead: only a connected Bluetooth headset depends on it.
          if (disposed) return;
        }
        onStatus?.(video ? "Getting your camera ready…" : "Getting your microphone ready…");
        const identityToken = await getIdentityTokenRef.current();
        const auth = await fetchZegoCallToken(
          sessionId,
          phone,
          identityToken,
        );
        if (disposed) return;
        onStatus?.("Connecting…");
        // Audio calls use the video-call setup too, with the camera left
        // off (no video is sent). Its sound is much clearer: the voice-call
        // setup sounded muffled on both sides.
        const profile = new zego.ZegoEngineProfile(
          auth.appId,
          "",
          zego.ZegoScenario.StandardVideoCall,
        );
        engine = await zego.default.createEngineWithProfile(profile);
        if (disposed) return;
        engineRef.current = engine;
        const activeEngine = engine;
        let publishing = false;
        let playing = false;
        let routedWhileLive = false;
        // Sends sound to the loudspeaker or earpiece. Runs in order with the
        // speaker button's changes, and through Android directly as well:
        // the call engine alone cannot leave Bluetooth earbuds.
        const applyAudioRoute = () => {
          const operation = audioRouteQueue.current.then(async () => {
            if (engineRef.current !== activeEngine) return;
            await activeEngine.setAudioRouteToSpeaker(controls.current.speaker);
            await setNativeCallSpeaker(controls.current.speaker);
            await setAndroidCallUiSpeaker(sessionId, controls.current.speaker);
            if (__DEV__)
              console.info("[RTC] audio route", await activeEngine.getAudioRouteType());
          }).catch((error) => {
            console.warn("[RTC] unable to set the audio route", error);
          });
          audioRouteQueue.current = operation;
          return operation;
        };
        const reportConnection = () => {
          // The engine picks its own output when sound starts flowing, so
          // apply the person's choice again once both directions are live.
          if (publishing && playing && !routedWhileLive) {
            routedWhileLive = true;
            void applyAudioRoute();
          }
          onStatus(publishing && playing ? "Connected" : "Waiting for the other participant…");
        };
        activeEngine.on("publisherStateUpdate", (_stream, state, errorCode) => {
          if (disposed) return;
          console.info("[RTC] publisher state", state, "code", errorCode);
          publishing = state === zego.ZegoPublisherState.Publishing;
          if (errorCode && state === zego.ZegoPublisherState.NoPublish)
            onError("Microphone could not start.");
          else reportConnection();
        });
        activeEngine.on("playerStateUpdate", (_stream, state, errorCode) => {
          if (disposed) return;
          console.info("[RTC] playback state", state, "code", errorCode);
          playing = state === zego.ZegoPlayerState.Playing;
          if (errorCode && state === zego.ZegoPlayerState.NoPlay)
            onError("Call sound could not start.");
          else reportConnection();
        });
        activeEngine.on("networkQuality", (userId, upstream, downstream) => {
          if (!disposed && (!userId || userId === auth.userId))
            callbacks.current.onNetworkQuality?.(
              normalizeCallNetworkQuality(upstream, downstream),
            );
        });
        if (__DEV__) {
          let localLogAt = 0;
          let remoteLogAt = 0;
          activeEngine.on("capturedSoundLevelUpdate", level => {
            if (!disposed && Date.now() - localLogAt > 5000) {
              localLogAt = Date.now(); console.info("[RTC] microphone level", Math.round(level));
            }
          });
          activeEngine.on("remoteSoundLevelUpdate", levels => {
            if (!disposed && Date.now() - remoteLogAt > 5000) {
              remoteLogAt = Date.now(); console.info("[RTC] received audio level", Math.round(Math.max(0, ...Object.values(levels))));
            }
          });
          await activeEngine.startSoundLevelMonitor(undefined);
        }
        const audioSourceResult = await activeEngine.setAudioSource(zego.ZegoAudioSourceType.Microphone, undefined);
        if (audioSourceResult !== 0) throw new Error(`Microphone source setup failed (${audioSourceResult}).`);
        await activeEngine.enableAudioCaptureDevice(true);
        await activeEngine.muteMicrophone(controls.current.muted);
        await activeEngine.muteSpeaker(false);
        await activeEngine.setCaptureVolume(100);
        await activeEngine.mutePublishStreamAudio(controls.current.muted, undefined);
        await activeEngine.enableCamera(video && controls.current.camera, undefined);
        if (video) await activeEngine.useFrontCamera(controls.current.front, undefined);
        if (disposed) return;
        roomRef.current = auth.roomId;
        activeEngine.on("roomStreamUpdate", async (_room, updateType, streams) => {
          if (disposed) return;
          try {
          if (updateType === zego.ZegoUpdateType.Add) {
            for (const stream of streams) {
              if (!stream?.streamID || stream.streamID === `aasai_${auth.userId}`) continue;
              const tag = findNodeHandle(remoteRef.current);
              const view: ZegoView | undefined =
                video && tag
                  ? new zego.ZegoView(tag, zego.ZegoViewMode.AspectFill, 0)
                  : undefined;
              await activeEngine.startPlayingStream(stream.streamID, view, undefined);
              await activeEngine.mutePlayStreamAudio(stream.streamID, false);
              await activeEngine.setPlayVolume(stream.streamID, 100);
              if (disposed) return;
              remoteStreamRef.current = stream.streamID;
              setRemoteStream(true);
            }
          } else {
            for (const stream of streams) {
              if (stream?.streamID !== remoteStreamRef.current) continue;
              await activeEngine.stopPlayingStream(stream.streamID);
              remoteStreamRef.current = "";
              setRemoteStream(false);
            }
          }
          } catch { onError("The other participant’s sound could not start."); }
        });
        activeEngine.on("roomStateChanged", (_room, reason, errorCode) => {
          if (reason === zego.ZegoRoomStateChangedReason.Logined)
            onStatus?.("Waiting for the other participant…");
          if (reason === zego.ZegoRoomStateChangedReason.Reconnecting)
            onStatus?.("Reconnecting");
          if (reason === zego.ZegoRoomStateChangedReason.ReconnectFailed)
            onError?.("The network connection could not be restored.");
          if (reason === zego.ZegoRoomStateChangedReason.LoginFailed)
            onError?.("The call could not connect.");
        });
        const user = new zego.ZegoUser(auth.userId, auth.userId);
        const config = new zego.ZegoRoomConfig(2, true, auth.token);
        const login = await activeEngine.loginRoom(auth.roomId, user, config);
        if (disposed) return;
        if (login.errorCode) {
          onError?.("The call could not connect.");
          return;
        }
        await applyAudioRoute();
        onStatus?.("Joining call…");
        const channel: ZegoPublishChannel | undefined = undefined;
        if (video) {
          const tag = findNodeHandle(localRef.current);
          if (tag) {
            const view = new zego.ZegoView(tag, zego.ZegoViewMode.AspectFill, 0);
            await activeEngine.startPreview(view, channel);
          }
        }
        await activeEngine.startPublishingStream(`aasai_${auth.userId}`, channel, undefined);
        publishedRef.current = true;
        void applyAudioRoute();
        reportConnection();
      } catch (error) {
        if (!disposed)
          onError?.(error instanceof Error ? error.message : "Unable to start media.");
      }
    };
    rtcLifecycle = rtcLifecycle.then(start).catch(error => onError(String(error)));
    return () => {
      disposed = true;
      const cleanup = async () => {
        if (!engine) return;
        try {
          if (remoteStreamRef.current)
            await engine.stopPlayingStream(remoteStreamRef.current);
          if (publishedRef.current) await engine.stopPublishingStream(undefined);
          if (roomRef.current) await engine.logoutRoom(roomRef.current);
          await zego.default.destroyEngine();
          await resetNativeCallAudio();
        } catch (error) {
          console.warn("Failed to clean up ZEGOCLOUD media:", error);
        } finally {
          engineRef.current = null;
          publishedRef.current = false;
          remoteStreamRef.current = "";
        }
      };
      rtcLifecycle = rtcLifecycle.then(cleanup);
    };
  }, [sessionId, phone, video]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const operation = audioRouteQueue.current.then(async () => {
      if (engineRef.current !== engine) return;
      await engine.setAudioRouteToSpeaker(speaker);
      await setNativeCallSpeaker(speaker);
      await setAndroidCallUiSpeaker(sessionId, speaker);
      if (__DEV__)
        console.info("[RTC] audio route", await engine.getAudioRouteType());
    });
    audioRouteQueue.current = operation.catch((error) => {
      console.warn("[RTC] unable to change audio route", error);
    });
  }, [sessionId, speaker]);

  useEffect(() => {
    const engine = engineRef.current;
    if (engine) {
      void engine.muteMicrophone(muted);
      void engine.mutePublishStreamAudio(muted, undefined);
    }
  }, [muted]);

  useEffect(() => {
    const engine = engineRef.current;
    if (engine && video) void engine.enableCamera(camera, undefined);
  }, [camera, video]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !video) return;
    void (async () => {
      await engine.useFrontCamera(front, undefined);
      // Some phones keep showing the previous camera until the preview is
      // attached again; attaching it again is safe while it is running.
      const zego = getZegoModule();
      const tag = findNodeHandle(localRef.current);
      if (zego && tag && publishedRef.current && engineRef.current === engine)
        await engine.startPreview(
          new zego.ZegoView(tag, zego.ZegoViewMode.AspectFill, 0),
          undefined,
        );
    })().catch((error) => {
      console.warn("[RTC] unable to switch camera", error);
      callbacks.current.onCameraSwitchError?.(front, error);
    });
  }, [front, video]);

  if (Platform.OS === "web") return null;
  // RCTZegoTextureView is a native view and cannot safely receive border/radius
  // properties with Fabric. Keep the visual frame on a normal RN View instead.
  const localVideo = (
    <View style={styles.localFrame} pointerEvents="none">
      {textureView
        ? React.createElement(textureView, {
            ref: localRef,
            style: styles.localTexture,
          } as never)
        : <View ref={localRef} style={styles.localTexture} />}
    </View>
  );
  const remoteVideo = textureView
    ? React.createElement(textureView, {
        ref: remoteRef,
        style: styles.remote,
      } as never)
    : <View ref={remoteRef} style={styles.remote} />;
  return (
    <View style={styles.media}>
      {video && remoteVideo}
      {!remoteStream && video && (
        <View style={styles.remotePlaceholder}>{videoPlaceholder}</View>
      )}
      {video && localVideo}
      {!video && <View style={styles.audioIndicator} />}
    </View>
  );
}

const styles = StyleSheet.create({
  media: { ...StyleSheet.absoluteFill },
  localFrame: {
    position: "absolute", top: 84, right: 16, width: 108, height: 152, zIndex: 2,
    borderRadius: 18, borderWidth: 2, borderColor: "rgba(255,255,255,0.35)", overflow: "hidden",
    backgroundColor: "#1e1548",
  },
  localTexture: { width: "100%", height: "100%" },
  remote: { ...StyleSheet.absoluteFill, zIndex: 0 },
  remotePlaceholder: {
    ...StyleSheet.absoluteFill, zIndex: 1, backgroundColor: "#120a32",
    alignItems: "center", justifyContent: "center",
  },
  audioIndicator: { width: 1, height: 1 },
});
