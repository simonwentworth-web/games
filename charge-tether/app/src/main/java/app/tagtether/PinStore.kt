package app.tagtether

import android.content.Context
import androidx.core.content.edit
import java.util.Base64

/** Stores the salted PIN hash and the wrong-PIN lockout state. Call [verify] off the main thread. */
class PinStore(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("tag_tether_pin", Context.MODE_PRIVATE)
    private val limiter = AttemptLimiter()

    sealed interface Result {
        data object Ok : Result
        data object NotSet : Result
        data class Wrong(val triesLeft: Int) : Result
        data class LockedOut(val remainingMs: Long) : Result
    }

    val isSet: Boolean get() = sp.contains(K_HASH)

    fun setPin(pin: String) {
        require(PinHasher.isValidPin(pin)) { "PIN must be ${PinHasher.MIN_LENGTH}-${PinHasher.MAX_LENGTH} digits" }
        val salt = PinHasher.newSalt()
        val hash = PinHasher.hash(pin, salt)
        sp.edit(commit = true) {
            putString(K_SALT, b64(salt))
            putString(K_HASH, b64(hash))
            putInt(K_ITERATIONS, PinHasher.ITERATIONS)
        }
        saveLimiter(limiter.afterSuccess())
    }

    fun lockedForMs(): Long = limiter.lockedForMs(limiterState(), now())

    @Synchronized
    fun verify(pin: String): Result {
        val hash = sp.getString(K_HASH, null) ?: return Result.NotSet
        val salt = sp.getString(K_SALT, null) ?: return Result.NotSet
        val iterations = sp.getInt(K_ITERATIONS, PinHasher.ITERATIONS)

        val state = limiterState()
        val locked = limiter.lockedForMs(state, now())
        if (locked > 0) return Result.LockedOut(locked)

        return if (PinHasher.matches(pin, unb64(salt), unb64(hash), iterations)) {
            saveLimiter(limiter.afterSuccess())
            Result.Ok
        } else {
            val next = limiter.afterFailure(state, now())
            saveLimiter(next)
            val lockedNow = limiter.lockedForMs(next, now())
            if (lockedNow > 0) Result.LockedOut(lockedNow) else Result.Wrong(limiter.triesLeft(next))
        }
    }

    private fun limiterState() = AttemptLimiter.State(
        failures = sp.getInt(K_FAILURES, 0),
        lockedUntil = sp.getLong(K_LOCKED_UNTIL, 0L),
    )

    private fun saveLimiter(s: AttemptLimiter.State) = sp.edit(commit = true) {
        putInt(K_FAILURES, s.failures)
        putLong(K_LOCKED_UNTIL, s.lockedUntil)
    }

    private fun now() = System.currentTimeMillis()
    private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
    private fun unb64(s: String) = Base64.getDecoder().decode(s)

    private companion object {
        const val K_HASH = "pin_hash"
        const val K_SALT = "pin_salt"
        const val K_ITERATIONS = "pin_iterations"
        const val K_FAILURES = "pin_failures"
        const val K_LOCKED_UNTIL = "pin_locked_until"
    }
}
