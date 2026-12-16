package app.tagtether

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.tagtether.TetherLogic.State

/**
 * Foreground service that runs the tether: watches the charger and (optionally) the distance from
 * home, counts down the grace period, and locks the phone when it runs out.
 *
 * While LOCKED it keeps the phone locked: if someone unlocks it with the normal screen lock, it's
 * locked again straight away and the PIN pad comes back. Plugging in or the PIN are the only ways out.
 */
class TetherService : Service() {

    private lateinit var prefs: Prefs
    private lateinit var chime: ChimePlayer
    private lateinit var homeWatcher: HomeWatcher
    private val handler = Handler(Looper.getMainLooper())

    private var logic = TetherLogic()
    private var zone = HomeZone()
    private var running = false
    private var lockActive = false
    private var nextChimeAt = 0L
    private var warnedForDeadline: Long? = null
    private var lastDistanceM: Double? = null
    private var persistedState: State? = null
    private var persistedAway: Boolean? = null
    private var lastNotification: Pair<String, Long?>? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var receiversRegistered = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        chime = ChimePlayer(this)
        homeWatcher = HomeWatcher(this, ::onLocation)
        Notifications.ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_DISARM -> {
                disarm()
                return START_NOT_STICKY
            }

            ACTION_EXTEND -> {
                if (!running) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                if (logic.extendWithPin(SystemClock.elapsedRealtime())) evaluate()
                return START_STICKY
            }

            else -> { // ACTION_ARM, ACTION_RESUME, or a sticky restart (null intent)
                if (!goForeground()) return START_NOT_STICKY
                if (intent?.action == ACTION_ARM && !running) {
                    prefs.armed = true
                    prefs.savedTether = null // a fresh start, not a resumed one
                }
                if (!prefs.armed) {
                    stopNow()
                    return START_NOT_STICKY
                }
                start()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        tearDown()
        super.onDestroy()
    }

    // ---- Lifecycle -------------------------------------------------------------------------

    private fun goForeground(): Boolean = try {
        lastNotification = null
        val n = Notifications.monitor(this, getString(R.string.notif_starting))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceCompat.startForeground(this, Notifications.ID_MONITOR, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(Notifications.ID_MONITOR, n)
        }
        true
    } catch (e: RuntimeException) {
        // ForegroundServiceStartNotAllowedException, e.g. a sticky restart from the background.
        Log.w(TAG, "Couldn't start in the foreground", e)
        Notifications.postInfo(this, getString(R.string.notif_stopped_title), getString(R.string.notif_stopped_text))
        stopSelf()
        false
    }

    private fun start() {
        if (running) return
        restore()
        running = true
        registerReceivers()
        handler.post(tick)
    }

    private fun disarm() {
        prefs.armed = false
        prefs.savedTether = null
        stopNow()
    }

