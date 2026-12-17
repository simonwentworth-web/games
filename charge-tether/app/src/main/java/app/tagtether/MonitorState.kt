package app.tagtether

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class Phase { IDLE, TETHERED, GRACE, LOCKED, AWAY }

/** Why the phone's location isn't being watched. */
enum class LocationProblem { NO_HOME, NOT_ALLOWED, NOT_PRECISE, NOT_ALWAYS, SWITCHED_OFF }

/** What the home watching is doing, for the location check in settings. */
data class LocationDiag(
    /** Null while location is being watched. */
    val problem: LocationProblem?,
    val mode: HomeWatcher.Mode,
    /** Fixes received since the tether started. */
    val fixCount: Int,
    val lastFixAgeMs: Long?,
    val lastDistanceM: Double?,
    val lastAccuracyM: Double?,
    val lastFix: HomeZone.Fix?,
    val outsideStreak: Int,
    val outsideNeeded: Int,
    val away: Boolean,
    /** How long ago the phone was last seen inside the home zone. */
    val homeSeenAgoMs: Long?,
    /** The service is running as a location foreground service. */
    val locationService: Boolean,
)

data class MonitorSnapshot(
    val phase: Phase = Phase.IDLE,
    /** Time left before the phone locks (GRACE only). */
    val remainingMs: Long? = null,
    /** Distance from home at the last location fix, if home watching is on. */
    val distanceFromHomeM: Double? = null,
    /** Home is set, but location can't be used (permission or location switched off). */
    val locationUnavailable: Boolean = false,
    val location: LocationDiag? = null,
)

/** Live status published by [TetherService] and observed by the activities. */
object MonitorState {
    private val _state = MutableStateFlow(MonitorSnapshot())
    val state: StateFlow<MonitorSnapshot> = _state.asStateFlow()

    fun set(snapshot: MonitorSnapshot) {
        _state.value = snapshot
    }
}
