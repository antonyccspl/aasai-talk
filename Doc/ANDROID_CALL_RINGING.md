# Android audio/video ringing

- Caller: local ringback starts after a ringing session is created. Audio defaults to earpiece; video defaults to speaker. Speaker toggle is available before acceptance and carries into the connected call.
- Host: the system-selected ringtone plays while the incoming call screen is active. Silent/vibrate mode, zero ring volume and Do Not Disturb are not overridden. Existing vibration remains.
- Tones stop on accept, decline, cancel, remote end, screen cleanup, app backgrounding and audio focus loss. Native ringing has a 60-second safety cutoff.
- A native Android rebuild is required, not just a JavaScript reload. `native/CallSoundsPackage.kt` and `plugins/with-call-sounds.js` preserve the module through Expo prebuild.
- Microphone permission and MODIFY_AUDIO_SETTINGS are included in the native manifest and app configuration.

## Android calls while the app is closed

- Every signed-in Android device registers for call alerts automatically on
  app start (Pushy, `ensureAndroidCallAlerts` in `src/data/push-notifications.ts`).
  Hosts do not need to open Settings. Logging out removes the device.
- A host is callable while their availability switch is on, even with the app
  closed. The caller's app asks the `push-notifications` function to send the
  alert; if the host has no registered device and is not in the app, the call
  is marked missed.
- On the phone, the Pushy listener runs even when the app is swiped away:
  - Full-screen call screen (Android Telecom via CallKeep) with the system
    ringtone, when the Phone account is enabled and its permissions are
    granted (Settings > Notifications > Enable Android call alerts).
  - Otherwise: the phone's ringtone (respects silent mode and ring volume) plus
    an "Incoming call" notification. Tapping it opens the incoming-call screen.
  - Ringing stops when the caller cancels ("call ended" push) or when the call
    expires (60 seconds), even if the caller's app is gone.
- Android battery restrictions can still stop alerts. Hosts should allow
  background running (button in the same Settings card) and, on Xiaomi, Vivo,
  Oppo and Realme, turn on Autostart. A force-stopped app gets no alerts.
- Changes here need a new native build (EAS), not just a JavaScript update.

## Test on both devices

1. Install the new development APK on both devices and load the same Metro server.
2. Keep both apps open. Set the Host phone to normal ring mode and raise ringtone volume.
3. Start an audio call. Check caller ringback through the earpiece, then toggle speaker. Host should hear its selected ringtone and immediately see Accept/Decline.
4. Accept: both ringing sounds must stop before RTC media begins. Check two-way audio and speaker switching.
5. Repeat with video. Check remote video, local inset preview, camera flip, mute and camera toggle.
6. Test cancel before acceptance, reject, no answer and rapid accept/cancel. No sound should remain after the call ends.

The in-app ringing checks above verify foreground behavior. iOS ringtone and
native call-screen integration are not implemented.
