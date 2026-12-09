package com.anonymous.aasaitalk

import android.content.Context
import android.media.*
import android.os.Build
import android.os.Handler
import android.os.Looper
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
  private var savedMode: Int? = null
  private var savedSpeaker = false
  private var focus: AudioFocusRequest? = null
  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    if (change < 0) handler.post { stopInternal() }
  }
  init {
    CrashRecorder.install(context)
    context.addLifecycleEventListener(this)
  }
  override fun getName() = "CallSounds"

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
    savedMode?.let {
      if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
      else audio.isSpeakerphoneOn = savedSpeaker
      audio.mode = it
    }
    savedMode = null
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
          savedMode = audio.mode; savedSpeaker = audio.isSpeakerphoneOn
          audio.mode = AudioManager.MODE_IN_COMMUNICATION
          if (Build.VERSION.SDK_INT >= 31) {
            val target = if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
            audio.availableCommunicationDevices.firstOrNull { it.type == target }?.let { audio.setCommunicationDevice(it) }
          } else audio.isSpeakerphoneOn = speaker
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
