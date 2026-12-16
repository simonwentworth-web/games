package app.tagtether

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class Phase { IDLE, TETHERED, GRACE, LOCKED, AWAY }

data class MonitorSnapshot(
    val phase: Phase = Phase.IDLE,
    /** Time left before the phone locks (GRACE only). */
    val remainingMs: Long? = null,
    /** Distance from home at the last location fix, if home watching is on. */
    val distanceFromHomeM: Double? = null,
    /** Home is set, but location can't be used (permission or location switched off). */
    val locationUnavailable: Boolean = false,
)

/** Live status published by [TetherService] and observed by the activities. */
object MonitorState {
    private val _state = MutableStateFlow(MonitorSnapshot())
    val state: StateFlow<MonitorSnapshot> = _state.asStateFlow()

    fun set(snapshot: MonitorSnapshot) {
        _state.value = snapshot
    }
}
