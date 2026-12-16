package app.tagtether

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SecretHasherTest {
    @Test
    fun `correct secret matches, wrong secret does not`() {
        val salt = SecretHasher.newSalt()
        val hash = SecretHasher.hash("2468", salt, iterations = 1_000)
        assertTrue(SecretHasher.matches("2468", salt, hash, iterations = 1_000))
        assertFalse(SecretHasher.matches("2469", salt, hash, iterations = 1_000))
        assertFalse(SecretHasher.matches("24680", salt, hash, iterations = 1_000))
    }

    @Test
    fun `salt changes the hash`() {
        val a = SecretHasher.hash("2468", SecretHasher.newSalt(), iterations = 1_000)
        val b = SecretHasher.hash("2468", SecretHasher.newSalt(), iterations = 1_000)
        assertFalse(a.contentEquals(b))
        assertEquals(32, a.size)
    }
}

class SecretTest {
    @Test
    fun `validates PIN format`() {
        assertTrue(Secret.PIN.isValid("1234"))
        assertTrue(Secret.PIN.isValid("12345678"))
        assertFalse(Secret.PIN.isValid("123"))
        assertFalse(Secret.PIN.isValid("123456789"))
        assertFalse(Secret.PIN.isValid("12a4"))
        assertFalse(Secret.PIN.isValid(""))
    }

    @Test
    fun `the settings code is exactly 20 digits`() {
        assertTrue(Secret.SETTINGS_CODE.isValid("01234567890123456789"))
        assertFalse(Secret.SETTINGS_CODE.isValid("0123456789012345678"))
        assertFalse(Secret.SETTINGS_CODE.isValid("012345678901234567890"))
        assertFalse(Secret.SETTINGS_CODE.isValid("0123 5678 0123 5678 0"))
    }

    @Test
    fun `random codes are valid and differ`() {
        val a = Secret.randomCode()
        val b = Secret.randomCode()
        assertTrue(Secret.SETTINGS_CODE.isValid(a))
        assertTrue(Secret.SETTINGS_CODE.isValid(b))
        assertFalse(a == b)
    }

    @Test
    fun `codes are grouped in fours`() {
        assertEquals("0123 4567 8901 2345 6789", Secret.group("01234567890123456789"))
        assertEquals("1234 56", Secret.group("123456"))
        assertEquals("", Secret.group(""))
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
