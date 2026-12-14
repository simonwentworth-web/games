package app.tagtether

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class Phase { IDLE, WAITING_FOR_TAG, IN_RANGE, WEAK, ALARMING }

data class MonitorSnapshot(
    val phase: Phase = Phase.IDLE,
    val rssi: Int? = null,
    val smoothedRssi: Double? = null,
    val thresholdDbm: Int = Calibration.DEFAULT_THRESHOLD_DBM,
    val alarmInMs: Long? = null,
    val lastHeardAgoMs: Long? = null,
    val bluetoothOn: Boolean = true,
    val testAlarm: Boolean = false,
)

/** Live status published by [MonitorService] and observed by the activities. */
object MonitorState {
    private val _state = MutableStateFlow(MonitorSnapshot())
    val state: StateFlow<MonitorSnapshot> = _state.asStateFlow()

    fun set(snapshot: MonitorSnapshot) {
        _state.value = snapshot
    }
}
