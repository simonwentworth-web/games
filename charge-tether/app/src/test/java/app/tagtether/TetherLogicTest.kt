package app.tagtether

import app.tagtether.TetherLogic.State
import app.tagtether.TetherLogic.Where
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TetherLogicTest {
    private val min = 60_000L
    private fun logic() = TetherLogic(graceMs = 5 * min, extendMs = 5 * min)

    private val home = Where.HOME
    private val away = Where.AWAY
    private val unknown = Where.UNKNOWN

    @Test
    fun `plugged in is tethered`() {
        val t = logic()
        assertEquals(State.Tethered, t.update(0, pluggedIn = true, home))
    }

    @Test
    fun `unplugging at home starts a 5 minute grace period, then locks`() {
        val t = logic()
        t.update(0, pluggedIn = true, home)
        assertEquals(State.Grace(1_000 + 5 * min), t.update(1_000, pluggedIn = false, home))
        assertEquals(State.Grace(1_000 + 5 * min), t.update(1_000 + 5 * min - 1, pluggedIn = false, home))
        assertEquals(State.Locked, t.update(1_000 + 5 * min, pluggedIn = false, home))
    }

    @Test
    fun `stays locked until plugged in`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(5 * min, pluggedIn = false, home)
        assertEquals(State.Locked, t.update(60 * min, pluggedIn = false, home))
        assertEquals(State.Tethered, t.update(61 * min, pluggedIn = true, home))
    }

    @Test
    fun `plugging back in during grace cancels the countdown, and unplugging again restarts it`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(4 * min, pluggedIn = true, home)
        assertEquals(State.Grace(10 * min), t.update(5 * min, pluggedIn = false, home))
    }

    @Test
    fun `PIN while locked gives a fresh 5 minutes`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(5 * min, pluggedIn = false, home)
        assertTrue(t.extendWithPin(20 * min))
        assertEquals(State.Grace(25 * min), t.state)
        assertEquals(State.Locked, t.update(25 * min, pluggedIn = false, home))
    }

    @Test
    fun `PIN during grace adds 5 minutes to what is left`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        assertTrue(t.extendWithPin(2 * min))
        assertEquals(State.Grace(10 * min), t.state)
        assertTrue(t.extendWithPin(3 * min))
        assertEquals(State.Grace(15 * min), t.state)
        assertEquals(12 * min, t.remainingMs(3 * min))
    }

    @Test
    fun `PIN does nothing when tethered or away`() {
        val t = logic()
        t.update(0, pluggedIn = true, home)
        assertFalse(t.extendWithPin(0))
        t.update(1, pluggedIn = false, away)
        assertFalse(t.extendWithPin(1))
        assertEquals(State.Away, t.state)
        assertNull(t.remainingMs(1))
    }

    @Test
    fun `leaving home pauses the tether, from grace or from locked`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        assertEquals(State.Away, t.update(1 * min, pluggedIn = false, away))
        assertEquals(State.Away, t.update(90 * min, pluggedIn = false, away))

        val locked = logic()
        locked.update(0, pluggedIn = false, home)
        locked.update(5 * min, pluggedIn = false, home)
        assertEquals(State.Away, locked.update(6 * min, pluggedIn = false, away))
    }

    @Test
    fun `coming home unplugged starts a fresh grace period`() {
        val t = logic()
        t.update(0, pluggedIn = false, away)
        assertEquals(State.Grace(100 * min + 5 * min), t.update(100 * min, pluggedIn = false, home))
    }

    @Test
    fun `plugged in counts even away from home`() {
        val t = logic()
        assertEquals(State.Tethered, t.update(0, pluggedIn = true, away))
    }

    @Test
    fun `not knowing where the phone is counts as home for the countdown`() {
        val t = logic()
        assertEquals(State.Grace(5 * min), t.update(0, pluggedIn = false, unknown))
        assertEquals(State.Locked, t.update(5 * min, pluggedIn = false, unknown))
    }

    @Test
    fun `a restored locked state stays locked`() {
        val t = TetherLogic(initial = State.Locked)
        assertEquals(State.Locked, t.update(0, pluggedIn = false, home))
    }

    // ---- Lockdown --------------------------------------------------------------------------

    @Test
    fun `the first grace period running out locks the phone but not the apps`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(5 * min, pluggedIn = false, home)
        assertEquals(State.Locked, t.state)
        assertFalse(t.lockdown)
    }

    @Test
    fun `the grace period bought with the PIN running out starts lockdown`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(5 * min, pluggedIn = false, home)
        t.extendWithPin(6 * min)
        t.update(10 * min, pluggedIn = false, home)
        assertFalse(t.lockdown)
        assertEquals(State.Locked, t.update(11 * min, pluggedIn = false, home))
        assertTrue(t.lockdown)
    }

    @Test
    fun `a PIN used during the first countdown also counts`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.extendWithPin(1 * min)
        t.update(10 * min, pluggedIn = false, home)
        assertEquals(State.Locked, t.state)
        assertTrue(t.lockdown)
    }

    @Test
    fun `plugging in resets the PIN count`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.extendWithPin(1 * min)
        t.update(2 * min, pluggedIn = true, home)
        assertFalse(t.pinUsed)
        t.update(3 * min, pluggedIn = false, home)
        t.update(8 * min, pluggedIn = false, home)
        assertEquals(State.Locked, t.state)
        assertFalse(t.lockdown)
    }

    @Test
    fun `leaving home starts lockdown, even on a charger`() {
        val t = logic()
        t.update(0, pluggedIn = false, home)
        t.update(1 * min, pluggedIn = false, away)
        assertTrue(t.lockdown)

        val car = logic()
        car.update(0, pluggedIn = true, home)
        car.update(1 * min, pluggedIn = true, away)
        assertTrue(car.lockdown)
    }

    @Test
    fun `lockdown ends only at home and on a charger`() {
        val t = logic()
        t.update(0, pluggedIn = false, away)
        assertTrue(t.lockdown)
        // On a charger, but still away.
        t.update(1 * min, pluggedIn = true, away)
        assertTrue(t.lockdown)
        // Home, but not plugged in.
        t.update(2 * min, pluggedIn = false, home)
        assertTrue(t.lockdown)
        // Plugged in, but the location can't be confirmed.
        t.update(3 * min, pluggedIn = true, unknown)
        assertTrue(t.lockdown)
        // Home and plugged in.
        t.update(4 * min, pluggedIn = true, home)
        assertFalse(t.lockdown)
    }

    @Test
    fun `the settings code ends lockdown until the next time it starts`() {
        val t = logic()
        t.update(0, pluggedIn = false, away)
        assertTrue(t.overrideLockdown())
        assertFalse(t.lockdown)
        // Still away: it doesn't start again.
        t.update(1 * min, pluggedIn = false, away)
        assertFalse(t.lockdown)
        assertFalse(t.overrideLockdown())
        // Home, then out again: it does.
        t.update(2 * min, pluggedIn = false, home)
        t.update(3 * min, pluggedIn = false, away)
        assertTrue(t.lockdown)
    }

    @Test
    fun `losing the location while away does not count as leaving again`() {
        val t = logic()
        t.update(0, pluggedIn = false, away)
        t.overrideLockdown()
        t.update(1 * min, pluggedIn = false, unknown)
        t.update(2 * min, pluggedIn = false, away)
        assertFalse(t.lockdown)
    }

    @Test
    fun `a restored lockdown carries on`() {
        val t = TetherLogic(initial = State.Away, lockdown = true, wasAway = true)
        t.update(0, pluggedIn = false, away)
        assertTrue(t.lockdown)
        t.update(1 * min, pluggedIn = true, home)
        assertFalse(t.lockdown)
    }
}
