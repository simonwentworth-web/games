package app.tagtether

import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Synthesises a soft, friendly three-note chime (rising C-E-G, like a doorbell) as 16-bit mono
 * PCM. Each note is a sine with a quieter octave overtone and a gentle bell-like decay.
 * Generated in code so the app ships with no audio files.
 */
object Chime {
    const val SAMPLE_RATE = 22_050

    private val NOTES_HZ = doubleArrayOf(1046.5, 1318.5, 1568.0) // C6, E6, G6

    fun generate(
        sampleRate: Int = SAMPLE_RATE,
        noteSpacingSeconds: Double = 0.28,
        ringSeconds: Double = 1.2,
        amplitude: Double = 0.45,
    ): ShortArray {
        val spacing = (sampleRate * noteSpacingSeconds).roundToInt()
        val ring = (sampleRate * ringSeconds).roundToInt()
        val total = spacing * (NOTES_HZ.size - 1) + ring
        val mix = DoubleArray(total)
        val attack = (sampleRate * 0.006).roundToInt() // 6 ms fade-in avoids clicks

        NOTES_HZ.forEachIndexed { n, hz ->
            val start = n * spacing
            for (i in 0 until ring) {
                val t = i.toDouble() / sampleRate
                val envelope = min(1.0, i.toDouble() / attack) * exp(-t * 3.2)
                val tone = sin(2 * PI * hz * t) + 0.25 * sin(2 * PI * 2 * hz * t)
                mix[start + i] += envelope * tone
            }
        }

        // Normalise so the loudest moment hits exactly [amplitude].
        val peak = mix.maxOf { kotlin.math.abs(it) }.takeIf { it > 0 } ?: 1.0
        return ShortArray(total) { i -> (mix[i] / peak * amplitude * Short.MAX_VALUE).roundToInt().toShort() }
    }
}
