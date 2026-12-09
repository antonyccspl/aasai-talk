package com.anonymous.aasaitalk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.*
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Saves the last crash (native, or a fatal JavaScript error, which React Native
 * rethrows as a native exception) to a private file before Android closes the
 * app. The app uploads it on the next launch so the cause can be fixed.
 */
object CrashRecorder {
  private const val FILE_NAME = "aasai-last-crash.txt"
  @Volatile private var installed = false

  fun install(context: Context) {
    if (installed) return
    installed = true
    val app = context.applicationContext
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      try {
        val trace = StringWriter().also { error.printStackTrace(PrintWriter(it)) }.toString()
        val header = "time=${System.currentTimeMillis()}\nthread=${thread.name}\n" +
          "android=${Build.VERSION.SDK_INT}\ndevice=${Build.MANUFACTURER} ${Build.MODEL}\n\n"
        File(app.filesDir, FILE_NAME).writeText((header + trace).take(60000))
      } catch (_: Throwable) {
        // Never block the original crash handling.
      }
      previous?.uncaughtException(thread, error)
    }
  }

  fun take(context: Context): String? {
    val file = File(context.applicationContext.filesDir, FILE_NAME)
    if (!file.exists()) return null
    val text = file.readText()
    file.delete()
    return text
  }
}

class CallSoundsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(CallSoundsModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

@Suppress("DEPRECATION")
class CallSoundsModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val handler = Handler(Looper.getMainLooper())
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private var owner: String? = null
  private var tone: ToneGenerator? = null
  private var ringtone: Ringtone? = null
  private var focus: AudioFocusRequest? = null
  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    if (change < 0) handler.post { stopInternal() }
  }
  init {
    CrashRecorder.install(context)
    context.addLifecycleEventListener(this)
  }
  override fun getName() = "CallSounds"

  companion object {
    private const val RING_CHANNEL = "incoming-call-ringing"
    private const val RING_NOTIFICATION_ID = 7301
  }

  /**
   * Rings for an incoming call while the app is closed or in the background.
   * A call-category notification on a ringtone channel, marked insistent, makes
   * Android loop the phone's own ringtone until it is opened, cancelled or the
   * call expires. It needs no audio focus, so it rings even when the app is not
   * on screen, and it follows the phone's silent and vibrate settings.
   */
  @ReactMethod
  fun showIncomingCall(callId: String, title: String, body: String, expiresAtMs: Double, promise: Promise) {
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
      if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(RING_CHANNEL) == null) {
        val channel = NotificationChannel(RING_CHANNEL, "Incoming calls (ringing)", NotificationManager.IMPORTANCE_HIGH)
        channel.description = "Rings when someone calls you on Aasai Talk."
        channel.setSound(
          ringtone,
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build(),
        )
        channel.enableVibration(true)
        channel.vibrationPattern = longArrayOf(0, 800, 600, 800, 600, 800)
        channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        manager.createNotificationChannel(channel)
      }
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch == null) { promise.resolve(false); return }
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      launch.putExtra("aasaiIncomingCallId", callId)
      val pending = PendingIntent.getActivity(
        context, callId.hashCode(), launch,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, RING_CHANNEL)
        else Notification.Builder(context)
      builder
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(title)
        .setContentText(body)
        .setCategory(Notification.CATEGORY_CALL)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setAutoCancel(true)
        .setContentIntent(pending)
        .setFullScreenIntent(pending, true)
      if (Build.VERSION.SDK_INT < 26) {
        @Suppress("DEPRECATION")
        builder.setPriority(Notification.PRIORITY_MAX).setSound(ringtone, AudioManager.STREAM_RING)
          .setVibrate(longArrayOf(0, 800, 600, 800, 600, 800))
      }
      val remaining = expiresAtMs.toLong() - System.currentTimeMillis()
      if (Build.VERSION.SDK_INT >= 26 && remaining > 0) builder.setTimeoutAfter(remaining)
      val notification = builder.build()
      notification.flags = notification.flags or Notification.FLAG_INSISTENT
      manager.notify(callId, RING_NOTIFICATION_ID, notification)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun cancelIncomingCall(callId: String, promise: Promise) {
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.cancel(callId, RING_NOTIFICATION_ID)
    } catch (_: Exception) {}
    promise.resolve(null)
  }

  /** True when Android's battery saver may not pause call alerts for this app. */
  @ReactMethod
  fun isIgnoringBatteryOptimizations(promise: Promise) {
    try {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      promise.resolve(Build.VERSION.SDK_INT < 23 || power.isIgnoringBatteryOptimizations(context.packageName))
    } catch (_: Exception) {
      promise.resolve(true)
    }
  }

  /** Shows Android's one-tap "Allow app to always run in background?" prompt. */
  @ReactMethod
  fun requestIgnoreBatteryOptimizations(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT < 23) { promise.resolve(false); return }
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
        .setData(Uri.parse("package:${context.packageName}"))
      val activity = context.currentActivity
      if (activity != null) activity.startActivity(intent)
      else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      promise.resolve(true)
    } catch (_: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun takeLastCrash(promise: Promise) {
    try { promise.resolve(CrashRecorder.take(context)) } catch (error: Exception) { promise.resolve(null) }
  }

  private fun stopInternal() {
    handler.removeCallbacksAndMessages(null)
    ringtone?.stop(); ringtone = null
    tone?.stopTone(); tone?.release(); tone = null
    if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) }
    else audio.abandonAudioFocus(focusListener)
    focus = null
    owner = null
  }

  @ReactMethod
  fun start(key: String, incoming: Boolean, speaker: Boolean, promise: Promise) {
    handler.post {
      try {
        stopInternal()
        owner = key
        val usage = if (incoming) AudioAttributes.USAGE_NOTIFICATION_RINGTONE else AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING
        val attrs = AudioAttributes.Builder().setUsage(usage).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        val granted = if (Build.VERSION.SDK_INT >= 26) {
          val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attrs).setOnAudioFocusChangeListener(focusListener, handler).build()
          focus = request
          audio.requestAudioFocus(request)
        } else audio.requestAudioFocus(focusListener, if (incoming) AudioManager.STREAM_RING else AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        if (granted != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
          stopInternal(); promise.resolve(false); return@post
        }
        if (incoming) {
          // Never override silent mode, user-selected silent ringtone, or ring volume.
          if (audio.ringerMode != AudioManager.RINGER_MODE_NORMAL || audio.getStreamVolume(AudioManager.STREAM_RING) == 0) {
            stopInternal(); promise.resolve(false); return@post
          }
          val uri = RingtoneManager.getActualDefaultRingtoneUri(context, RingtoneManager.TYPE_RINGTONE)
          if (uri != null) {
            ringtone = RingtoneManager.getRingtone(context, uri)
            ringtone?.audioAttributes = attrs
            if (Build.VERSION.SDK_INT >= 28) ringtone?.isLooping = true
            ringtone?.play()
          }
          if (ringtone == null) {
            tone = ToneGenerator(AudioManager.STREAM_RING, 80)
            val fallback = object : Runnable {
              override fun run() {
                if (owner != key) return
                tone?.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1200)
                handler.postDelayed(this, 3500)
              }
            }
            handler.post(fallback)
          } else if (Build.VERSION.SDK_INT < 28) {
            val repeat = object : Runnable {
              override fun run() {
                if (owner != key) return
                if (ringtone?.isPlaying == false) ringtone?.play()
                handler.postDelayed(this, 1000)
              }
            }
            handler.postDelayed(repeat, 1000)
          }
        } else {
          // The caller's ringback must not change the phone's call-audio
          // mode or output device: it stops exactly when the call engine
          // starts, and restoring them then undid the call's speaker or
          // earpiece choice.
          tone = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 70)
          tone?.startTone(ToneGenerator.TONE_SUP_RINGTONE)
        }
        // Safety cutoff even if JavaScript disconnects during development.
        handler.postDelayed({ if (owner == key) stopInternal() }, 75000)
        promise.resolve(true)
      } catch (error: Exception) {
        stopInternal(); promise.reject("CALL_SOUND", "Unable to play call sound", error)
      }
    }
  }

  /**
   * Plays call sound on the loudspeaker (on = true) or on the earpiece, or
   * on a connected headset/Bluetooth earbuds when there is one (on = false).
   * Works with earbuds connected too, where the call engine's own switch
   * cannot move sound to the loudspeaker.
   */
  @ReactMethod
  fun setCallSpeaker(on: Boolean, promise: Promise) {
    handler.post {
      try {
        if (Build.VERSION.SDK_INT >= 31) {
          val devices = audio.availableCommunicationDevices
          val headset = devices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
              it.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
              it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
              it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
              it.type == AudioDeviceInfo.TYPE_USB_HEADSET
          }
          val target = if (on) devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            else headset ?: devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
          if (target != null) audio.setCommunicationDevice(target) else audio.clearCommunicationDevice()
        } else {
          @Suppress("DEPRECATION")
          audio.isSpeakerphoneOn = on
        }
        promise.resolve(true)
      } catch (error: Exception) {
        promise.resolve(false)
      }
    }
  }

  /** Gives the output device choice back to the system after a call. */
  @ReactMethod
  fun resetCallAudio(promise: Promise) {
    handler.post {
      try {
        if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
        else {
          @Suppress("DEPRECATION")
          audio.isSpeakerphoneOn = false
        }
      } catch (_: Exception) {}
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun stop(key: String, promise: Promise) {
    handler.post { if (owner == key) stopInternal(); promise.resolve(null) }
  }
  override fun onHostResume() {}
  override fun onHostPause() { handler.post { stopInternal() } }
  override fun onHostDestroy() { handler.post { stopInternal() } }
  override fun invalidate() {
    context.removeLifecycleEventListener(this)
    handler.post { stopInternal() }
    super.invalidate()
  }
}
