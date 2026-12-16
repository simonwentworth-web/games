package app.tagtether

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager

object Power {
    /**
     * True when a charger is connected (mains, USB or wireless). Deliberately "plugged in"
     * rather than "charging": a full battery, or battery protection holding the charge at 80%,
     * reports "not charging" while still on the charger, and that must still count as tethered.
     */
    fun isPluggedIn(context: Context): Boolean {
        val battery: Intent? = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        return (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
    }
}
