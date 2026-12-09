import { fetchZegoCallToken, normalizeCallNetworkQuality, type CallNetworkQuality } from "@/data/zego";
import { useAuth } from "@/data/auth";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ZegoExpressEngine } from "zego-express-engine-webrtc";

type Props = {
  sessionId: string;
  phone: string;
  video: boolean;
  muted: boolean;
  camera: boolean;
  front: boolean;
  speaker: boolean;
  videoPlaceholder?: React.ReactNode;
  onStatus?: (status: string) => void;
  onNetworkQuality?: (quality: CallNetworkQuality) => void;
  onError?: (message: string) => void;
  onCameraSwitchError?: (requestedFront: boolean, error: unknown) => void;
  onSafetyViolation?: (resumeScanning: () => void) => void;
};

let webRtcLifecycle: Promise<void> = Promise.resolve();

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
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<ZegoExpressEngine | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamIdRef = useRef("");
  const roomIdRef = useRef("");
  const [remoteStream, setRemoteStream] = useState(false);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [audioPlaybackConfirmed, setAudioPlaybackConfirmed] = useState(false);
  const controlsRef = useRef({ muted, camera, front, speaker });
  controlsRef.current = { muted, camera, front, speaker };
  const callbacksRef = useRef({
    onStatus,
    onNetworkQuality,
    onError,
    onCameraSwitchError,
    onSafetyViolation,
  });
  callbacksRef.current = {
    onStatus,
    onNetworkQuality,
    onError,
    onCameraSwitchError,
    onSafetyViolation,
  };

  useEffect(() => {
    let disposed = false;
    let engine: ZegoExpressEngine | null = null;
    let localStream: MediaStream | null = null;
    let roomLoggedIn = false;
    let publishing = false;
    let playing = false;
    let localStreamId = "";

    const reportStatus = () => {
      if (!disposed)
        callbacksRef.current.onStatus?.(
          publishing && playing
            ? "Connected"
            : roomLoggedIn
              ? "Waiting for the other participant…"
              : "Connecting…",
        );
    };

    const playRemoteStream = async (streamId: string) => {
      if (!engine || disposed || streamId === localStreamId) return;
      try {
        const stream = await engine.startPlayingStream(streamId);
        if (disposed) {
          engine.stopPlayingStream(streamId);
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        remoteStreamIdRef.current = streamId;
        const element = video ? remoteVideoRef.current : remoteAudioRef.current;
        if (!element) throw new Error("The remote media element is unavailable.");
        if (!video) setAudioPlaybackConfirmed(false);
        stream.getAudioTracks().forEach((track) => {
          track.enabled = true;
        });
        element.srcObject = stream;
        element.muted = false;
        element.volume = 1;
        try {
          await element.play();
          setAudioPlaybackBlocked(false);
        } catch {
          setAudioPlaybackBlocked(true);
        }
        playing = true;
        setRemoteStream(true);
        reportStatus();
      } catch (error) {
        if (!disposed)
          callbacksRef.current.onError?.(
            error instanceof Error ? error.message : "Could not play the other participant's media.",
          );
      }
    };

    const start = async () => {
      try {
        callbacksRef.current.onStatus?.(video ? "Getting your camera ready…" : "Getting your microphone ready…");
        const identityToken = await getIdentityTokenRef.current();
        const token = await fetchZegoCallToken(
          sessionId,
          phone,
          identityToken,
        );
        if (disposed) return;
        if (!token.webServerUrl)
          throw new Error("ZEGO WebRTC server URL is not configured for browser calls.");
        roomIdRef.current = token.roomId;

        engine = new ZegoExpressEngine(token.appId, token.webServerUrl, {
          scenario: 0,
        });
        engineRef.current = engine;
        const requirements = await engine.checkSystemRequirements();
        if (!(requirements as { webRTC?: boolean }).webRTC)
          throw new Error("This browser does not support secure real-time calls. Try the latest Chrome, Edge, Safari, or Firefox.");
        localStreamId = `aasai_${token.userId}`;

        engine.on("publisherStateUpdate", (result) => {
          if (!disposed && result.errorCode)
            callbacksRef.current.onError?.("Your microphone or camera stream could not start.");
        });

        engine.on("roomStreamUpdate", (_roomId, updateType, streams) => {
          if (disposed) return;
          if (updateType === "ADD") {
            for (const stream of streams) void playRemoteStream(stream.streamID);
          } else {
            for (const stream of streams) {
              if (stream.streamID !== remoteStreamIdRef.current) continue;
              engine?.stopPlayingStream(stream.streamID);
              remoteStreamIdRef.current = "";
              playing = false;
              setRemoteStream(false);
              reportStatus();
            }
          }
        });
        engine.on("networkQuality", (userId, upstream, downstream) => {
          if (!disposed && (!userId || userId === token.userId))
            callbacksRef.current.onNetworkQuality?.(
              normalizeCallNetworkQuality(upstream, downstream),
            );
        });
        engine.on("roomStateChanged", (_roomId, reason) => {
          if (disposed) return;
          if (reason === "RECONNECTING")
            callbacksRef.current.onStatus?.("Reconnecting");
          else if (reason === "RECONNECTED") reportStatus();
          else if (reason === "RECONNECT_FAILED")
            callbacksRef.current.onError?.("The network connection could not be restored.");
        });

        roomLoggedIn = await engine.loginRoom(
          token.roomId,
          token.token,
          { userID: token.userId, userName: token.userId },
          { userUpdate: true },
        );
        if (!roomLoggedIn) throw new Error("ZEGO could not join the call room.");
        if (disposed) return;

        localStream = await engine.createStream({
          camera: {
            audio: true,
            video: video && controlsRef.current.camera,
            videoQuality: 2,
            facingMode: controlsRef.current.front ? "user" : "environment",
          },
        });
        localStreamRef.current = localStream;
        if (video && localVideoRef.current) {
          localVideoRef.current.srcObject = localStream;
          localVideoRef.current.muted = true;
          await localVideoRef.current.play().catch(() => undefined);
        }
        localStream.getAudioTracks().forEach((track) => {
          track.enabled = !controlsRef.current.muted;
        });
        localStream.getVideoTracks().forEach((track) => {
          track.enabled = controlsRef.current.camera;
        });

        callbacksRef.current.onStatus?.("Joining call…");
        // This SDK method returns void. Publishing failure is reported through
        // publisherStateUpdate, not a return value.
        // H.264 is the video format the Android/iPhone app plays; never let
        // the browser fall back to another one.
        engine.startPublishingStream(localStreamId, localStream, { videoCodec: "H264" });
        publishing = true;
        reportStatus();
      } catch (error) {
        if (!disposed)
          callbacksRef.current.onError?.(
            error instanceof Error ? error.message : "Unable to start browser call media.",
          );
      }
    };

    webRtcLifecycle = webRtcLifecycle.then(start).catch((error) => {
      if (!disposed)
        callbacksRef.current.onError?.(
          error instanceof Error ? error.message : "Unable to start browser call media.",
        );
    });

    return () => {
      disposed = true;
      webRtcLifecycle = webRtcLifecycle.then(async () => {
        if (engine && localStreamId) engine.stopPublishingStream(localStreamId);
        if (engine && remoteStreamIdRef.current)
          engine.stopPlayingStream(remoteStreamIdRef.current);
        if (localStream) engine?.destroyStream(localStream);
        localStream?.getTracks().forEach((track) => track.stop());
        const remoteElement = video ? remoteVideoRef.current : remoteAudioRef.current;
        if (remoteElement) {
          const stream = remoteElement.srcObject;
          remoteElement.pause();
          remoteElement.srcObject = null;
          if (stream instanceof MediaStream)
            stream.getTracks().forEach((track) => track.stop());
        }
        if (roomLoggedIn) engine?.logoutRoom(roomIdRef.current);
        engine?.destroyEngine();
        if (engineRef.current === engine) engineRef.current = null;
        if (localStreamRef.current === localStream) localStreamRef.current = null;
        roomIdRef.current = "";
        remoteStreamIdRef.current = "";
        setRemoteStream(false);
      });
    };
  }, [sessionId, phone, video]);

  useEffect(() => {
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }, [muted]);

  useEffect(() => {
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = camera;
    });
  }, [camera]);

  // Switching cameras: phone browsers ignore a facingMode change on the
  // running track, and most cannot open a second camera while one is in use.
  // So stop the current camera, open the other one and swap it into the
  // published stream, which the other side (app or browser) keeps playing.
  const appliedFrontRef = useRef(front);
  useEffect(() => {
    const engine = engineRef.current;
    const localStream = localStreamRef.current;
    const oldTrack = localStream?.getVideoTracks()[0];
    if (!engine || !localStream || !oldTrack || appliedFrontRef.current === front) return;
    appliedFrontRef.current = front;
    void (async () => {
      oldTrack.stop();
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: front ? "user" : "environment" },
      });
      const newTrack = media.getVideoTracks()[0];
      if (!newTrack) throw new Error("No camera found.");
      newTrack.enabled = controlsRef.current.camera;
      await engine.replaceTrack(localStream, newTrack);
      if (!localStream.getVideoTracks().includes(newTrack)) {
        localStream.getVideoTracks().forEach((track) => localStream.removeTrack(track));
        localStream.addTrack(newTrack);
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStream;
        await localVideoRef.current.play().catch(() => undefined);
      }
    })().catch((error) => {
      console.warn("[RTC] unable to switch browser camera", error);
      appliedFrontRef.current = !front;
      callbacksRef.current.onCameraSwitchError?.(front, error);
    });
  }, [front]);

  // Browsers cannot choose the loudspeaker or earpiece, so the app hides the
  // Speaker button on the web and the other person's sound always plays.
  useEffect(() => {
    const element = video ? remoteVideoRef.current : remoteAudioRef.current;
    if (!remoteStream || !element) return;
    element.muted = false;
    void element.play()
      .then(() => setAudioPlaybackBlocked(false))
      .catch(() => setAudioPlaybackBlocked(true));
  }, [remoteStream, video]);

  const enableRemoteAudio = async () => {
    const element = video ? remoteVideoRef.current : remoteAudioRef.current;
    if (!element) return;
    const stream = element.srcObject;
    if (stream instanceof MediaStream)
      stream.getAudioTracks().forEach((track) => {
        track.enabled = true;
      });
    element.muted = false;
    element.volume = 1;
    try {
      await element.play();
      setAudioPlaybackBlocked(false);
      setAudioPlaybackConfirmed(true);
    } catch {
      setAudioPlaybackBlocked(true);
      setAudioPlaybackConfirmed(false);
    }
  };

  return (
    <View style={video
      ? { width: "100%", height: "100%", minHeight: 220, position: "relative", alignItems: "center", justifyContent: "center", backgroundColor: "#0f0a26", overflow: "hidden" }
      : { width: "100%", height: audioPlaybackBlocked || (remoteStream && !audioPlaybackConfirmed) ? 64 : 1, minHeight: audioPlaybackBlocked || (remoteStream && !audioPlaybackConfirmed) ? 64 : 1, position: "relative", alignItems: "center", justifyContent: "center", backgroundColor: "transparent", overflow: "visible" }}>
      {video ? (
        <>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
          />
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            style={{ position: "absolute", top: 84, right: 16, width: 108, height: 152, objectFit: "cover", borderRadius: 18, border: "2px solid rgba(255,255,255,0.35)", boxShadow: "0 8px 24px rgba(0,0,0,0.35)", backgroundColor: "#1e1548", zIndex: 2 }}
          />
        </>
      ) : (
        <audio ref={remoteAudioRef} autoPlay />
      )}
      {!remoteStream && videoPlaceholder ? (
        <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center", backgroundColor: "#0f0a26" }}>
          {videoPlaceholder}
        </View>
      ) : null}
      {audioPlaybackBlocked || (remoteStream && !audioPlaybackConfirmed) ? (
        <Pressable accessibilityRole="button" onPress={() => void enableRemoteAudio()} style={{ position: "absolute", bottom: video ? 170 : 12, zIndex: 5, alignSelf: "center", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 22, backgroundColor: "#fff" }}>
          <Text style={{ color: "#120a32", fontWeight: "600" }}>
            {audioPlaybackBlocked ? "Tap to enable call audio" : "Can't hear? Tap for audio"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
