package app.tagtether

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeZoneTest {
    private fun zone() = HomeZone(radiusM = 50.0, maxAccuracyM = 100.0, outsideFixesNeeded = 2)

    @Test
    fun `classifies fixes using their accuracy`() {
        val z = zone()
        assertEquals(HomeZone.Fix.INSIDE, z.classify(distanceM = 30.0, accuracyM = 10.0))
        assertEquals(HomeZone.Fix.INSIDE, z.classify(distanceM = 50.0, accuracyM = 10.0))
        assertEquals(HomeZone.Fix.OUTSIDE, z.classify(distanceM = 70.0, accuracyM = 10.0))
        // 70 m away but +/-30 m could still be inside: not sure.
        assertEquals(HomeZone.Fix.UNSURE, z.classify(distanceM = 70.0, accuracyM = 30.0))
        // Too vague to use at all.
        assertEquals(HomeZone.Fix.UNSURE, z.classify(distanceM = 900.0, accuracyM = 500.0))
    }

    @Test
    fun `needs two confident fixes outside to count as away`() {
        val z = zone()
        assertFalse(z.onFix(80.0, 10.0))
        assertTrue(z.onFix(85.0, 10.0))
    }

    @Test
    fun `a stray fix outside does not pause the tether`() {
        val z = zone()
        assertFalse(z.onFix(200.0, 20.0))
        assertFalse(z.onFix(10.0, 10.0))
        assertFalse(z.onFix(200.0, 20.0))
    }

    @Test
    fun `unsure fixes keep the current state`() {
        val z = zone()
        z.onFix(500.0, 10.0)
        z.onFix(500.0, 10.0)
        assertTrue(z.away)
        assertTrue(z.onFix(60.0, 40.0))
        assertTrue(z.onFix(300.0, 400.0))
    }

    @Test
    fun `one fix inside means home again`() {
        val z = HomeZone(away = true)
        assertFalse(z.onFix(20.0, 15.0))
    }

    @Test
    fun `home is only confirmed by a recent fix inside`() {
        val z = zone()
        // Not away, but never actually seen at home.
        assertFalse(z.confirmedHome(nowMs = 0, maxAgeMs = 180_000))
        z.onFix(20.0, 15.0, atMs = 1_000)
        assertTrue(z.confirmedHome(nowMs = 181_000, maxAgeMs = 180_000))
        assertFalse(z.confirmedHome(nowMs = 181_001, maxAgeMs = 180_000))
        // Unsure fixes don't refresh it.
        z.onFix(70.0, 30.0, atMs = 100_000)
        assertFalse(z.confirmedHome(nowMs = 200_000, maxAgeMs = 180_000))
    }

    @Test
    fun `leaving home clears the confirmation`() {
        val z = zone()
        z.onFix(10.0, 10.0, atMs = 0)
        z.onFix(500.0, 10.0, atMs = 1_000)
        z.onFix(500.0, 10.0, atMs = 2_000)
        assertTrue(z.away)
        assertFalse(z.confirmedHome(nowMs = 3_000, maxAgeMs = 180_000))
    }
}

class GeoMathTest {
    @Test
    fun `distance matches known values`() {
        // 0.001 degrees of latitude is about 111 m.
        assertEquals(111.2, GeoMath.distanceM(51.5, -2.6, 51.501, -2.6), 0.5)
        // Bristol Temple Meads to Bristol Cathedral, roughly 1.4 km.
        assertEquals(1_400.0, GeoMath.distanceM(51.4492, -2.5813, 51.4517, -2.6011), 60.0)
        assertEquals(0.0, GeoMath.distanceM(51.5, -2.6, 51.5, -2.6), 1e-9)
    }
}

class ChimeTest {
    @Test
    fun `chime is short, modest and fades out`() {
        val pcm = Chime.generate(sampleRate = 22_050)
        val seconds = pcm.size / 22_050.0
        assertTrue(seconds in 1.0..2.5)
        val peak = pcm.maxOf { kotlin.math.abs(it.toInt()) }
        assertEquals(0.45 * Short.MAX_VALUE, peak.toDouble(), 2.0)
        assertEquals(0, pcm[0].toInt()) // fades in from silence: no click
        val tail = pcm.takeLast(200).maxOf { kotlin.math.abs(it.toInt()) }
        assertTrue("tail $tail", tail < peak * 0.1)
    }
}
