package app.tagtether

import kotlin.math.roundToInt

/** Maths behind the calibration screen. */
object Calibration {
    const val MIN_THRESHOLD_DBM = -100
    const val MAX_THRESHOLD_DBM = -30
    const val DEFAULT_THRESHOLD_DBM = -80
    const val DEFAULT_TRIGGER_SECONDS = 10
    const val MIN_TRIGGER_SECONDS = 3
    const val MAX_TRIGGER_SECONDS = 60

    /** Below this gap between "near" and "far" readings, the threshold will be twitchy. */
    const val MIN_GOOD_SEPARATION_DB = 8

    const val RECORD_MS = 8_000L

    fun median(values: List<Int>): Int? {
        if (values.isEmpty()) return null
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) {
            sorted[mid]
        } else {
            ((sorted[mid - 1] + sorted[mid]) / 2.0).roundToInt()
        }
    }

    /**
     * The "far" reading is taken standing at the distance where the alarm should go off, so it
     * becomes the threshold: closer than that reads stronger (safe), farther reads weaker.
     */
    fun suggestThreshold(farMedian: Int): Int =
        farMedian.coerceIn(MIN_THRESHOLD_DBM, MAX_THRESHOLD_DBM)

    fun separationDb(nearMedian: Int?, farMedian: Int?): Int? =
        if (nearMedian != null && farMedian != null) nearMedian - farMedian else null

    fun isSeparationGood(nearMedian: Int?, farMedian: Int?): Boolean? =
        separationDb(nearMedian, farMedian)?.let { it >= MIN_GOOD_SEPARATION_DB }
}
