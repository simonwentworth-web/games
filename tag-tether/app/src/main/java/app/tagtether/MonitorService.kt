package app.tagtether

import android.app.Service
import android.bluetooth.le.ScanResult
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.roundToInt

/**
 * Foreground service that watches the tag and sounds the alarm.
 *
 * While armed it holds a partial wake lock so the 500 ms evaluation tick keeps running with
 * the screen off. That matters because the dangerous case is *silence*: if the tag goes out
 * of range no scan results arrive to wake the CPU, and the timer has to fire anyway.
 */
class MonitorService : Service() {

    private lateinit var prefs: Prefs
    private lateinit var alarm: AlarmPlayer
    private lateinit var scanner: BeaconScanner
    private val handler = Handler(Looper.getMainLooper())

    private var target: TargetSpec? = null
    private var detector: ProximityDetector? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private var monitoring = false
    private var alarming = false
    private var testAlarm = false
    private var bluetoothWasOn = true
    private var lastScanStartAttempt = 0L
    private var lastNotificationText: String? = null
    private var lastNotificationAt = 0L
    private var screenReceiverRegistered = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        alarm = AlarmPlayer(this)
        scanner = BeaconScanner(this, ::onScanResult) { handler.postDelayed(::ensureScanning, SCAN_RETRY_MS) }
        Notifications.ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_DISARM -> {
                disarm()
                return START_NOT_STICKY
            }

            ACTION_TEST_ALARM -> {
                if (!goForeground()) return START_NOT_STICKY
                if (!monitoring) triggerAlarm(lock = false, test = true)
            }

            else -> { // ACTION_ARM, ACTION_RESUME, or a sticky restart (null intent)
                if (!goForeground()) return START_NOT_STICKY
                if (alarming) return START_STICKY // only the PIN pad can end an alarm
                if (intent?.action == ACTION_ARM) prefs.armed = true
                if (!prefs.armed) {
                    stopNow()
                    return START_NOT_STICKY
                }
                startMonitoring()
                if (prefs.alarmActive) triggerAlarm(lock = true, test = false) // killed mid-alarm: resume it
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
        lastNotificationText = null
        ServiceCompat.startForeground(
            this,
            Notifications.ID_MONITOR,
            Notifications.monitor(this, getString(R.string.notif_starting)),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
        true
    } catch (e: RuntimeException) {
        // SecurityException (Bluetooth permission revoked) or ForegroundServiceStartNotAllowedException.
        Log.w(TAG, "Couldn't start in the foreground", e)
        prefs.armed = false
        Notifications.postInfo(this, getString(R.string.notif_stopped_title), getString(R.string.notif_stopped_text))
        stopSelf()
        false
    }

    private fun startMonitoring() {
        if (monitoring) return
        val spec = TargetSpec.from(prefs)
        if (spec == null) {
            Notifications.postInfo(this, getString(R.string.notif_stopped_title), getString(R.string.notif_no_tag))
            prefs.armed = false
            stopNow()
            return
        }
        target = spec
        detector = ProximityDetector(prefs.thresholdDbm, prefs.triggerSeconds * 1000L)
        monitoring = true
        bluetoothWasOn = scanner.isBluetoothOn()
        acquireWakeLock()
        registerScreenReceiver()
        ensureScanning()
        handler.post(tick)
        handler.postDelayed(scanRefresh, SCAN_REFRESH_MS)
        publish(ProximityDetector.Verdict.WaitingForTag, SystemClock.elapsedRealtime())
    }

    private fun disarm() {
        prefs.armed = false
        prefs.alarmActive = false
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
        scanner.stop()
        alarm.stop()
        Notifications.cancelAlarm(this)
        unregisterScreenReceiver()
        releaseWakeLock()
        monitoring = false
        alarming = false
        testAlarm = false
    }

    // ---- Scanning --------------------------------------------------------------------------

    private fun ensureScanning() {
        if (!monitoring || alarming || scanner.isScanning) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastScanStartAttempt < SCAN_RETRY_MS) return // Android blocks >5 starts per 30 s
        lastScanStartAttempt = now
        val spec = target ?: return
        scanner.start(spec.scanFilters())
    }

    private fun onScanResult(result: ScanResult) {
        if (!monitoring || alarming) return
        val spec = target ?: return
        if (!spec.matches(result)) return
        // timestampNanos is on the elapsedRealtime clock, like our ticks.
        detector?.addSample(result.device.address, result.rssi, result.timestampNanos / 1_000_000)
    }

    /** Android silently downgrades scans that run for 30+ minutes, so restart every 25. */
    private val scanRefresh = object : Runnable {
        override fun run() {
            if (!monitoring) return
            if (!alarming) {
                scanner.stop()
                lastScanStartAttempt = 0L
                ensureScanning()
            }
            handler.postDelayed(this, SCAN_REFRESH_MS)
        }
    }

    // ---- Evaluation ------------------------------------------------------------------------

    private val tick = object : Runnable {
        override fun run() {
            if (!monitoring || alarming) return
            val d = detector ?: return
            val now = SystemClock.elapsedRealtime()

            // Polling avoids needing BLUETOOTH_CONNECT just to hear about adapter state changes.
            val btOn = scanner.isBluetoothOn()
            if (bluetoothWasOn && !btOn) scanner.stop()
            bluetoothWasOn = btOn
            if (btOn) ensureScanning()

            val verdict = d.evaluate(now)
            if (verdict is ProximityDetector.Verdict.Triggered) {
                triggerAlarm(lock = true, test = false)
                return
            }
            publish(verdict, now)
            handler.postDelayed(this, TICK_MS)
        }
    }

    // ---- Alarm -----------------------------------------------------------------------------

