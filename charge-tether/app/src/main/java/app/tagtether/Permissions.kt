package app.tagtether

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build

object Permissions {
    fun hasNotifications(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            granted(context, Manifest.permission.POST_NOTIFICATIONS)

    /** Android 14+ can withhold full-screen notifications, which put the PIN pad over the lock screen. */
    fun canShowFullScreen(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
            context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

    fun hasForegroundLocation(context: Context): Boolean = granted(context, Manifest.permission.ACCESS_FINE_LOCATION)

    /** Only "approximate" location: kilometres out, too vague to tell 50 m from home. */
    fun hasOnlyApproximateLocation(context: Context): Boolean =
        !hasForegroundLocation(context) && granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)

    /** "Allow all the time": needed to notice leaving home while the app isn't on screen. */
    fun hasBackgroundLocation(context: Context): Boolean =
        hasForegroundLocation(context) && granted(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    private fun granted(context: Context, permission: String) =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
}
