package app.tagtether

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.UUID
import kotlin.math.abs

class CalibrationTest {
    @Test
    fun `median of odd and even lists`() {
        assertNull(Calibration.median(emptyList()))
        assertEquals(-60, Calibration.median(listOf(-70, -60, -50)))
        assertEquals(-60, Calibration.median(listOf(-90, -60, -61, -40, -59)))
        assertEquals(-55, Calibration.median(listOf(-50, -60)))
    }

    @Test
    fun `median ignores outliers`() {
        assertEquals(-62, Calibration.median(listOf(-61, -62, -63, -127, -20)))
    }

    @Test
    fun `threshold follows the far reading, clamped to the slider range`() {
        assertEquals(-78, Calibration.suggestThreshold(-78))
        assertEquals(-100, Calibration.suggestThreshold(-115))
        assertEquals(-30, Calibration.suggestThreshold(-12))
    }

    @Test
    fun `separation check`() {
        assertNull(Calibration.isSeparationGood(null, -80))
        assertEquals(true, Calibration.isSeparationGood(-55, -80))
        assertEquals(false, Calibration.isSeparationGood(-75, -80))
    }
}

class SirenTest {
    @Test
    fun `generates a loud, bounded, non-silent loop`() {
        val pcm = Siren.generate(sampleRate = 44_100, sweepSeconds = 0.5)
        assertEquals(44_100, pcm.size)
        val peak = pcm.maxOf { abs(it.toInt()) }
        assertTrue(peak > Short.MAX_VALUE * 0.9)
        assertTrue(peak <= Short.MAX_VALUE.toInt())
        assertEquals(0, pcm[0].toInt()) // starts at zero phase: no click at the loop point
    }
}

class TileIdsTest {
    @Test
    fun `recognises Tile service UUIDs`() {
        assertTrue(TileIds.isTileService(UUID.fromString("0000FEED-0000-1000-8000-00805F9B34FB")))
        assertTrue(TileIds.isTileService(UUID.fromString("0000feec-0000-1000-8000-00805f9b34fb")))
        assertFalse(TileIds.isTileService(UUID.fromString("0000feaa-0000-1000-8000-00805f9b34fb")))
    }
}
