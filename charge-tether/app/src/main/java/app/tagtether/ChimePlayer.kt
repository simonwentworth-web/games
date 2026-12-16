package app.tagtether

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import kotlin.math.ceil

/**
 * Plays the friendly chime on the alarm stream, so it's heard even with the ringer on silent.
 * It doesn't blast: if the alarm volume is below [MIN_VOLUME_FRACTION] it's raised to that for
 * the chime and put back afterwards; otherwise the user's own alarm volume is used.
 */
class ChimePlayer(context: Context) {
    private val appContext = context.applicationContext
    private val audio = appContext.getSystemService(AudioManager::class.java)
    private val vibrator: Vibrator? = appContext.getSystemService(VibratorManager::class.java)?.defaultVibrator
    private val pcm: ShortArray by lazy { Chime.generate() }
    private var track: AudioTrack? = null
    private var savedVolume: Int? = null

    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    /** Plays the chime once (restarting it if it's still ringing). */
    fun play() {
        try {
            ensureAudible()
            val t = track ?: buildTrack().also { track = it }
            if (t.playState == AudioTrack.PLAYSTATE_PLAYING) t.stop()
            t.reloadStaticData()
            t.play()
        } catch (e: RuntimeException) {
            Log.w(TAG, "Couldn't play chime", e)
        }
        buzz()
    }

    /** Stops any chime and restores the alarm volume. */
    fun release() {
        track?.let {
            runCatching { it.stop() }
            it.release()
        }
        track = null
        savedVolume?.let { runCatching { audio.setStreamVolume(AudioManager.STREAM_ALARM, it, 0) } }
        savedVolume = null
    }

    private fun ensureAudible() {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)
        val floor = ceil(max * MIN_VOLUME_FRACTION).toInt()
        val current = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        if (current < floor) {
            if (savedVolume == null) savedVolume = current
            try {
                audio.setStreamVolume(AudioManager.STREAM_ALARM, floor, 0)
            } catch (e: SecurityException) {
                Log.w(TAG, "Couldn't raise alarm volume", e)
            }
        }
    }

    private fun buildTrack(): AudioTrack {
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(Chime.SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build()
        return AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(format)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
            .also { it.write(pcm, 0, pcm.size) }
    }

    private fun buzz() {
        val v = vibrator?.takeIf { it.hasVibrator() } ?: return
        val effect = VibrationEffect.createWaveform(longArrayOf(0, 120, 120, 120), -1)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            v.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        } else {
            @Suppress("DEPRECATION")
            v.vibrate(effect, attributes)
        }
    }

    private companion object {
        const val TAG = "ChimePlayer"
        const val MIN_VOLUME_FRACTION = 0.4
    }
}
