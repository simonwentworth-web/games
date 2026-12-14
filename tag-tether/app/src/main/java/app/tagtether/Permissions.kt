package app.tagtether

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build

object Permissions {
    /** Runtime permissions to request. Location isn't needed: BLUETOOTH_SCAN uses neverForLocation. */
    fun runtime(): Array<String> = buildList {
        add(Manifest.permission.BLUETOOTH_SCAN)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
    }.toTypedArray()

    fun hasScan(context: Context): Boolean = granted(context, Manifest.permission.BLUETOOTH_SCAN)

    fun hasNotifications(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            granted(context, Manifest.permission.POST_NOTIFICATIONS)

    fun hasAllRuntime(context: Context): Boolean = runtime().all { granted(context, it) }

    private fun granted(context: Context, permission: String) =
        context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
}
