package app.tagtether

import android.os.SystemClock

/**
 * The settings screens are open for a few minutes after the settings code is entered, and stay
 * open while they're being used. While a session is open, lockdown doesn't block apps, so that
 * Android's own settings can be opened from here (they're often on the lockdown list).
 * Kept in memory only: if the app is closed, the code is needed again.
 */
object SettingsSession {
    private const val TIMEOUT_MS = 3 * 60_000L

    @Volatile private var expiresAt = 0L

    fun open() {
        expiresAt = now() + TIMEOUT_MS
    }

    val isOpen: Boolean get() = now() < expiresAt

    /** Extends an open session; does nothing to an expired one. */
    fun touch() {
        if (isOpen) open()
    }

    fun close() {
        expiresAt = 0L
    }

    private fun now() = SystemClock.elapsedRealtime()
}
