package app.tagtether

import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.tanh

/**
 * Generates one cycle of a rising-then-falling siren as 16-bit mono PCM, designed to be
 * looped forever. Generated in code so the app ships with no audio files. The sine is
 * soft-clipped towards a square wave, which sounds much louder at the same peak level.
 */
object Siren {
    const val SAMPLE_RATE = 44_100

    fun generate(
        sampleRate: Int = SAMPLE_RATE,
        sweepSeconds: Double = 0.55,
        lowHz: Double = 650.0,
        highHz: Double = 1_800.0,
        amplitude: Double = 0.95,
        drive: Double = 3.0,
    ): ShortArray {
        val half = (sampleRate * sweepSeconds).roundToInt()
        val total = half * 2
        val out = ShortArray(total)
        val norm = tanh(drive)
        var phase = 0.0
        for (i in 0 until total) {
            // 0 -> 1 -> 0 across the cycle, so the loop point is at the low note.
            val position = if (i < half) i.toDouble() / half else (total - i).toDouble() / half
            val freq = lowHz + (highHz - lowHz) * position
            val sample = tanh(drive * sin(phase)) / norm
            out[i] = (sample * amplitude * Short.MAX_VALUE).roundToInt().toShort()
            phase += 2 * PI * freq / sampleRate
            if (phase >= 2 * PI) phase -= 2 * PI
        }
        return out
    }
}
