package app.tagtether

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinHasherTest {
    @Test
    fun `validates PIN format`() {
        assertTrue(PinHasher.isValidPin("1234"))
        assertTrue(PinHasher.isValidPin("12345678"))
        assertFalse(PinHasher.isValidPin("123"))
        assertFalse(PinHasher.isValidPin("123456789"))
        assertFalse(PinHasher.isValidPin("12a4"))
        assertFalse(PinHasher.isValidPin(""))
    }

    @Test
    fun `correct PIN matches, wrong PIN does not`() {
        val salt = PinHasher.newSalt()
        val hash = PinHasher.hash("2468", salt, iterations = 1_000)
        assertTrue(PinHasher.matches("2468", salt, hash, iterations = 1_000))
        assertFalse(PinHasher.matches("2469", salt, hash, iterations = 1_000))
        assertFalse(PinHasher.matches("24680", salt, hash, iterations = 1_000))
    }

    @Test
    fun `salt changes the hash`() {
        val a = PinHasher.hash("2468", PinHasher.newSalt(), iterations = 1_000)
        val b = PinHasher.hash("2468", PinHasher.newSalt(), iterations = 1_000)
        assertFalse(a.contentEquals(b))
        assertEquals(32, a.size)
    }
}

class AttemptLimiterTest {
    private val limiter = AttemptLimiter(maxFailures = 5, lockoutMs = 30_000)

    @Test
    fun `locks after five failures and unlocks after the lockout`() {
        var s = AttemptLimiter.State()
        repeat(4) {
            s = limiter.afterFailure(s, 0)
            assertEquals(0, limiter.lockedForMs(s, 0))
        }
        assertEquals(1, limiter.triesLeft(s))
        s = limiter.afterFailure(s, 1_000)
        assertEquals(30_000, limiter.lockedForMs(s, 1_000))
        assertEquals(10_000, limiter.lockedForMs(s, 21_000))
        assertEquals(0, limiter.lockedForMs(s, 31_000))
        assertEquals(5, limiter.triesLeft(s))
    }

    @Test
    fun `success clears failures`() {
        var s = limiter.afterFailure(AttemptLimiter.State(), 0)
        s = limiter.afterFailure(s, 0)
        assertEquals(AttemptLimiter.State(), limiter.afterSuccess())
        assertEquals(3, limiter.triesLeft(s))
    }

    @Test
    fun `a clock jump cannot lock the pad for longer than the lockout`() {
        val s = AttemptLimiter.State(failures = 0, lockedUntil = 10_000_000)
        assertEquals(30_000, limiter.lockedForMs(s, 0))
    }
}
