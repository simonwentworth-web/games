package app.tagtether

/**
 * The tether rules, as a small state machine.
 *
 * The phone itself:
 *  - Plugged in                         -> TETHERED (from any state; this is the "unlock").
 *  - More than 50 m from home           -> AWAY: the tether is paused, nothing counts down.
 *  - Unplugged at home                  -> GRACE: [graceMs] to plug back in.
 *  - Grace runs out                     -> LOCKED, until plugged in or the PIN is entered.
 *  - PIN during GRACE                   -> deadline pushed back by [extendMs].
 *  - PIN while LOCKED                   -> a fresh GRACE of [extendMs].
 *  - Coming home from AWAY, unplugged   -> a fresh GRACE (time to find the charger).
 *
 * Lockdown (the chosen apps are blocked), alongside the above:
 *  - Starts when the phone leaves home (even on a charger, e.g. in a car), or when time runs out
 *    again after the PIN bought more (the "second" grace period ends).
 *  - Ends when the phone is confirmed at home and on a charger, or when the settings code is
 *    entered ([overrideLockdown]). After the code it stays off until the next start.
 *  - Being unsure where the phone is (location off, no recent fix) never ends it.
 *
 * Times are milliseconds on a monotonic clock (the app uses elapsedRealtime).
 * Pure Kotlin, no Android dependencies, so it is unit-tested on the JVM.
 */
class TetherLogic(
    val graceMs: Long = DEFAULT_GRACE_MS,
    val extendMs: Long = DEFAULT_EXTEND_MS,
    initial: State = State.Tethered,
    lockdown: Boolean = false,
    pinUsed: Boolean = false,
    wasAway: Boolean = false,
) {
    sealed interface State {
        data object Tethered : State
        data class Grace(val deadline: Long) : State
        data object Locked : State
        data object Away : State
    }

    /** Where the phone is. UNKNOWN counts as home for the countdown, but can't end lockdown. */
    enum class Where { HOME, AWAY, UNKNOWN }

    var state: State = initial
        private set

    /** True while the chosen apps are blocked. */
    var lockdown: Boolean = lockdown
        private set

    /** The PIN has bought extra time since the phone was last plugged in or away. */
    var pinUsed: Boolean = pinUsed
        private set

    /** Where the phone was last known to be, ignoring UNKNOWN, so leaving home is spotted once. */
    private var wasAway = wasAway

    fun update(now: Long, pluggedIn: Boolean, where: Where): State {
        val away = where == Where.AWAY
        val before = state
        state = when {
            pluggedIn -> State.Tethered
            away -> State.Away
            else -> when (before) {
                State.Tethered, State.Away -> State.Grace(now + graceMs)
                is State.Grace -> if (now >= before.deadline) State.Locked else before
                State.Locked -> State.Locked
            }
        }

        if (away && !wasAway) lockdown = true
        if (before is State.Grace && state == State.Locked && pinUsed) lockdown = true
        if (pluggedIn && where == Where.HOME) lockdown = false

        if (where != Where.UNKNOWN) wasAway = away
        if (state == State.Tethered || state == State.Away) pinUsed = false
        return state
    }

    /** The PIN was entered. Returns false if there was nothing to extend (tethered or away). */
    fun extendWithPin(now: Long): Boolean {
        state = when (val s = state) {
            is State.Grace -> State.Grace(maxOf(s.deadline, now) + extendMs)
            State.Locked -> State.Grace(now + extendMs)
            State.Tethered, State.Away -> return false
        }
        pinUsed = true
        return true
    }

    /** The settings code was entered: lockdown ends until it next starts. Returns false if it was off. */
    fun overrideLockdown(): Boolean {
        if (!lockdown) return false
        lockdown = false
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
