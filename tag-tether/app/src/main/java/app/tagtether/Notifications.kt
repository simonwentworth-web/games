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
    private const val CHANNEL_ALARM = "alarm"
    private const val CHANNEL_INFO = "info"

    const val ID_MONITOR = 1
    private const val ID_ALARM = 2
    private const val ID_INFO = 3

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannels(
            listOf(
                NotificationChannel(CHANNEL_MONITOR, context.getString(R.string.channel_monitor), NotificationManager.IMPORTANCE_LOW)
                    .apply { setShowBadge(false) },
                NotificationChannel(CHANNEL_ALARM, context.getString(R.string.channel_alarm), NotificationManager.IMPORTANCE_HIGH)
                    .apply {
                        // The siren is played by AlarmPlayer, not by the notification.
                        setSound(null, null)
                        enableVibration(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                        setBypassDnd(true)
                    },
                NotificationChannel(CHANNEL_INFO, context.getString(R.string.channel_info), NotificationManager.IMPORTANCE_DEFAULT),
            ),
        )
    }

    fun monitor(context: Context, text: String): Notification =
        NotificationCompat.Builder(context, CHANNEL_MONITOR)
            .setSmallIcon(R.drawable.ic_stat_tag)
            .setContentTitle(context.getString(R.string.notif_armed_title))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(mainIntent(context))
            .build()

    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun updateMonitor(context: Context, text: String) {
        if (!Permissions.hasNotifications(context)) return
        NotificationManagerCompat.from(context).notify(ID_MONITOR, monitor(context, text))
    }

    /**
     * Posts the alarm with a full-screen intent. On a locked or sleeping phone this opens
     * [AlarmActivity] over the lock screen; on an unlocked phone it shows as a heads-up banner.
     * Cancels first so that re-posting (e.g. when the screen turns on) launches it again.
     */
    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun postAlarm(context: Context, test: Boolean) {
        if (!Permissions.hasNotifications(context)) return
        val pi = PendingIntent.getActivity(
            context,
            1,
            AlarmActivity.intent(context),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val n = NotificationCompat.Builder(context, CHANNEL_ALARM)
            .setSmallIcon(R.drawable.ic_stat_tag)
            .setContentTitle(context.getString(if (test) R.string.alarm_title_test else R.string.alarm_title))
            .setContentText(context.getString(R.string.alarm_notif_text))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setFullScreenIntent(pi, true)
            .setContentIntent(pi)
            .build()
        val nm = NotificationManagerCompat.from(context)
        nm.cancel(ID_ALARM)
        nm.notify(ID_ALARM, n)
    }

    fun cancelAlarm(context: Context) {
        NotificationManagerCompat.from(context).cancel(ID_ALARM)
    }

    @SuppressLint("MissingPermission") // checked via Permissions.hasNotifications
    fun postInfo(context: Context, title: String, text: String) {
        if (!Permissions.hasNotifications(context)) return
        ensureChannels(context)
        val n = NotificationCompat.Builder(context, CHANNEL_INFO)
            .setSmallIcon(R.drawable.ic_stat_tag)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(mainIntent(context))
            .build()
        NotificationManagerCompat.from(context).notify(ID_INFO, n)
    }

    private fun mainIntent(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
