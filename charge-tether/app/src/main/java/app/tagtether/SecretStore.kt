package app.tagtether

import android.content.Context
import androidx.core.content.edit
import java.util.Base64

/**
 * Stores one secret's salted hash and its wrong-attempt lockout state. Call [verify] and [set] off
 * the main thread (PBKDF2 is deliberately slow).
 */
class SecretStore(context: Context, val secret: Secret) {
    // File name kept from version 2, where it held only the PIN.
    private val sp = context.applicationContext.getSharedPreferences("tag_tether_pin", Context.MODE_PRIVATE)
    private val limiter = AttemptLimiter()

    private val kHash = "${secret.prefix}_hash"
    private val kSalt = "${secret.prefix}_salt"
    private val kIterations = "${secret.prefix}_iterations"
    private val kFailures = "${secret.prefix}_failures"
    private val kLockedUntil = "${secret.prefix}_locked_until"

    sealed interface Result {
        data object Ok : Result
        data object NotSet : Result
        data class Wrong(val triesLeft: Int) : Result
        data class LockedOut(val remainingMs: Long) : Result
    }

    val isSet: Boolean get() = sp.contains(kHash)

    fun set(value: String) {
        require(secret.isValid(value)) { "Must be ${secret.minLength}-${secret.maxLength} digits" }
        val salt = SecretHasher.newSalt()
        val hash = SecretHasher.hash(value, salt)
        sp.edit(commit = true) {
            putString(kSalt, b64(salt))
            putString(kHash, b64(hash))
            putInt(kIterations, SecretHasher.ITERATIONS)
        }
        saveLimiter(limiter.afterSuccess())
    }

    fun lockedForMs(): Long = limiter.lockedForMs(limiterState(), now())

    fun verify(value: String): Result = synchronized(LOCK) {
        val hash = sp.getString(kHash, null) ?: return Result.NotSet
        val salt = sp.getString(kSalt, null) ?: return Result.NotSet
        val iterations = sp.getInt(kIterations, SecretHasher.ITERATIONS)

        val state = limiterState()
        val locked = limiter.lockedForMs(state, now())
        if (locked > 0) return Result.LockedOut(locked)

        return if (SecretHasher.matches(value, unb64(salt), unb64(hash), iterations)) {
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
        failures = sp.getInt(kFailures, 0),
        lockedUntil = sp.getLong(kLockedUntil, 0L),
    )

    private fun saveLimiter(s: AttemptLimiter.State) = sp.edit(commit = true) {
        putInt(kFailures, s.failures)
        putLong(kLockedUntil, s.lockedUntil)
    }

    private fun now() = System.currentTimeMillis()
    private fun b64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
    private fun unb64(s: String) = Base64.getDecoder().decode(s)

    private companion object {
        /** Shared by every instance, so two screens checking at once can't both skip the lockout. */
        val LOCK = Any()
    }
}
