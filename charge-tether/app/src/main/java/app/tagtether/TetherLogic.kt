package app.tagtether

/**
 * The tether rules, as a small state machine:
 *
 *  - Plugged in                         -> TETHERED (from any state; this is the "unlock").
 *  - More than 50 m from home           -> AWAY: the tether is paused, nothing counts down.
 *  - Unplugged at home                  -> GRACE: [graceMs] to plug back in.
 *  - Grace runs out                     -> LOCKED, until plugged in or the PIN is entered.
 *  - PIN during GRACE                   -> deadline pushed back by [extendMs].
 *  - PIN while LOCKED                   -> a fresh GRACE of [extendMs].
 *  - Coming home from AWAY, unplugged   -> a fresh GRACE (time to find the charger).
 *
 * Times are milliseconds on a monotonic clock (the app uses elapsedRealtime).
 * Pure Kotlin, no Android dependencies, so it is unit-tested on the JVM.
 */
class TetherLogic(
    val graceMs: Long = DEFAULT_GRACE_MS,
    val extendMs: Long = DEFAULT_EXTEND_MS,
    initial: State = State.Tethered,
) {
    sealed interface State {
        data object Tethered : State
        data class Grace(val deadline: Long) : State
        data object Locked : State
        data object Away : State
    }

    var state: State = initial
        private set

    fun update(now: Long, pluggedIn: Boolean, away: Boolean): State {
        state = when {
            pluggedIn -> State.Tethered
            away -> State.Away
            else -> when (val s = state) {
                State.Tethered, State.Away -> State.Grace(now + graceMs)
                is State.Grace -> if (now >= s.deadline) State.Locked else s
                State.Locked -> State.Locked
            }
        }
        return state
    }

    /** The PIN was entered. Returns false if there was nothing to extend (tethered or away). */
    fun extendWithPin(now: Long): Boolean {
        state = when (val s = state) {
            is State.Grace -> State.Grace(maxOf(s.deadline, now) + extendMs)
            State.Locked -> State.Grace(now + extendMs)
            State.Tethered, State.Away -> return false
        }
        return true
    }

    fun remainingMs(now: Long): Long? = (state as? State.Grace)?.let { (it.deadline - now).coerceAtLeast(0) }

    companion object {
        const val DEFAULT_GRACE_MS = 5 * 60_000L
        const val DEFAULT_EXTEND_MS = 5 * 60_000L

        /** When to warn that the phone is about to lock. */
        const val WARNING_MS = 60_000L
    }
}
