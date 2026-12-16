package app.tagtether

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

object Notifications {
    private const val CHANNEL_MONITOR = "monitor"
    private const val CHANNEL_LOCK = "lock"
    private const val CHANNEL_INFO = "info"

    const val ID_MONITOR = 1
    private const val ID_LOCK = 2
    private const val ID_INFO = 3
    private const val ID_LOCKDOWN = 4

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        // Old channel from the Bluetooth version.
        nm.deleteNotificationChannel("alarm")
        nm.createNotificationChannels(
            listOf(
                NotificationChannel(CHANNEL_MONITOR, context.getString(R.string.channel_monitor), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
                NotificationChannel(CHANNEL_LOCK, context.getString(R.string.channel_lock), NotificationManager.IMPORTANCE_HIGH)
                    .apply {
                        // The chime is played by ChimePlayer, not by the notification.
                        setSound(null, null)
                        enableVibration(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    },
                NotificationChannel(CHANNEL_INFO, context.getString(R.string.channel_info), NotificationManager.IMPORTANCE_HIGH),
            ),
        )
    }

    /** The ongoing notification. With [countdownToWallMs] it shows a live countdown to that time. */
    fun monitor(context: Context, text: String, countdownToWallMs: Long? = null): Notification =
        NotificationCompat.Builder(context, CHANNEL_MONITOR)
            .setSmallIcon(R.drawable.ic_stat_plug)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(mainIntent(context))
            .apply {
                if (countdownToWallMs != null) {
                    setWhen(countdownToWallMs)
                    setShowWhen(true)
                    setUsesChronometer(true)
                    setChronometerCountDown(true)
                } else {
                    setShowWhen(false)
                }
            }
            .build()

    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun updateMonitor(context: Context, text: String, countdownToWallMs: Long? = null) {
        if (!Permissions.hasNotifications(context)) return
        NotificationManagerCompat.from(context).notify(ID_MONITOR, monitor(context, text, countdownToWallMs))
    }

    /**
     * Posts the lock notification with a full-screen intent. On a locked or sleeping phone this
     * opens [LockActivity] over the lock screen. Cancels first so that re-posting (when the screen
     * turns on, or after someone unlocks) launches it again.
     */
    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun postLock(context: Context) {
        if (!Permissions.hasNotifications(context)) return
        val pi = PendingIntent.getActivity(
            context,
            1,
            LockActivity.intent(context),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(context, CHANNEL_LOCK)
            .setSmallIcon(R.drawable.ic_stat_plug)
            .setContentTitle(context.getString(R.string.lock_title))
            .setContentText(context.getString(R.string.lock_notif_text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(pi, true)
            .setContentIntent(pi)
            .build()
        val nm = NotificationManagerCompat.from(context)
        nm.cancel(ID_LOCK)
        nm.notify(ID_LOCK, n)
    }

    fun cancelLock(context: Context) {
        NotificationManagerCompat.from(context).cancel(ID_LOCK)
    }

    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun postInfo(context: Context, title: String, text: String) {
        if (!Permissions.hasNotifications(context)) return
        ensureChannels(context)
        val n = NotificationCompat.Builder(context, CHANNEL_INFO)
            .setSmallIcon(R.drawable.ic_stat_plug)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setTimeoutAfter(INFO_TIMEOUT_MS)
            .setContentIntent(mainIntent(context))
            .build()
        NotificationManagerCompat.from(context).notify(ID_INFO, n)
    }

    fun cancelInfo(context: Context) {
        NotificationManagerCompat.from(context).cancel(ID_INFO)
    }

    /** Lockdown has started. Stays until it ends (or is swiped away). */
    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun postLockdown(context: Context, blockerOn: Boolean) {
        if (!Permissions.hasNotifications(context)) return
        val text = context.getString(if (blockerOn) R.string.lockdown_notif_text else R.string.lockdown_notif_text_blocker_off)
        val n = NotificationCompat.Builder(context, CHANNEL_INFO)
            .setSmallIcon(R.drawable.ic_stat_plug)
            .setContentTitle(context.getString(R.string.lockdown_notif_title))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(mainIntent(context))
            .build()
        NotificationManagerCompat.from(context).notify(ID_LOCKDOWN, n)
    }

    fun cancelLockdown(context: Context) {
        NotificationManagerCompat.from(context).cancel(ID_LOCKDOWN)
    }

    private const val INFO_TIMEOUT_MS = 10 * 60_000L

    private fun mainIntent(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
