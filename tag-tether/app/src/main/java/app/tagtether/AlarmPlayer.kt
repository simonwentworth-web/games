package app.tagtether

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log

/**
 * Plays a looping siren on the alarm stream at full volume, and vibrates.
 * Call [forceMaxVolume] periodically while playing to undo anyone pressing volume-down.
 */
class AlarmPlayer(context: Context) {
    private val appContext = context.applicationContext
    private val audio = appContext.getSystemService(AudioManager::class.java)
    private val vibrator: Vibrator? = appContext.getSystemService(VibratorManager::class.java)?.defaultVibrator

    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    private var track: AudioTrack? = null
    private var fallbackRingtone: Ringtone? = null
    private var focusRequest: AudioFocusRequest? = null
    private var savedVolume: Int? = null

    val isPlaying: Boolean get() = track != null || fallbackRingtone != null

    fun start() {
        if (isPlaying) return
        savedVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        forceMaxVolume()

        focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes)
            .build()
            .also { audio.requestAudioFocus(it) }

        track = try {
            buildSirenTrack().also { it.play() }
        } catch (e: RuntimeException) {
            Log.w(TAG, "Siren AudioTrack failed, falling back to the system alarm sound", e)
            null
        }
        if (track == null) startFallbackRingtone()

        startVibration()
    }

    fun forceMaxVolume() {
        try {
            audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
        } catch (e: SecurityException) {
            // Some Do Not Disturb states refuse volume changes; keep going at the current volume.
            Log.w(TAG, "Couldn't raise alarm volume", e)
        }
    }

    fun stop() {
        track?.let {
            runCatching { it.stop() }
            it.release()
        }
        track = null
        fallbackRingtone?.stop()
        fallbackRingtone = null
        vibrator?.cancel()
        focusRequest?.let { audio.abandonAudioFocusRequest(it) }
        focusRequest = null
        savedVolume?.let { runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) } }
        savedVolume = null
    }

    private fun buildSirenTrack(): AudioTrack {
        val pcm = Siren.generate(Siren.SAMPLE_RATE)
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(Siren.SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        val t = AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
        t.write(pcm, 0, pcm.size)
        t.setLoopPoints(0, pcm.size, -1)
        t.setVolume(AudioTrack.getMaxVolume())
        return t
    }

    private fun startFallbackRingtone() {
        val uri = RingtoneManager.getActualDefaultRingtoneUri(appContext, RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        fallbackRingtone = RingtoneManager.getRingtone(appContext, uri)?.apply {
            audioAttributes = attributes
            isLooping = true
            play()
        }
    }

    private fun startVibration() {
        val v = vibrator ?: return
        if (!v.hasVibrator()) return
        val effect = VibrationEffect.createWaveform(longArrayOf(0, 700, 300), 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(effect, attributes)
        }
    }

    private companion object {
        const val TAG = "AlarmPlayer"
    }
}
