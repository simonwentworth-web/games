package app.tagtether

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Whether lockdown is on. [TetherService] decides; the app blocker and the screens follow.
 * Saved, so it holds across reboots and whichever part of the app starts first.
 */
object LockdownState {
    private val active = MutableStateFlow(false)
    @Volatile private var loaded = false

    private fun load(context: Context) {
        if (loaded) return
        synchronized(this) {
            if (loaded) return
            active.value = Prefs(context).lockdownActive
            loaded = true
        }
    }

    fun flow(context: Context): StateFlow<Boolean> {
        load(context)
        return active.asStateFlow()
    }

    fun isActive(context: Context): Boolean {
        load(context)
        return active.value
    }

    fun set(context: Context, on: Boolean) {
        load(context)
        Prefs(context).lockdownActive = on
        active.value = on
    }
}
