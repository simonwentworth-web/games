package app.tagtether

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/** Re-arms after a reboot or app update if the tether was on, so rebooting doesn't switch it off. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Prefs(context).armed) return
        try {
            TetherService.resume(context)
        } catch (e: RuntimeException) {
            Log.w("BootReceiver", "Couldn't restart monitoring", e)
            Notifications.postInfo(context, context.getString(R.string.notif_stopped_title), context.getString(R.string.notif_stopped_text))
        }
    }
}
