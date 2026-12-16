package app.tagtether

import android.content.Context
import androidx.core.content.edit

/** Where the phone's home is. */
data class Home(val latitude: Double, val longitude: Double, val accuracyM: Float)

/** The tether state as last saved, so a restarted service carries on where it left off. */
data class SavedTether(
    val phase: String,
    val deadlineElapsed: Long,
    val deadlineWall: Long,
    val bootCount: Int,
    val away: Boolean,
    val pinUsed: Boolean,
)

class Prefs(context: Context) {
    // File name kept from the Bluetooth version, so an in-place upgrade keeps settings.
    private val sp = context.applicationContext.getSharedPreferences("tag_tether", Context.MODE_PRIVATE)

    /** True while the user wants the tether on; survives reboots and service restarts. */
    var armed: Boolean
        get() = sp.getBoolean(K_ARMED, false)
        set(v) = sp.edit(commit = true) { putBoolean(K_ARMED, v) }

    var home: Home?
        get() {
            if (!sp.contains(K_HOME_LAT)) return null
            return Home(
                latitude = Double.fromBits(sp.getLong(K_HOME_LAT, 0)),
                longitude = Double.fromBits(sp.getLong(K_HOME_LON, 0)),
                accuracyM = sp.getFloat(K_HOME_ACC, 0f),
            )
        }
        set(v) = sp.edit {
            if (v == null) {
                remove(K_HOME_LAT)
                remove(K_HOME_LON)
                remove(K_HOME_ACC)
            } else {
                putLong(K_HOME_LAT, v.latitude.toRawBits())
                putLong(K_HOME_LON, v.longitude.toRawBits())
                putFloat(K_HOME_ACC, v.accuracyM)
            }
        }

    var savedTether: SavedTether?
        get() {
            val phase = sp.getString(K_PHASE, null) ?: return null
            return SavedTether(
                phase = phase,
                deadlineElapsed = sp.getLong(K_DEADLINE_ELAPSED, 0),
                deadlineWall = sp.getLong(K_DEADLINE_WALL, 0),
                bootCount = sp.getInt(K_BOOT_COUNT, -1),
                away = sp.getBoolean(K_AWAY, false),
                pinUsed = sp.getBoolean(K_PIN_USED, false),
            )
        }
        set(v) = sp.edit(commit = true) {
            if (v == null) {
                listOf(K_PHASE, K_DEADLINE_ELAPSED, K_DEADLINE_WALL, K_BOOT_COUNT, K_AWAY, K_PIN_USED).forEach(::remove)
            } else {
                putString(K_PHASE, v.phase)
                putLong(K_DEADLINE_ELAPSED, v.deadlineElapsed)
                putLong(K_DEADLINE_WALL, v.deadlineWall)
                putInt(K_BOOT_COUNT, v.bootCount)
                putBoolean(K_AWAY, v.away)
                putBoolean(K_PIN_USED, v.pinUsed)
            }
        }

    /** Package names of the apps blocked during lockdown. */
    var lockdownApps: Set<String>
        get() = sp.getStringSet(K_LOCKDOWN_APPS, emptySet()).orEmpty().toSet()
        set(v) = sp.edit(commit = true) { putStringSet(K_LOCKDOWN_APPS, v.toSet()) }

    /** Read and written through [LockdownState], which also tells the app blocker. */
    internal var lockdownActive: Boolean
        get() = sp.getBoolean(K_LOCKDOWN, false)
        set(v) = sp.edit(commit = true) { putBoolean(K_LOCKDOWN, v) }

    fun wasAsked(permission: String): Boolean = permission in sp.getStringSet(K_ASKED, emptySet()).orEmpty()

    fun markAsked(permission: String) = sp.edit {
        putStringSet(K_ASKED, sp.getStringSet(K_ASKED, emptySet()).orEmpty() + permission)
    }

    private companion object {
        const val K_ARMED = "tether_armed"
        const val K_HOME_LAT = "home_lat"
        const val K_HOME_LON = "home_lon"
        const val K_HOME_ACC = "home_accuracy"
        const val K_PHASE = "tether_phase"
        const val K_DEADLINE_ELAPSED = "tether_deadline_elapsed"
        const val K_DEADLINE_WALL = "tether_deadline_wall"
        const val K_BOOT_COUNT = "tether_boot_count"
        const val K_AWAY = "tether_away"
        const val K_PIN_USED = "tether_pin_used"
        const val K_LOCKDOWN = "lockdown_active"
        const val K_LOCKDOWN_APPS = "lockdown_apps"
        const val K_ASKED = "asked_permission_set"
    }
}