    private fun stopNow() {
        tearDown()
        MonitorState.set(MonitorSnapshot())
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun tearDown() {
        handler.removeCallbacksAndMessages(null)
        homeWatcher.stop()
        if (lockActive) leaveLocked()
        chime.release()
        Notifications.cancelInfo(this)
        unregisterReceivers()
        releaseWakeLock()
        running = false
    }

    // ---- The loop --------------------------------------------------------------------------

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            evaluate()
            handler.postDelayed(this, TICK_MS)
        }
    }

    private fun evaluate() {
        if (!running) return
        val now = SystemClock.elapsedRealtime()
        val pluggedIn = Power.isPluggedIn(this)
        val locationUnavailable = updateHomeWatching(pluggedIn)
        val state = logic.update(now, pluggedIn, zone.away)

        // Side effects are reconciled against the state, so a restored LOCKED state gets them too.
        if (state == State.Locked && !lockActive) enterLocked(now)
        if (state != State.Locked && lockActive) leaveLocked()
        if (state == State.Locked && now >= nextChimeAt) {
            chime.play()
            nextChimeAt = now + CHIME_REPEAT_MS
        }

        if (state is State.Grace || state == State.Locked) acquireWakeLock() else releaseWakeLock()
        maybeWarn(state, now)
        persistIfChanged(state, now)
        publish(state, now, locationUnavailable)
    }

    private fun enterLocked(now: Long) {
        lockActive = true
        nextChimeAt = now
        Notifications.cancelInfo(this)
        DeviceLock.lockNow(this)
        // Publish before posting so LockActivity sees LOCKED when it opens.
        MonitorState.set(MonitorSnapshot(phase = Phase.LOCKED, distanceFromHomeM = lastDistanceM))
        Notifications.postLock(this)
    }

    private fun leaveLocked() {
        lockActive = false
        chime.release()
        Notifications.cancelLock(this)
    }

    /** A heads-up a minute before the phone locks. */
    private fun maybeWarn(state: State, now: Long) {
        if (state !is State.Grace) {
            if (warnedForDeadline != null && state == State.Tethered) Notifications.cancelInfo(this)
            warnedForDeadline = null
            return
        }
        val remaining = state.deadline - now
        if (remaining <= TetherLogic.WARNING_MS && warnedForDeadline != state.deadline) {
            warnedForDeadline = state.deadline
            Notifications.postInfo(this, getString(R.string.warn_title), getString(R.string.warn_text))
        }
    }

    // ---- Home zone -------------------------------------------------------------------------

    /** Chooses the location update rate. Returns true if home is set but location can't be used. */
    private fun updateHomeWatching(pluggedIn: Boolean): Boolean {
        val home = prefs.home
        val usable = home != null && Permissions.hasBackgroundLocation(this) && homeWatcher.isLocationEnabled()
        if (!usable) {
            homeWatcher.stop()
            // Can't tell where the phone is, so assume home: switching location off mustn't pause the tether.
            zone.forceHome()
            lastDistanceM = null
            return home != null
        }
        val mode = when {
            pluggedIn -> HomeWatcher.Mode.OFF // tethered wherever it is
            logic.state == State.Locked -> HomeWatcher.Mode.SLOW // sitting unplugged: don't drain it with GPS
            zone.away && (lastDistanceM ?: 0.0) > FAR_AWAY_M -> HomeWatcher.Mode.SLOW
            else -> HomeWatcher.Mode.NEAR
        }
        homeWatcher.setMode(mode)
        return false
    }

    private fun onLocation(location: Location) {
        val home = prefs.home ?: return
        val distance = GeoMath.distanceM(home.latitude, home.longitude, location.latitude, location.longitude)
        lastDistanceM = distance
        zone.onFix(distance, if (location.hasAccuracy()) location.accuracy.toDouble() else Double.MAX_VALUE)
        evaluate()
    }

    // ---- Persistence -----------------------------------------------------------------------

    private fun persistIfChanged(state: State, now: Long) {
        if (state == persistedState && zone.away == persistedAway) return
        persistedState = state
        persistedAway = zone.away
        val remaining = logic.remainingMs(now) ?: 0L
        prefs.savedTether = SavedTether(
            phase = when (state) {
                State.Tethered -> "TETHERED"
                is State.Grace -> "GRACE"
                State.Locked -> "LOCKED"
                State.Away -> "AWAY"
            },
            deadlineElapsed = (state as? State.Grace)?.deadline ?: 0L,
            deadlineWall = System.currentTimeMillis() + remaining,
            bootCount = bootCount(),
            away = zone.away,
        )
    }

    private fun restore() {
        val saved = prefs.savedTether
        val now = SystemClock.elapsedRealtime()
        val state = when (saved?.phase) {
            "GRACE" -> {
                val deadline = if (saved.bootCount == bootCount() && saved.bootCount >= 0) {
                    saved.deadlineElapsed
                } else {
                    // Rebooted: elapsedRealtime restarted, so fall back to the wall clock, capped at
                    // a normal grace period so changing the clock can't buy extra time.
                    now + (saved.deadlineWall - System.currentTimeMillis()).coerceIn(0L, TetherLogic.DEFAULT_GRACE_MS)
                }
                State.Grace(deadline)
            }
            "LOCKED" -> State.Locked
            "AWAY" -> State.Away
            else -> State.Tethered
        }
        logic = TetherLogic(initial = state)
        zone = HomeZone(away = saved?.away ?: false)
        persistedState = null
        persistedAway = null
    }

    private fun bootCount(): Int = Settings.Global.getInt(contentResolver, Settings.Global.BOOT_COUNT, -1)

    // ---- Status ----------------------------------------------------------------------------

    private fun publish(state: State, now: Long, locationUnavailable: Boolean) {
        val remaining = logic.remainingMs(now)
        MonitorState.set(
            MonitorSnapshot(
                phase = when (state) {
                    State.Tethered -> Phase.TETHERED
                    is State.Grace -> Phase.GRACE
                    State.Locked -> Phase.LOCKED
                    State.Away -> Phase.AWAY
                },
                remainingMs = remaining,
                distanceFromHomeM = lastDistanceM,
                locationUnavailable = locationUnavailable,
            ),
        )

        val text = getString(
            when (state) {
                State.Tethered -> R.string.notif_tethered
                is State.Grace -> R.string.notif_grace
                State.Locked -> R.string.notif_locked
                State.Away -> R.string.notif_away
            },
        )
        // The countdown is drawn by the notification itself, so it only needs posting once per deadline.
        val countdownTo = remaining?.let { System.currentTimeMillis() + it }
        val key = text to (state as? State.Grace)?.deadline
        if (key == lastNotification) return
        lastNotification = key
        Notifications.updateMonitor(this, text, countdownTo)
    }

    // ---- Receivers -------------------------------------------------------------------------

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                Intent.ACTION_POWER_CONNECTED, Intent.ACTION_POWER_DISCONNECTED -> evaluate()
                // Woken mid-lock: put the PIN pad back over the lock screen.
                Intent.ACTION_SCREEN_ON -> if (lockActive) Notifications.postLock(context)
                // Unlocked with the normal screen lock while the tether says LOCKED: lock again.
                Intent.ACTION_USER_PRESENT -> if (lockActive && !Power.isPluggedIn(context)) {
                    DeviceLock.lockNow(context)
                    Notifications.postLock(context)
                }
            }
        }
    }

    private fun registerReceivers() {
        if (receiversRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        receiversRegistered = true
    }

    private fun unregisterReceivers() {
        if (!receiversRegistered) return
        runCatching { unregisterReceiver(receiver) }
        receiversRegistered = false
    }

    // ---- Wake lock -------------------------------------------------------------------------

    /** Held only while counting down or locked, so the timer and chime keep going with the screen off. */
    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ChargeTether:countdown")
            .apply {
                setReferenceCounted(false)
                @Suppress("WakelockTimeout") // released as soon as the phone is plugged in or leaves home
                acquire()
            }
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
    }

    companion object {
        private const val TAG = "TetherService"
        private const val ACTION_ARM = "app.tagtether.action.ARM"
        private const val ACTION_RESUME = "app.tagtether.action.RESUME"
        private const val ACTION_DISARM = "app.tagtether.action.DISARM"
        private const val ACTION_EXTEND = "app.tagtether.action.EXTEND"

        private const val TICK_MS = 1_000L
        private const val CHIME_REPEAT_MS = 30_000L
        private const val FAR_AWAY_M = 1_000.0

        fun arm(context: Context) = startFg(context, ACTION_ARM)

        /** Restart the tether if it's armed (boot, app update, or the UI noticing it stopped). */
        fun resume(context: Context) = startFg(context, ACTION_RESUME)

        /** Only call after the PIN has been verified. */
        fun disarm(context: Context) = send(context, ACTION_DISARM) {
            Prefs(context).apply {
                armed = false
                savedTether = null
            }
        }

        /** Only call after the PIN has been verified: 5 more minutes. */
        fun extend(context: Context) = send(context, ACTION_EXTEND) {}

        private fun send(context: Context, action: String, fallback: () -> Unit) {
            try {
                context.startService(Intent(context, TetherService::class.java).setAction(action))
            } catch (e: IllegalStateException) {
                Log.w(TAG, "Couldn't deliver $action", e)
                fallback()
            }
        }

        private fun startFg(context: Context, action: String) {
            ContextCompat.startForegroundService(context, Intent(context, TetherService::class.java).setAction(action))
        }
    }
}
