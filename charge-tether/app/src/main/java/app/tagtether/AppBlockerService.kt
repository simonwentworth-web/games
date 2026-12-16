package app.tagtether

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityEvent
import android.view.inputmethod.InputMethodManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

object AppBlocker {
    fun component(context: Context) = ComponentName(context, AppBlockerService::class.java)

    /** True if the app blocker is switched on in Android's Accessibility settings. */
    fun isEnabled(context: Context): Boolean {
        val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES)
            ?: return false
        val me = component(context)
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == me }
    }
}

/**
 * Blocks the chosen apps during lockdown. It only listens for "a new window came to the front" and
 * reads nothing else: not the screen's content, not what's typed.
 *
 * When a locked app comes to the front (or is already in front when lockdown starts), it puts
 * [AppBlockActivity] over it. Accessibility services are allowed to open screens from the
 * background, which ordinary apps aren't.
 */
class AppBlockerService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())
    private var scope: CoroutineScope? = null
    private var prefs: Prefs? = null
    private var imePackages: Set<String> = emptySet()

    /** The package whose window is in front, ignoring the system UI and keyboards. */
    private var foreground: String? = null
    private var checkingPackage: String? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        prefs = Prefs(this)
        imePackages = keyboards()
        scope?.cancel()
        scope = MainScope().apply {
            launch {
                LockdownState.flow(this@AppBlockerService).collect { on ->
                    if (on) foreground?.let(::blockIfLocked)
                }
            }
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        // The notification shade, lock screen and keyboards appear over apps without replacing them.
        if (pkg == SYSTEM_UI || pkg in imePackages) return
        if (event.className?.toString()?.endsWith("SoftInputWindow") == true) return
        foreground = pkg
        blockIfLocked(pkg)
    }

    override fun onInterrupt() = Unit

    override fun onDestroy() {
        scope?.cancel()
        scope = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun shouldBlock(pkg: String): Boolean {
        if (pkg == packageName) return false
        if (!LockdownState.isActive(this) || SettingsSession.isOpen) return false
        return pkg in (prefs ?: return false).lockdownApps
    }

    private fun blockIfLocked(pkg: String) {
        if (!shouldBlock(pkg)) return
        try {
            startActivity(AppBlockActivity.intent(this, pkg))
        } catch (e: RuntimeException) {
            Log.w(TAG, "Couldn't open the block screen", e)
        }
        // If the block screen didn't come up, leave the app for the home screen anyway.
        checkingPackage = pkg
        handler.removeCallbacks(stillInFront)
        handler.postDelayed(stillInFront, FALLBACK_MS)
    }

    private val stillInFront = Runnable {
        val pkg = checkingPackage ?: return@Runnable
        checkingPackage = null
        if (foreground == pkg && shouldBlock(pkg)) {
            Log.w(TAG, "Block screen didn't appear; going home")
            performGlobalAction(GLOBAL_ACTION_HOME)
        }
    }

    private fun keyboards(): Set<String> =
        getSystemService(InputMethodManager::class.java)?.enabledInputMethodList
            ?.map { it.packageName }?.toSet()
            .orEmpty()

    private companion object {
        const val TAG = "AppBlocker"
        const val SYSTEM_UI = "com.android.systemui"
        const val FALLBACK_MS = 1_500L
    }
}
