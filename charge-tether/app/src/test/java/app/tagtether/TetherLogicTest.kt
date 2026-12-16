package app.tagtether

import app.tagtether.TetherLogic.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TetherLogicTest {
    private val min = 60_000L
    private fun logic() = TetherLogic(graceMs = 5 * min, extendMs = 5 * min)

    @Test
    fun `plugged in is tethered`() {
        val t = logic()
        assertEquals(State.Tethered, t.update(0, pluggedIn = true, away = false))
    }

    @Test
    fun `unplugging at home starts a 5 minute grace period, then locks`() {
        val t = logic()
        t.update(0, pluggedIn = true, away = false)
        assertEquals(State.Grace(1_000 + 5 * min), t.update(1_000, pluggedIn = false, away = false))
        assertEquals(State.Grace(1_000 + 5 * min), t.update(1_000 + 5 * min - 1, pluggedIn = false, away = false))
        assertEquals(State.Locked, t.update(1_000 + 5 * min, pluggedIn = false, away = false))
    }

    @Test
    fun `stays locked until plugged in`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = false)
        t.update(5 * min, pluggedIn = false, away = false)
        assertEquals(State.Locked, t.update(60 * min, pluggedIn = false, away = false))
        assertEquals(State.Tethered, t.update(61 * min, pluggedIn = true, away = false))
    }

    @Test
    fun `plugging back in during grace cancels the countdown, and unplugging again restarts it`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = false)
        t.update(4 * min, pluggedIn = true, away = false)
        assertEquals(State.Grace(10 * min), t.update(5 * min, pluggedIn = false, away = false))
    }

    @Test
    fun `PIN while locked gives a fresh 5 minutes`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = false)
        t.update(5 * min, pluggedIn = false, away = false)
        assertTrue(t.extendWithPin(20 * min))
        assertEquals(State.Grace(25 * min), t.state)
        assertEquals(State.Locked, t.update(25 * min, pluggedIn = false, away = false))
    }

    @Test
    fun `PIN during grace adds 5 minutes to what is left`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = false)
        assertTrue(t.extendWithPin(2 * min))
        assertEquals(State.Grace(10 * min), t.state)
        assertTrue(t.extendWithPin(3 * min))
        assertEquals(State.Grace(15 * min), t.state)
        assertEquals(12 * min, t.remainingMs(3 * min))
    }

    @Test
    fun `PIN does nothing when tethered or away`() {
        val t = logic()
        t.update(0, pluggedIn = true, away = false)
        assertFalse(t.extendWithPin(0))
        t.update(1, pluggedIn = false, away = true)
        assertFalse(t.extendWithPin(1))
        assertEquals(State.Away, t.state)
        assertNull(t.remainingMs(1))
    }

    @Test
    fun `leaving home pauses the tether, from grace or from locked`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = false)
        assertEquals(State.Away, t.update(1 * min, pluggedIn = false, away = true))
        assertEquals(State.Away, t.update(90 * min, pluggedIn = false, away = true))

        val locked = logic()
        locked.update(0, pluggedIn = false, away = false)
        locked.update(5 * min, pluggedIn = false, away = false)
        assertEquals(State.Away, locked.update(6 * min, pluggedIn = false, away = true))
    }

    @Test
    fun `coming home unplugged starts a fresh grace period`() {
        val t = logic()
        t.update(0, pluggedIn = false, away = true)
        assertEquals(State.Grace(100 * min + 5 * min), t.update(100 * min, pluggedIn = false, away = false))
    }

    @Test
    fun `plugged in counts even away from home`() {
        val t = logic()
        assertEquals(State.Tethered, t.update(0, pluggedIn = true, away = true))
    }

    @Test
    fun `a restored locked state stays locked`() {
        val t = TetherLogic(initial = State.Locked)
        assertEquals(State.Locked, t.update(0, pluggedIn = false, away = false))
    }
}
