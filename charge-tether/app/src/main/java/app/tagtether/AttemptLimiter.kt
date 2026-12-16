package app.tagtether

/**
 * Brute-force protection for the PIN pad: after [maxFailures] wrong PINs in a row the pad
 * locks for [lockoutMs]. A 4-digit PIN then takes many hours to guess.
 */
class AttemptLimiter(
    val maxFailures: Int = 5,
    val lockoutMs: Long = 30_000L,
) {
    data class State(val failures: Int = 0, val lockedUntil: Long = 0L)

    /** Milliseconds left on the lockout, capped so a clock jump can't lock the pad forever. */
    fun lockedForMs(state: State, nowMs: Long): Long =
        (state.lockedUntil - nowMs).coerceIn(0L, lockoutMs)

    fun afterFailure(state: State, nowMs: Long): State {
        val failures = state.failures + 1
        return if (failures >= maxFailures) {
            State(failures = 0, lockedUntil = nowMs + lockoutMs)
        } else {
            state.copy(failures = failures)
        }
    }

    fun afterSuccess(): State = State()

    fun triesLeft(state: State): Int = maxFailures - state.failures
}
