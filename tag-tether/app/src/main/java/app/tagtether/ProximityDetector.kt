package app.tagtether

/**
 * Decides when the tag has been "too far away" for long enough to sound the alarm.
 *
 * Rules:
 *  - Each advertisement's RSSI is smoothed with an exponential moving average, per source
 *    address (so in "any Tile" mode two different tags never get averaged together).
 *  - A sample whose smoothed RSSI is at or above the threshold counts as "strong".
 *  - The alarm triggers once [triggerAfterMs] has passed since the last strong sample.
 *    Weak samples and *no samples at all* (tag out of range, Bluetooth switched off) are
 *    treated the same way, so silence can't be used to dodge the alarm.
 *  - Nothing triggers until the tag has been heard strong at least once after arming,
 *    so arming the phone while the tag is in a drawer doesn't go off by surprise.
 *
 * Times are in milliseconds on any monotonic clock (the app uses elapsedRealtime).
 * Pure Kotlin, no Android dependencies, so it is unit-tested on the JVM.
 */
class ProximityDetector(
    val thresholdDbm: Int,
    val triggerAfterMs: Long,
    private val alpha: Double = DEFAULT_ALPHA,
    private val gapResetMs: Long = DEFAULT_GAP_RESET_MS,
    private val forgetAfterMs: Long = DEFAULT_FORGET_MS,
) {
    sealed interface Verdict {
        /** Armed, but the tag hasn't been heard above the threshold yet. */
        data object WaitingForTag : Verdict

        data class InRange(val weakForMs: Long) : Verdict

        /** Signal is weak or missing; the alarm goes off in [alarmInMs] unless it recovers. */
        data class Weak(val weakForMs: Long, val alarmInMs: Long) : Verdict

        data class Triggered(val weakForMs: Long) : Verdict
    }

    private class Track(var smoothed: Double, var lastAt: Long)

    private val tracks = HashMap<String, Track>()
    private var lastStrongAt: Long? = null

    var lastRawRssi: Int? = null
        private set
    var lastSmoothedRssi: Double? = null
        private set
    var lastSampleAt: Long? = null
        private set

    val isAcquired: Boolean get() = lastStrongAt != null

    fun addSample(source: String, rssi: Int, nowMs: Long) {
        val track = tracks[source]
        val smoothed = if (track == null || nowMs - track.lastAt > gapResetMs) {
            // First sample, or the tag was silent for a while: don't blend with stale history.
            rssi.toDouble()
        } else {
            track.smoothed + alpha * (rssi - track.smoothed)
        }
        if (track == null) {
            tracks[source] = Track(smoothed, nowMs)
        } else {
            track.smoothed = smoothed
            track.lastAt = nowMs
        }

        lastRawRssi = rssi
        lastSmoothedRssi = smoothed
        lastSampleAt = nowMs

        if (smoothed >= thresholdDbm) {
            lastStrongAt = maxOf(lastStrongAt ?: nowMs, nowMs)
        }

        tracks.values.removeAll { nowMs - it.lastAt > forgetAfterMs }
    }

    fun evaluate(nowMs: Long): Verdict {
        val strongAt = lastStrongAt ?: return Verdict.WaitingForTag
        val weakFor = (nowMs - strongAt).coerceAtLeast(0)
        if (weakFor >= triggerAfterMs) return Verdict.Triggered(weakFor)

        val latest = lastSmoothedRssi ?: Double.NEGATIVE_INFINITY
        val weakNow = weakFor >= WEAK_AFTER_MS || latest < thresholdDbm
        return if (weakNow) {
            Verdict.Weak(weakFor, triggerAfterMs - weakFor)
        } else {
            Verdict.InRange(weakFor)
        }
    }

    companion object {
        const val DEFAULT_ALPHA = 0.3
        const val DEFAULT_GAP_RESET_MS = 5_000L
        const val DEFAULT_FORGET_MS = 120_000L

        /** How long without a strong sample before the UI calls the signal "weak". */
        const val WEAK_AFTER_MS = 2_500L
    }
}