    private fun triggerAlarm(lock: Boolean, test: Boolean) {
        if (alarming) return
        alarming = true
        testAlarm = test
        if (!test) prefs.alarmActive = true
        scanner.stop()
        acquireWakeLock()
        registerScreenReceiver()

        alarm.start()
        if (lock) DeviceLock.lockNow(this)

        // Publish before posting so AlarmActivity sees ALARMING when it opens.
        MonitorState.set(
            MonitorSnapshot(
                phase = Phase.ALARMING,
                thresholdDbm = prefs.thresholdDbm,
                testAlarm = test,
                bluetoothOn = scanner.isBluetoothOn(),
            ),
        )
        Notifications.postAlarm(this, test)
        Notifications.updateMonitor(this, getString(R.string.notif_alarming))
        handler.post(volumeEnforcer)
    }

    private val volumeEnforcer = object : Runnable {
        override fun run() {
            if (!alarming) return
            alarm.forceMaxVolume()
            handler.postDelayed(this, VOLUME_ENFORCE_MS)
        }
    }

    /** When someone wakes the phone mid-alarm, put the PIN pad back over the lock screen. */
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (alarming && intent.action == Intent.ACTION_SCREEN_ON) Notifications.postAlarm(context, testAlarm)
        }
    }

    private fun registerScreenReceiver() {
        if (screenReceiverRegistered) return
        ContextCompat.registerReceiver(
            this,
            screenReceiver,
            IntentFilter(Intent.ACTION_SCREEN_ON),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        screenReceiverRegistered = true
    }

    private fun unregisterScreenReceiver() {
        if (!screenReceiverRegistered) return
        runCatching { unregisterReceiver(screenReceiver) }
        screenReceiverRegistered = false
    }

    // ---- Status ----------------------------------------------------------------------------

    private fun publish(verdict: ProximityDetector.Verdict, now: Long) {
        val d = detector
        val phase = when (verdict) {
            ProximityDetector.Verdict.WaitingForTag -> Phase.WAITING_FOR_TAG
            is ProximityDetector.Verdict.InRange -> Phase.IN_RANGE
            is ProximityDetector.Verdict.Weak -> Phase.WEAK
            is ProximityDetector.Verdict.Triggered -> Phase.ALARMING
        }
        val snapshot = MonitorSnapshot(
            phase = phase,
            rssi = d?.lastRawRssi,
            smoothedRssi = d?.lastSmoothedRssi,
            thresholdDbm = prefs.thresholdDbm,
            alarmInMs = (verdict as? ProximityDetector.Verdict.Weak)?.alarmInMs,
            lastHeardAgoMs = d?.lastSampleAt?.let { now - it },
            bluetoothOn = bluetoothWasOn,
        )
        MonitorState.set(snapshot)
        maybeUpdateNotification(snapshot, now)
    }

    private fun maybeUpdateNotification(s: MonitorSnapshot, now: Long) {
        val label = prefs.tagLabel ?: getString(R.string.your_tag)
        val text = when (s.phase) {
            Phase.WAITING_FOR_TAG -> getString(R.string.notif_waiting, label)
            Phase.IN_RANGE -> getString(R.string.notif_in_range, label, s.smoothedRssi?.roundToInt() ?: 0)
            Phase.WEAK -> if (!s.bluetoothOn) {
                getString(R.string.notif_bt_off, ((s.alarmInMs ?: 0) / 1000).toInt())
            } else {
                getString(R.string.notif_weak, ((s.alarmInMs ?: 0) / 1000).toInt())
            }
            Phase.ALARMING -> getString(R.string.notif_alarming)
            Phase.IDLE -> return
        }
        // Don't spam the notification manager: update on change, at most once a second.
        if (text == lastNotificationText || now - lastNotificationAt < NOTIFICATION_MIN_INTERVAL_MS) return
        lastNotificationText = text
        lastNotificationAt = now
        Notifications.updateMonitor(this, text)
    }

    // ---- Wake lock -------------------------------------------------------------------------

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TagTether:monitor")
            .apply {
                setReferenceCounted(false)
                @Suppress("WakelockTimeout") // held deliberately for as long as monitoring is armed
                acquire()
            }
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
    }

    companion object {
        private const val TAG = "MonitorService"
        private const val ACTION_ARM = "app.tagtether.action.ARM"
        private const val ACTION_RESUME = "app.tagtether.action.RESUME"
        private const val ACTION_DISARM = "app.tagtether.action.DISARM"
        private const val ACTION_TEST_ALARM = "app.tagtether.action.TEST_ALARM"

        private const val TICK_MS = 500L
        private const val VOLUME_ENFORCE_MS = 500L
        private const val SCAN_RETRY_MS = 10_000L
        private const val SCAN_REFRESH_MS = 25 * 60 * 1000L
        private const val NOTIFICATION_MIN_INTERVAL_MS = 1_000L

        fun arm(context: Context) = startFg(context, ACTION_ARM)

        /** Restart monitoring if it's armed (boot, app update, or the UI noticing it stopped). */
        fun resume(context: Context) = startFg(context, ACTION_RESUME)

        fun testAlarm(context: Context) = startFg(context, ACTION_TEST_ALARM)

        /** Only call after the PIN has been verified. */
        fun disarm(context: Context) {
            try {
                context.startService(Intent(context, MonitorService::class.java).setAction(ACTION_DISARM))
            } catch (e: IllegalStateException) {
                // App in the background: at least make sure nothing restarts it.
                Log.w(TAG, "Couldn't deliver disarm", e)
                Prefs(context).apply {
                    armed = false
                    alarmActive = false
                }
            }
        }

        private fun startFg(context: Context, action: String) {
            ContextCompat.startForegroundService(context, Intent(context, MonitorService::class.java).setAction(action))
        }
    }
}
