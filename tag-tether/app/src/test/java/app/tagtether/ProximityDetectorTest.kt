package app.tagtether

import app.tagtether.ProximityDetector.Verdict
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProximityDetectorTest {

    private val strong = -50
    private val weak = -95
    private fun detector() = ProximityDetector(thresholdDbm = -80, triggerAfterMs = 10_000)

    @Test
    fun `does not trigger before the tag has been heard strong`() {
        val d = detector()
        assertEquals(Verdict.WaitingForTag, d.evaluate(0))
        for (t in 0L..30_000L step 500) d.addSample("A", weak, t)
        assertEquals(Verdict.WaitingForTag, d.evaluate(30_000))
    }

    @Test
    fun `silence for the trigger time sounds the alarm, not a moment before`() {
        val d = detector()
        d.addSample("A", strong, 1_000)
        assertTrue(d.evaluate(10_999) is Verdict.Weak)
        assertEquals(Verdict.Triggered(10_000), d.evaluate(11_000))
    }

    @Test
    fun `sustained weak signal triggers once smoothing has caught up`() {
        val d = detector()
        d.addSample("A", strong, 0)
        // EMA (alpha 0.3) from -50 towards -95 stays above -80 for the first three weak samples
        // (-63.5, -72.95, -79.6), so the last strong moment is the third one at 1500 ms.
        var t = 500L
        while (t <= 20_000) {
            d.addSample("A", weak, t)
            t += 500
        }
        assertTrue(d.evaluate(11_499) !is Verdict.Triggered)
        assertTrue(d.evaluate(11_500) is Verdict.Triggered)
    }

    @Test
    fun `a single bad reading does not cause an alarm`() {
        val d = detector()
        for (t in 0L..60_000L step 500) {
            d.addSample("A", if (t == 20_000L) -110 else strong, t)
            assertTrue("t=$t", d.evaluate(t) is Verdict.InRange)
        }
    }

    @Test
    fun `tag coming back before the deadline resets the countdown`() {
        val d = detector()
        d.addSample("A", strong, 0)
        assertTrue(d.evaluate(9_000) is Verdict.Weak)
        d.addSample("A", strong, 9_000)
        assertTrue(d.evaluate(15_000) is Verdict.Weak)
        assertTrue(d.evaluate(19_000) is Verdict.Triggered)
    }

    @Test
    fun `weak verdict reports the countdown`() {
        val d = detector()
        d.addSample("A", strong, 0)
        assertEquals(Verdict.Weak(weakForMs = 4_000, alarmInMs = 6_000), d.evaluate(4_000))
    }

    @Test
    fun `any strong source keeps it in range (any-Tile mode, rotating addresses)`() {
        val d = detector()
        d.addSample("A", strong, 0)
        for (t in 1_000L..30_000L step 1_000) {
            d.addSample("A", weak, t)
            d.addSample("B", strong, t)
        }
        assertTrue(d.evaluate(30_000) !is Verdict.Triggered)
    }

    @Test
    fun `sources are smoothed separately`() {
        val d = detector()
        d.addSample("A", strong, 0)
        d.addSample("B", weak, 100)
        assertEquals(weak.toDouble(), d.lastSmoothedRssi!!, 0.0001)
        d.addSample("A", strong, 200)
        assertEquals(strong.toDouble(), d.lastSmoothedRssi!!, 0.0001)
    }

    @Test
    fun `a long gap resets smoothing instead of blending stale history`() {
        val d = detector()
        d.addSample("A", strong, 0)
        d.addSample("A", -90, 6_000)
        assertEquals(-90.0, d.lastSmoothedRssi!!, 0.0001)
    }

    @Test
    fun `smoothing blends nearby samples`() {
        val d = detector()
        d.addSample("A", -60, 0)
        d.addSample("A", -70, 500)
        assertEquals(-63.0, d.lastSmoothedRssi!!, 0.0001)
    }
}
