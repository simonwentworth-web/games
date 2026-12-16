package app.tagtether

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Decides whether the phone is "away from home" (more than [radiusM] from it) from a stream of
 * location fixes, each with an accuracy radius.
 *
 * It leans towards keeping the tether on, because a wrong "away" pauses it:
 *  - Counting as away needs the fix to be confidently outside, i.e. even the nearest point of its
 *    accuracy circle is beyond the radius, and it must happen on [outsideFixesNeeded] fixes in a row.
 *  - Counting as home needs a single fix inside the radius.
 *  - Fixes vaguer than [maxAccuracyM] are ignored.
 * The gap between the two tests also stops someone gaming the boundary for repeated fresh grace periods.
 *
 * Pure Kotlin, unit-tested on the JVM.
 */
class HomeZone(
    val radiusM: Double = DEFAULT_RADIUS_M,
    val maxAccuracyM: Double = 100.0,
    val outsideFixesNeeded: Int = 2,
    away: Boolean = false,
) {
    enum class Fix { INSIDE, OUTSIDE, UNSURE }

    var away: Boolean = away
        private set
    private var outsideStreak = 0

    fun classify(distanceM: Double, accuracyM: Double): Fix = when {
        accuracyM > maxAccuracyM -> Fix.UNSURE
        distanceM <= radiusM -> Fix.INSIDE
        distanceM - accuracyM > radiusM -> Fix.OUTSIDE
        else -> Fix.UNSURE
    }

    /** Feeds one fix and returns the updated away state. */
    fun onFix(distanceM: Double, accuracyM: Double): Boolean {
        when (classify(distanceM, accuracyM)) {
            Fix.INSIDE -> {
                away = false
                outsideStreak = 0
            }
            Fix.OUTSIDE -> {
                outsideStreak++
                if (outsideStreak >= outsideFixesNeeded) away = true
            }
            Fix.UNSURE -> Unit
        }
        return away
    }

    /** Location is unavailable (permission revoked, location switched off): treat as home. */
    fun forceHome() {
        away = false
        outsideStreak = 0
    }

    companion object {
        const val DEFAULT_RADIUS_M = 50.0
    }
}

object GeoMath {
    private const val EARTH_RADIUS_M = 6_371_008.8

    /** Great-circle (haversine) distance in metres. */
    fun distanceM(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val p1 = Math.toRadians(lat1)
        val p2 = Math.toRadians(lat2)
        val dp = p2 - p1
        val dl = Math.toRadians(lon2 - lon1)
        val a = sin(dp / 2).pow(2) + cos(p1) * cos(p2) * sin(dl / 2).pow(2)
        return 2 * EARTH_RADIUS_M * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }
}
