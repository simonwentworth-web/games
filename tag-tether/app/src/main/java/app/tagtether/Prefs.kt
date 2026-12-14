package app.tagtether

import android.content.Context
import androidx.core.content.edit
import java.util.UUID

enum class MatchMode {
    /** Only the tag picked on the calibration screen, by Bluetooth address. */
    EXACT_DEVICE,

    /** Any Tile tag (service 0xFEED). Use if your Tile starts changing its address. */
    ANY_TILE,
}

class Prefs(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("tag_tether", Context.MODE_PRIVATE)

    var tagAddress: String?
        get() = sp.getString(K_ADDRESS, null)
        private set(v) = sp.edit { putString(K_ADDRESS, v) }

    var tagLabel: String?
        get() = sp.getString(K_LABEL, null)
        private set(v) = sp.edit { putString(K_LABEL, v) }

    var tagIsTile: Boolean
        get() = sp.getBoolean(K_IS_TILE, false)
        private set(v) = sp.edit { putBoolean(K_IS_TILE, v) }

    /** Service UUIDs the tag advertised during calibration; used for screen-off scan filters. */
    var tagServiceUuids: Set<UUID>
        get() = sp.getStringSet(K_UUIDS, emptySet()).orEmpty()
            .mapNotNull { runCatching { UUID.fromString(it) }.getOrNull() }.toSet()
        private set(v) = sp.edit { putStringSet(K_UUIDS, v.map { it.toString() }.toSet()) }

    var matchMode: MatchMode
        get() = sp.getString(K_MODE, null)
            ?.let { runCatching { MatchMode.valueOf(it) }.getOrNull() } ?: MatchMode.EXACT_DEVICE
        set(v) = sp.edit { putString(K_MODE, v.name) }

    var thresholdDbm: Int
        get() = sp.getInt(K_THRESHOLD, Calibration.DEFAULT_THRESHOLD_DBM)
        set(v) = sp.edit { putInt(K_THRESHOLD, v) }

    var triggerSeconds: Int
        get() = sp.getInt(K_TRIGGER, Calibration.DEFAULT_TRIGGER_SECONDS)
        set(v) = sp.edit { putInt(K_TRIGGER, v) }

    var nearRssi: Int?
        get() = sp.getInt(K_NEAR, NONE).takeIf { it != NONE }
        set(v) = sp.edit { putInt(K_NEAR, v ?: NONE) }

    var farRssi: Int?
        get() = sp.getInt(K_FAR, NONE).takeIf { it != NONE }
        set(v) = sp.edit { putInt(K_FAR, v ?: NONE) }

    /** True while the user wants monitoring on; survives reboots and service restarts. */
    var armed: Boolean
        get() = sp.getBoolean(K_ARMED, false)
        set(v) = sp.edit(commit = true) { putBoolean(K_ARMED, v) }

    /** True while the alarm is sounding, so a restarted service resumes it. */
    var alarmActive: Boolean
        get() = sp.getBoolean(K_ALARM, false)
        set(v) = sp.edit(commit = true) { putBoolean(K_ALARM, v) }

    var askedForPermissions: Boolean
        get() = sp.getBoolean(K_ASKED, false)
        set(v) = sp.edit { putBoolean(K_ASKED, v) }

    val hasTag: Boolean get() = tagAddress != null

    fun saveTag(address: String, label: String, isTile: Boolean, serviceUuids: Set<UUID>) {
        tagAddress = address
        tagLabel = label
        tagIsTile = isTile
        tagServiceUuids = serviceUuids
    }

    private companion object {
        const val NONE = Int.MIN_VALUE
        const val K_ADDRESS = "tag_address"
        const val K_LABEL = "tag_label"
        const val K_IS_TILE = "tag_is_tile"
        const val K_UUIDS = "tag_uuids"
        const val K_MODE = "match_mode"
        const val K_THRESHOLD = "threshold_dbm"
        const val K_TRIGGER = "trigger_seconds"
        const val K_NEAR = "near_rssi"
        const val K_FAR = "far_rssi"
        const val K_ARMED = "armed"
        const val K_ALARM = "alarm_active"
        const val K_ASKED = "asked_permissions"
    }
}
